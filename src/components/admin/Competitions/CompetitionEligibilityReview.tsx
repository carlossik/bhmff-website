import { useEffect, useState, type FormEvent } from 'react'
import { supabase } from '../../../lib/supabaseClient'
import type { Competition } from '../../../types/competitionTypes'
import { eligibilityLabel } from '../../../pages/public/ParticipantSexField'

type ReviewRow = { case_id: string; team: string; participant_reference: string; submitted_at: string;
    consent_version: string; status: string; decided_at: string | null }
const outcomes = {
    approved:'Approved', exception_approved:'Exception approved', correction_required:'Correction required', declined:'Declined',
}
const labels: Record<string,string> = { ...outcomes, awaiting_review:'Awaiting review', rules_changed:'Rules changed' }

export function CompetitionEligibilityReview({ competition,onClose }: { competition: Competition; onClose:()=>void }) {
    const [rows,setRows] = useState<ReviewRow[] | null>(null)
    const [selected,setSelected] = useState('')
    const [outcome,setOutcome] = useState('')
    const [reason,setReason] = useState('')
    const [filter,setFilter] = useState('')
    const [notice,setNotice] = useState('')
    const [busy,setBusy] = useState(false)

    async function load() {
        const {data,error}=await supabase.rpc('list_competition_entry_eligibility',{p_competition:competition.id})
        if (error) { setRows(null); setNotice('Eligibility review is unavailable to your account.'); return }
        setRows(data ?? [])
    }
    useEffect(()=>{void load()},[competition.id])

    async function decide(event:FormEvent) {
        event.preventDefault()
        if (!selected || !outcome || !reason.trim() || busy) return
        setBusy(true)
        setNotice('')
        try {
            const {error}=await supabase.rpc('review_competition_entry_eligibility',{
                p_competition:competition.id,p_case:selected,p_outcome:outcome,p_reason:reason.trim(),
            })
            if(error) { setNotice(error.code==='22023'?error.message:'The eligibility decision could not be recorded.'); return }
            setSelected('')
            setOutcome('')
            setReason('')
            setNotice('Eligibility decision recorded.')
            await load()
        } finally { setBusy(false) }
    }

    const visible=(rows ?? []).filter(row=>!filter || row.status===filter)
    function exportReport() {
        const csvCell=(text:string)=>'"'+(/^[\s]*[=+@-]|^[\t\r\n]/.test(text)?"'"+text:text).replace(/"/g,'""')+'"'
        const data = visible.map(row=>[row.team,row.participant_reference,labels[row.status] ?? row.status,row.consent_version,row.submitted_at,row.decided_at ?? ''])
        const csv = ['Team,Participant reference,Status,Consent version,Submitted,Decided',...data.map(row=>row.map(csvCell).join(','))].join('\r\n')
        const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}))
        const link=document.createElement('a')
        link.href=url
        link.download='tournament-eligibility-report.csv'
        link.click()
        URL.revokeObjectURL(url)
    }

    return <section className="space-y-4 rounded-2xl border border-[var(--organisation-border)] bg-[var(--organisation-surface)] p-5" aria-label="Tournament eligibility review">
        <header className="flex flex-wrap items-start justify-between gap-3">
            <div><h3 className="text-xl font-bold">{competition.name} · eligibility review</h3>
                <p>{eligibilityLabel(competition.eligibility_category)}</p>
                <p className="text-sm">Review the entry evidence against the competition rules before approving or recording an exception.</p></div>
            <button type="button" onClick={onClose}>Close review</button>
        </header>
        {notice && <p role="status">{notice}</p>}
        {rows && <>
            <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">{[
                ['Awaiting review','awaiting_review'],['Approved','approved'],['Exceptions approved','exception_approved'],['Needs correction','correction_required'],
            ].map(([label,status])=><div className="rounded-xl border border-[var(--organisation-border)] p-3" key={status}>
                <dt>{label}</dt><dd className="text-xl font-bold">{rows.filter(row=>row.status===status).length}</dd>
            </div>)}</dl>
            <div className="flex flex-wrap gap-3">
                <label>Status <select className="rounded border p-2" value={filter} onChange={event=>setFilter(event.target.value)}>
                    <option value="">All statuses</option>{Object.entries(labels).map(([value,label])=><option key={value} value={value}>{label}</option>)}
                </select></label>
                <button type="button" disabled={!visible.length} className="rounded border px-3 py-2" onClick={exportReport}>Export eligibility report</button>
            </div>
            {visible.length===0 && <p>No submitted entries match this view.</p>}
            {visible.map(row=><article className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--organisation-border)] p-3" key={row.case_id}>
                <div><strong>{row.team}</strong><p className="text-sm">Participant {row.participant_reference} · Consent {row.consent_version}</p></div>
                <span>{labels[row.status]}</span>
                <button type="button" disabled={row.status==='rules_changed' || busy} onClick={()=>{setSelected(row.case_id);setOutcome('');setReason('')}}>Review entry</button>
            </article>)}
            {selected && <form onSubmit={decide} className="space-y-3 rounded-xl border border-[var(--organisation-border)] p-4">
                <h4 className="font-bold">Record decision for participant {rows.find(row=>row.case_id===selected)?.participant_reference}</h4>
                <label className="block">Outcome <select className="rounded border p-2" required value={outcome} onChange={event=>setOutcome(event.target.value)}>
                    <option value="">Choose an outcome</option>{Object.entries(outcomes).map(([value,label])=><option key={value} value={value}>{label}</option>)}
                </select></label>
                <label className="block">Reason<textarea required maxLength={500} className="block w-full rounded border p-2" value={reason}
                    onChange={event=>setReason(event.target.value)} /></label>
                <button type="submit" disabled={busy || !outcome || !reason.trim()} className="rounded bg-[var(--organisation-accent)] px-3 py-2 text-[var(--organisation-on-accent)]">Save decision</button>
            </form>}
        </>}
    </section>
}
