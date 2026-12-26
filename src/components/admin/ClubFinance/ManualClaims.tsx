import { useEffect, useState } from 'react'
import { supabase } from '../../../lib/supabaseClient'
import type { ClubFinanceCharge } from '../../../types/clubFinanceTypes'
import { formatCurrency } from '../../../../supabase/functions/_shared/currency'

type Claim = {
    id: string
    submitted_by: string
    charge_id: string
    amount: number
    currency: string
    status: 'pending' | 'approved' | 'rejected'
    received_on: string
    reference: string
    method: string
    decision_note: string | null
}

const field = 'w-full rounded-lg border border-white/20 bg-slate-950 p-2 text-white'
const button = 'rounded-lg border border-white/20 px-3 py-2 font-bold text-lime-200 disabled:opacity-50'

export function ManualClaims({ org, team, season, charges, full, currency, refresh }: {
    org: string
    team: string | null
    season: string | null
    charges: ClubFinanceCharge[]
    full: boolean
    currency: string
    refresh: () => Promise<void>
}) {
    const [claims, setClaims] = useState<Claim[]>([])
    const [actor, setActor] = useState('')
    const [revision, setRevision] = useState(0)
    const [busy, setBusy] = useState(false)
    const [notice, setNotice] = useState('')
    const [error, setError] = useState('')
    const [selected, setSelected] = useState('')
    const [review, setReview] = useState('')
    const today = new Date().toISOString().slice(0,10)
    const scoped = charges.filter(c => c.organisationId === org && (!team || team === c.teamId) && (!season || season === c.seasonId))
    const eligible = scoped.filter(c => c.currency === currency && c.outstandingAmount > 0 &&
        !claims.some(r => r.charge_id === c.id && r.status === 'pending'))
    const charge = eligible.find(c => c.id === selected)
    useEffect(() => {
        let active = true
        async function load() {
            const { data } = await supabase.auth.getUser()
            if (!data.user) throw new Error()
            let query = supabase.from('club_manual_claims').select('*').eq('organisation_id', org)
            if (team) query = query.eq('team_id', team)
            if (season) query = query.eq('season_id', season)
            const result = await query.order('submitted_at',{ascending:false})
            if (result.error) throw result.error
            if (active) { setClaims(result.data as Claim[]); setActor(data.user.id) }
        }
        load().catch(() => { if (active) setError('Claim history unavailable. Refresh before continuing.') })
        return () => { active = false }
    }, [org, team, season, revision])

    async function save(id: string | null, form: FormData, approve = false) {
        if (busy || !actor || (!id && !charge)) return
        setBusy(true)
        setNotice('')
        setError('')
        try {
            const result = id
                ? await supabase.rpc('review_manual_claim',{p_org:org,p_claim:id,p_approve:approve,p_note:form.get('note')})
                : await supabase.rpc('submit_manual_claim',{p_org:org,p_charge:selected,p_amount:Number(form.get('amount')),
                    p_method:form.get('method'),p_reference:form.get('reference'),p_currency:currency,p_received:form.get('date')})
            if (result.error) throw result.error
            setNotice(id ? approve ? 'Approved and matched to the fee.' : 'Claim rejected. No payment recorded.'
                : 'Awaiting another reviewer. The balance is unchanged.')
            setReview('')
            setSelected('')
            if (id && approve) await refresh()
        } catch {
            setError('Could not confirm this action. Check the reference, balance and history before retrying.')
        } finally {
            setActor('')
            setRevision(value => value+1)
            setBusy(false)
        }
    }
    const pending = claims.filter(c => c.status === 'pending')
    function card(row: Claim) {
        const fee = scoped.find(c => c.id === row.charge_id)
        return <article key={row.id} className="my-2 rounded-lg border border-white/10 p-3">
            <strong>{fee?.playerName ?? 'Member'} · {formatCurrency(row.amount,row.currency)} · {row.status}</strong>
            <p className="break-words">{row.received_on} · {row.method.replace('_',' ')} · {row.reference}</p>
            {row.decision_note && <p className="break-words">{row.decision_note}</p>}
            {row.status === 'pending' && (actor === row.submitted_by
                ? <p>Another authorised reviewer must decide this claim.</p>
                : full && actor && (review === row.id
                    ? <form className="mt-2 space-y-2" onSubmit={e=>{
                        e.preventDefault()
                        void save(row.id,new FormData(e.currentTarget),((e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement)?.value === 'approve')
                    }}>
                        <p>{fee?.description} · Check the receipt against the club records before approving.</p>
                        <label>Review note<input name="note" className={field} required maxLength={240}/></label>
                        <div className="flex flex-wrap gap-2">
                            <button className={button} type="submit" value="reject" disabled={busy}>Reject</button>
                            <button className={button} type="submit" value="approve" disabled={busy}>Approve and record</button>
                        </div>
                    </form>
                    : <button className={button} onClick={()=>setReview(row.id)}>Review claim</button>))}
        </article>
    }
    return <section className="mt-4 space-y-3 rounded-xl border border-white/10 p-4 text-sm text-white">
        <h3 className="font-bold">Manual payment claims · {pending.length} pending</h3>
        <label className="block">Select an outstanding fee
            <select value={selected} disabled={!actor || busy} className={field} onChange={e=>setSelected(e.target.value)}>
                <option value="">Choose a fee to submit a claim</option>
                {eligible.map(c=><option key={c.id} value={c.id}>{c.playerName} · {c.description || c.chargeType} · {c.dueDate} · {formatCurrency(c.outstandingAmount,c.currency)}</option>)}
            </select>
        </label>
        {charge && <form key={charge.id} className="grid gap-3 md:grid-cols-2" onSubmit={e=>{
            e.preventDefault()
            void save(null,new FormData(e.currentTarget))
        }}>
            <label>Amount ({currency})<input className={field} name="amount" type="number" required min=".01" step=".01" max={charge.outstandingAmount} defaultValue={charge.outstandingAmount}/></label>
            <label>Received on<input className={field} name="date" type="date" required max={today} defaultValue={today}/></label>
            <label>Method<select name="method" className={field}><option value="cash">Cash</option><option value="bank_transfer">Bank transfer</option></select></label>
            <label>Receipt or transfer reference<input className={field} name="reference" required maxLength={100}/></label>
            <button type="submit" className={button} disabled={busy || !actor}>Submit for review</button>
        </form>}
        {error && <p role="alert">{error}</p>}
        {notice && <p role="status">{notice}</p>}
        {pending.map(card)}
        <details><summary className="cursor-pointer">Claim history</summary>{claims.filter(c=>c.status !== 'pending').map(card)}</details>
    </section>
}
