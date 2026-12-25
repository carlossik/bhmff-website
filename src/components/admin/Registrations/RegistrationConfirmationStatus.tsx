import { useEffect, useState } from 'react'
import { supabase } from '../../../lib/supabaseClient'

type Outcome = { outcome: string; occurred_at: string; applicant_reason?: string }
const outcomeLabels: Record<string,string> = {
    submitted:'Application submitted',resubmitted:'Application resubmitted',enrolled:'Added to Squad',
    correction_requested:'Correction requested',rejected:'Application rejected',
}
type Status = { id?: string; outcome?: string; channel: string; status: string; detail?: string; created_at?: string }
type DispatchAvailability = { channel: string; registrationOutcomeDispatchEnabled: boolean; organisationChannelEnabled: boolean; configured: boolean }
const beforeDelivery = new Set(['pending','permission_required','recipient_review_required','provider_not_configured'])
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
    const [availability,setAvailability] = useState<DispatchAvailability[] | null>(null)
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
        setAvailability(null)
        void supabase.functions.invoke('communications',{body:{action:'provider_status',organisationId}})
            .then(({data,error})=>{if(active&&!error&&Array.isArray(data?.providers))setAvailability(data.providers)})
            .catch(()=>{if(active)setAvailability(null)})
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
        <div className="rounded-xl border border-[#304335] p-3 text-sm">
            <p className="font-semibold">{availability?.length && availability.every(item=>!item.registrationOutcomeDispatchEnabled)
                ? 'Automatic sending disabled' : 'Automatic dispatch availability'}</p>
            <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-[#aabcaf]">
                {['email','whatsapp'].map(channel=>{
                    const item=availability?.find(provider=>provider.channel===channel)
                    return <p key={channel}>{channel==='email'?'Email':'WhatsApp'} · {!item ? 'Availability unavailable'
                        : !item.registrationOutcomeDispatchEnabled ? 'Disabled'
                        : item.organisationChannelEnabled && item.configured ? 'Available' : 'Club channel unavailable'}</p>
                })}
            </div>
        </div>
        {!items?.length && !dispatches.length && <p className="text-sm text-[#aabcaf]">{items?'No registration confirmation recorded.':'Checking registration confirmations…'}</p>}
        {dispatches.map(item=><div key={item.id+':'+item.channel} className="border-t border-[#304335] pt-2">
            <p className="flex flex-wrap justify-between gap-2">
                <span>{item.channel==='email'?'Email':'WhatsApp'} · {outcomeLabels[item.outcome ?? ''] ?? 'Registration outcome'}</span>
                <strong>{beforeDelivery.has(item.status) ? 'No delivery attempt' : labels[item.status] ?? item.status}</strong>
            </p>
            {beforeDelivery.has(item.status) && <p className="text-sm text-[#aabcaf]">Recipient and channel checks · {
                item.status==='pending'?'Eligible · awaiting dispatch':labels[item.status]}</p>}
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
