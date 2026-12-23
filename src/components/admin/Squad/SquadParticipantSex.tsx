import { CompetitionEntryConsent } from './CompetitionEntryConsent'
import { useEffect, useState } from 'react'
import { supabase } from '../../../lib/supabaseClient'
import { sexOptions } from '../../../pages/public/ParticipantSexField'

export function SquadParticipantSex({ organisationId,memberId }: { organisationId:string; memberId:string }) {
    const [saved,setSaved] = useState<string | null>(null)
    const [value,setValue] = useState('')
    const [notice,setNotice] = useState('')
    const [busy,setBusy] = useState(false)
    useEffect(()=>{
        let active=true
        setSaved(null)
        void supabase.rpc('get_squad_participant_sex',{p_org:organisationId,p_member:memberId}).then(({data,error})=>{
            if (!active) return
            if (error || !data) { setNotice('Participant sex is unavailable to your account.'); return }
            setSaved(data)
            setValue(data)
        })
        return ()=>{active=false}
    },[organisationId,memberId])
    async function save() {
        setBusy(true)
        setNotice('')
        try {
            const {error}=await supabase.rpc('set_squad_participant_sex',{p_org:organisationId,p_member:memberId,p_sex:value})
            if (error) { setNotice('The update could not be saved. Check your access and try again.'); return }
            setSaved(value)
            setNotice('Participant details saved.')
        } finally { setBusy(false) }
    }
    if (!saved) return notice ? <p role="status">{notice}</p> : null
    return <section className="squad-profile-card">
        <h3>Participant details</h3>
        <label className="block">Sex
            <select className="ml-2 rounded border border-[var(--profile-border)] bg-[var(--profile-input)] p-2"
                value={value} disabled={busy} onChange={event=>{setValue(event.target.value);setNotice('')}}>
                <option value="not_specified">Not specified</option>
                {sexOptions.map(([option,label])=><option key={option} value={option}>{label}</option>)}
            </select>
        </label>
        <button className="squad-profile-link mt-2" type="button" disabled={busy || value===saved} onClick={()=>void save()}>
            {busy?'Saving…':'Save participant details'}
        </button>
        {notice && <p role="status">{notice}</p>}
        <CompetitionEntryConsent organisationId={organisationId} memberId={memberId} />
        <CompetitionEligibilityCheck organisationId={organisationId} memberId={memberId} key={saved} />
    </section>
}

function CompetitionEligibilityCheck({ organisationId,memberId }: { organisationId:string; memberId:string }) {
    const [competitions,setCompetitions] = useState<{id:string;name:string}[]>([])
    const [id,setId] = useState('')
    const [result,setResult] = useState<{status:string;reasons:string[]} | null>(null)
    const [busy,setBusy] = useState(false)
    const [error,setError] = useState('')
    useEffect(()=>{
        let active=true
        void supabase.rpc('list_squad_participant_eligibility_competitions',{p_org:organisationId,p_member:memberId}).then(({data})=>{
            if (active) setCompetitions(data ?? [])
        })
        return ()=>{active=false}
    },[organisationId,memberId])
    async function check() {
        setBusy(true)
        setResult(null)
        setError('')
        try {
            const {data,error}=await supabase.rpc('check_competition_participant_eligibility',{
                p_competition:id,p_org:organisationId,p_member:memberId,
            })
            if (error || !data) { setError('Eligibility could not be checked. Confirm club and competition access.'); return }
            setResult(data)
        } finally { setBusy(false) }
    }
    if (!competitions.length) return null
    return <section className="mt-4 space-y-2 border-t border-[var(--profile-border)] pt-3">
        <label>Competition <select className="rounded border p-2" value={id} disabled={busy}
            onChange={event=>{setId(event.target.value);setResult(null);setError('')}}>
            <option value="">Select an entered competition</option>
            {competitions.map(competition=><option key={competition.id} value={competition.id}>{competition.name}</option>)}
        </select></label>
        <button type="button" className="squad-profile-link ml-2" disabled={!id || busy} onClick={()=>void check()}>Check configured rules</button>
        {error && <p role="status">{error}</p>}
        {result && <div role="status">
            <p className={result.status==='review_required'?'squad-attention':undefined}>
                {result.status==='review_required'?'Review required':result.status==='configured_checks_met'?'Configured checks met':'No checks configured'}
            </p>
            {result.reasons.map(reason=><p key={reason}>{reason}</p>)}
        </div>}
    </section>
}
