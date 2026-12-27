import { useEffect, useState } from 'react'
import { Link2 } from 'lucide-react'
import { supabase } from '../../../lib/supabaseClient'
import { formatCurrency } from '../../../../supabase/functions/_shared/currency'
import type { ClubFinanceReferenceData } from '../../../types/clubFinanceTypes'

type Route = {id:string; provider:string; host:string; currency:string; amount:number|null; until:string}
type Version = Pick<Route,'id'|'provider'|'host'|'currency'> & {
    route_id:string; label:string; team_id:string|null; category:string|null; fixed_amount:number|null
    state:string; expires_at:string; created_at:string; can_review:boolean
    history:{seq:number; decision:string; reason:string; decided_at:string}[]|null
}
const input = 'block w-full rounded-xl border border-white/20 bg-[#08120c] p-3'
const action = 'rounded-full bg-[#d6fa69] px-4 py-2 font-bold text-[#08120c] disabled:opacity-50'
const amount = (value:number|null, code:string) => value===null ? 'Variable · '+code : formatCurrency(value,code)
const date = (s:string) => new Date(s).toLocaleString('en-GB')

export function PaymentLinks({org, refs}:{org:string; refs:ClubFinanceReferenceData}) {
    const [data,setData] = useState<{routes:Route[];links:Version[]}>()
    const [adding,add] = useState(false)
    const [busy,wait] = useState(true)
    const [error,fail] = useState('')
    async function run(name:string, values:Record<string,string>={}) {
        wait(true)
        fail('')
        try {
            const res = await supabase.rpc('finance_links',{p_org:org,p_action:name,p_data:values})
            if (res.error) throw res.error
            setData(res.data)
            add(false)
        } catch {
            setData(undefined)
            fail('Could not confirm the change or load links. Sign in again if your session is over 15 minutes old. Check expiry and existing active links.')
        } finally { wait(false) }
    }
    useEffect(()=>{void run('list')},[org])
    const categories = [...new Set(refs.chargeTypes.filter(c=>c.active).map(c=>c.canonicalType).filter(Boolean))]
    return <section className="space-y-4 rounded-3xl border border-white/15 bg-[#08120c] p-4 text-sm text-white">
        <header className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-lg font-bold">Payment links</h2>
            <button className={action} disabled={busy || !data} aria-expanded={adding} onClick={()=>add(!adding)}>{adding?'Cancel':'+ Add link'}</button>
        </header>
        {error && <p role="alert">{error} <button className="underline" onClick={()=>run('list')}>Reload</button></p>}
        {!data && busy && <p>Loading verified destinations…</p>}
        {data && <div className="rounded-2xl border border-white/15 p-4">
            <h3 className="font-semibold">Payment setup</h3>
            <p className="mt-1 text-lime-200">{data.routes.length
                ? (data.links.some(link=>link.state==='approved') ? 'Active collection links' : 'Verified destination available')
                : 'Online collection unavailable'}</p>
            {data.links.some(link=>link.state==='pending') && <p>Pending independent link review</p>}
            {!data.routes.length && <p>No current verified destination. Choose Add link to prepare verification. Cash and manual transfers remain available.</p>}
            <p className="mt-2 text-slate-300">Reusable destinations are separate from individual fee requests. Provider onboarding status is unavailable here.</p>
        </div>}
        {data && adding && (data.routes.length===0 ? <section className="space-y-3 rounded-2xl border border-white/15 p-4">
            <h3 className="font-bold text-lime-200">Set up a club payment destination</h3>
            <ol className="list-decimal space-y-2 pl-5">
                <li>Use a club-owned bank or payment provider account. Confirm the club receives settlement and the reusable link accepts a unique reference.</li>
                <li>Prepare the provider name, exact HTTPS payment address, currency, fixed or variable amount and proof of ownership. Never include passwords, card details or access codes.</li>
                <li>Arrange independent verification through your existing TournamentHQ support contact. Use an agreed secure channel for evidence. Only the verifier can register a destination or renew expired verification.</li>
                <li>After verification, refresh below. Sign in again before proposing the link, choose its fee category and team, then ask a different authorised Finance user to approve it. Both actions require a session under 15 minutes old.</li>
            </ol>
            <p>Online account enrolment is unavailable here. Nothing is sent by this checklist.</p>
            <button type="button" className={action} disabled={busy} onClick={()=>run('list')}>Refresh verified destinations</button>
        </section> : <form className="grid gap-3 sm:grid-cols-2" onSubmit={e=>{
            e.preventDefault()
            const form=new FormData(e.currentTarget)
            const expires=String(form.get('expires'))
            void run('propose',{label:String(form.get('label')),route:String(form.get('route')),category:String(form.get('category')),
                team:String(form.get('team')),...(expires?{expires:new Date(expires).toISOString()}:{})})
        }}>
            <label>Link name<input className={input} name="label" maxLength={70} required/></label>
            <label>Verified destination<select name="route" className={input} required>
                {data.routes.map(r=><option key={r.id} value={r.id}>{r.provider} · {r.host} · {amount(r.amount,r.currency)} · {r.id.slice(-8)}</option>)}
            </select></label>
            <label>Fee category<select name="category" className={input}><option value="">Default</option>
                {categories.map(c=>c && <option key={c} value={c}>{c.replace(/_/g,' ')}</option>)}</select></label>
            <label>Team<select name="team" className={input}><option value="">All teams</option>
                {refs.teams.map(t=><option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
            <label>Expiry (optional, local time)<input type="datetime-local" name="expires" className={input}/></label>
            <p>Leave blank to use the verification expiry. A second Finance reviewer must approve each change. Suspend the old link before activating its replacement.</p>
            <button className={action} disabled={busy}>Submit for review</button>
        </form>)}
        {data?.links.map(v=><article className="space-y-3 rounded-2xl border border-white/15 p-4" key={v.id}>
            <header className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="break-words font-bold"><Link2 className="mr-2 inline h-4 text-emerald-400"/>{v.label}</h3>
                <span className="capitalize text-lime-200">{v.state==='approved'?'Active':v.state}</span>
            </header>
            <p className="break-all">{v.provider} · {v.host} · {v.route_id?.slice(-8)} · {amount(v.fixed_amount,v.currency)}</p>
            <p>{v.category || 'Default'} · {v.team_id ? refs.teams.find(t=>t.id===v.team_id)?.name || 'Restricted team':'All teams'} · Expires {date(v.expires_at)}</p>
            <details><summary>Version history</summary>Proposed {date(v.created_at)}
                {v.history?.map(h=><p key={h.seq}>{date(h.decided_at)} · {h.decision} · {h.reason}</p>)}
            </details>
            {v.state==='pending' && !v.can_review && <p>Waiting for another reviewer</p>}
            {(v.state==='approved'||(v.state==='pending'&&v.can_review)) && <form className="flex flex-wrap gap-2" onSubmit={e=>{
                e.preventDefault()
                const button=(e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement|null
                if(button) void run(button.value,{id:v.id,reason:String(new FormData(e.currentTarget).get('reason'))})
            }}>
                <input className={input} aria-label="Decision reason" placeholder="Decision reason" name="reason" required minLength={3} maxLength={160}/>
                {v.state==='approved'?<button className={action} value="suspended" disabled={busy}>Suspend</button>:<>
                    <button className={action} value="approved" disabled={busy}>Approve</button>
                    <button value="rejected" disabled={busy}>Reject</button></>}
            </form>}
        </article>)}
    </section>
}
