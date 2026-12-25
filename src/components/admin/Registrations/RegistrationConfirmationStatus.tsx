import { useEffect, useState } from 'react'
import { supabase } from '../../../lib/supabaseClient'

type Outcome = { outcome: string; occurred_at: string; applicant_reason?: string }
const outcomeLabels: Record<string,string> = {
    submitted:'Application submitted',resubmitted:'Application resubmitted',enrolled:'Added to Squad',
    correction_requested:'Correction requested',rejected:'Application rejected',
}
type Status = { id?: string; outcome?: string; channel: string; status: string; detail?: string; created_at?: string }
const labels: Record<string,string> = {pending:'Pending',claimed:'Processing',blocked:'Needs attention',queued:'Queued',unavailable:'Recipient or channel requires review',
    permission_required:'Communication permission required',recipient_review_required:'Recipient verification required',
    delivered:'Delivered',provider_not_configured:'Provider not configured',template_unavailable:'Approved template unavailable',
    sending:'Sending',sent:'Accepted by provider',failed:'Failed',unconfirmed:'Delivery unconfirmed'}

export function RegistrationConfirmationStatus({ organisationId, submissionId, memberId, overview = false }: {
    organisationId: string; submissionId?: string; memberId?: string; overview?: boolean
}) {
    const [outcomes,setOutcomes] = useState<Outcome[]>([])
    const [items,setItems] = useState<Status[] | null>(null)
    const [dispatches,setDispatches] = useState<Status[]>([])
    const [busy,setBusy] = useState(false)
    const [notice,setNotice] = useState('')
    async function retry(channel: string) {
        if (!submissionId || busy) return
        setBusy(true)
        try {
            const { data,error } = await supabase.rpc('retry_registration_confirmation',{p_org:organisationId,p_submission:submissionId,p_channel:channel})
            if (error || !data) { setNotice('The confirmation could not be requeued. Refresh before trying again.'); return }
            setItems(items=>items?.map(item=>item.channel===channel?{...item,status:'queued',detail:undefined}:item) ?? null)
            setNotice('Confirmation requeued.')
        } finally { setBusy(false) }
    }
    async function retryOutcome(id: string) {
        if (busy) return
        setBusy(true)
        try {
            const {data,error} = await supabase.rpc('retry_blocked_registration_outcome',{p_org:organisationId,p_delivery:id})
            if (error || !data) { setNotice('This outcome could not be requeued. Refresh before trying again.'); return }
            setDispatches(current=>current.map(item=>item.id===id?{...item,status:'queued',detail:undefined}:item))
            setNotice('Outcome requeued.')
        } finally { setBusy(false) }
    }
    useEffect(()=>{
        let active=true
        setOutcomes([])
        setDispatches([])
        void supabase.rpc('list_registration_outcome_deliveries',{
            p_org:organisationId,p_submission:submissionId ?? null,p_member:memberId ?? null,
        }).then(({data,error})=>{if(active&&!error)setDispatches(data ?? [])})
        if (submissionId) void supabase.rpc('list_club_registration_outcomes',{p_org:organisationId,p_submission:submissionId})
            .then(({data,error})=>{if(active&&!error)setOutcomes(data ?? [])})
        void supabase.rpc('list_registration_confirmations',{
            p_org:organisationId,p_submission:submissionId ?? null,p_member:memberId ?? null,
        }).then(({data,error})=>{if(active&&!error)setItems(data ?? [])})
        return ()=>{active=false}
    },[organisationId,submissionId,memberId])
    return <section aria-label="Registration communications" className="space-y-2">
        <h3 className="font-bold">{overview ? 'Registration confirmation' : 'Registration communications'}</h3>
        {outcomes.length>0 && <ul className="space-y-1 text-sm">
            {outcomes.map(item => <li key={item.outcome+':'+item.occurred_at}>
                {outcomeLabels[item.outcome] ?? item.outcome} · {new Date(item.occurred_at).toLocaleString('en-GB')}
                {item.applicant_reason && <p>Applicant-facing reason. {item.applicant_reason}</p>}
            </li>)}
        </ul>}
        {!items?.length && !dispatches.length && <p className="text-sm text-[#aabcaf]">{items?'No registration confirmation recorded.':'Checking registration confirmations…'}</p>}
        {dispatches.map(item=><div key={item.id+':'+item.channel} className="border-t border-[#304335] pt-2">
            <p className="flex flex-wrap justify-between gap-2">
                <span>{item.channel==='email'?'Email':'WhatsApp'} · {outcomeLabels[item.outcome ?? ''] ?? 'Registration outcome'}</span>
                <strong>{labels[item.status] ?? item.status}</strong>
            </p>
            {item.detail && <p className="text-sm text-[#aabcaf]">{item.detail}</p>}
            {item.status==='blocked' && item.id && <button type="button" disabled={busy}
                className="mt-2 text-sm font-semibold text-lime-300" onClick={()=>void retryOutcome(item.id!)}>Requeue outcome</button>}
        </div>)}
        {items?.map(item=><div key={item.channel} className="border-t border-[#304335] pt-2">
            <p className="flex flex-wrap justify-between gap-2"><span>{item.channel==='email'?'Email confirmation':'WhatsApp confirmation'}</span>
                <strong className={item.status==='sent'?'text-[#86efac]':'text-[#fcd34d]'}>{item.status==='sent' && item.detail==='Receipt confirmed by the authorised Academy test recipient.' ? 'Delivered · receipt confirmed' : labels[item.status] ?? item.status}</strong></p>
            {overview && item.created_at && <p className="text-sm">Recorded {new Date(item.created_at).toLocaleString('en-GB')}</p>}
            {item.detail && <p className="text-sm text-[#aabcaf]">{item.detail}</p>}
            {item.status==='failed' && submissionId && <button type="button" disabled={busy}
                className="mt-2 text-sm font-semibold text-lime-300" onClick={()=>void retry(item.channel)}>Requeue confirmation</button>}
        </div>)}
        {notice && <p role="status">{notice}</p>}
    </section>
}
