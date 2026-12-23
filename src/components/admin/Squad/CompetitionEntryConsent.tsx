import { useEffect, useState, type FormEvent } from 'react'
import { supabase } from '../../../lib/supabaseClient'

type Entry = { competition_id:string; competition_name:string; case_id:string | null }
export function CompetitionEntryConsent({ organisationId,memberId }: { organisationId:string; memberId:string }) {
    const [entries,setEntries] = useState<Entry[]>([])
    const [selected,setSelected] = useState('')
    const [version,setVersion] = useState('')
    const [reference,setReference] = useState('')
    const [recordedAt,setRecordedAt] = useState('')
    const [attested,setAttested] = useState(false)
    const [busy,setBusy] = useState(false)
    const [notice,setNotice] = useState('')
    const entry=entries.find(item=>item.competition_id===selected)
    async function load() {
        const {data,error}=await supabase.rpc('list_club_competition_entry_eligibility',{p_org:organisationId,p_member:memberId})
        if (!error) setEntries(data ?? [])
    }
    useEffect(()=>{void load()},[organisationId,memberId])
    async function act(event: FormEvent) {
        event.preventDefault()
        if (!entry || busy || (!entry.case_id && (!attested || !recordedAt || !version.trim() || !reference.trim()))) return
        setBusy(true)
        try {
            const result=entry.case_id
                ? await supabase.rpc('withdraw_competition_entry_eligibility',{p_org:organisationId,p_case:entry.case_id})
                : await supabase.rpc('submit_competition_entry_eligibility',{
                    p_competition:entry.competition_id,p_org:organisationId,p_member:memberId,
                    p_consent_version:version,p_consent_reference:reference,
                    p_consent_recorded_at:new Date(recordedAt).toISOString(),p_attested:attested,
                })
            if (result.error || !result.data) { setNotice(result.error?.code==='22023'?result.error.message:'The entry could not be changed.'); return }
            setNotice(entry.case_id?'Consent withdrawn and entry hidden from the organiser.':'Entry submitted for organiser eligibility review.')
            setVersion('');setReference('');setRecordedAt('');setAttested(false)
            await load()
        } finally { setBusy(false) }
    }
    if (!entries.length) return null
    return <details className="mt-3 rounded-lg border p-3">
        <summary>Competition entry consent</summary>
        <form className="mt-3 space-y-3" onSubmit={act}>
            <label>Entered competition <select className="rounded border p-2" value={selected} disabled={busy}
                onChange={event=>{setSelected(event.target.value);setVersion('');setReference('');setRecordedAt('');setAttested(false);setNotice('')}}>
                <option value="">Select a competition</option>
                {entries.map(item=><option key={item.competition_id} value={item.competition_id}>{item.competition_name}</option>)}
            </select></label>
            {entry && !entry.case_id && <>
                <p>Use this form after obtaining competition-specific consent from the participant or authorised guardian.</p>
                <label className="block">Consent version <input className="rounded border p-2" required maxLength={80} value={version} onChange={event=>setVersion(event.target.value)} /></label>
                <label className="block">Private consent reference <input className="rounded border p-2" required maxLength={160} value={reference} onChange={event=>setReference(event.target.value)} /></label>
                <label className="block">Consent recorded at <input className="rounded border p-2" type="datetime-local" required value={recordedAt} onChange={event=>setRecordedAt(event.target.value)} /></label>
                <label className="flex gap-2"><input type="checkbox" required checked={attested} onChange={event=>setAttested(event.target.checked)} />
                    I confirmed consent for this entry and the organiser’s limited eligibility review.</label>
            </>}
            {entry && <button type="submit" className="rounded border px-3 py-2" disabled={busy}>
                {entry.case_id?'Withdraw entry consent':'Submit for eligibility review'}
            </button>}
            {notice && <p role="status">{notice}</p>}
        </form>
    </details>
}
