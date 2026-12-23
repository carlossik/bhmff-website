import { useEffect, useState } from 'react'
import { supabase } from '../../../lib/supabaseClient'

type Status = { channel: string; status: string; detail?: string; created_at?: string }
const labels: Record<string,string> = {queued:'Queued · live sending disabled',unavailable:'Unavailable',
    sending:'Sending',sent:'Accepted by provider',failed:'Failed',unconfirmed:'Delivery unconfirmed'}

export function RegistrationConfirmationStatus({ organisationId, submissionId, memberId, overview = false }: {
    organisationId: string; submissionId?: string; memberId?: string; overview?: boolean
}) {
    const [items,setItems] = useState<Status[] | null>(null)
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
    useEffect(()=>{
        let active=true
        void supabase.rpc('list_registration_confirmations',{
            p_org:organisationId,p_submission:submissionId ?? null,p_member:memberId ?? null,
        }).then(({data,error})=>{if(active&&!error)setItems(data ?? [])})
        return ()=>{active=false}
    },[organisationId,submissionId,memberId])
    return <section aria-label="Registration communications" className="space-y-2">
        <h3 className="font-bold">{overview ? 'Registration confirmation' : 'Registration communications'}</h3>
        {!items?.length && <p className="text-sm text-[#aabcaf]">{items?'No registration confirmation recorded.':'Checking registration confirmations…'}</p>}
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
