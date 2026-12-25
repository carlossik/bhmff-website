import { useEffect, useState, type FormEvent } from 'react'
import { CommunicationComposerModal } from '../Communications/CommunicationComposerModal'
import { InternationalTelephoneInput } from '../../common/InternationalTelephoneInput'
import { supabase } from '../../../lib/supabaseClient'
import { parseTelephone } from '../../../lib/telephone'
import { registrationInvitationMessage } from '../../../../supabase/functions/_shared/registrationInvitation'
import { IssuedRegistrationLink } from './IssuedRegistrationLink'

export type ManagedRegistrationLink = {
    id: string; club: string; crest?: string | null; primary_colour?: string | null; team: string; season: string; created_at: string; expires_at: string
    revoked_at: string | null; used_at: string | null; individual: boolean; recipient: string | null; distributable: boolean
}
export type RegistrationDistributionChannel = 'email' | 'whatsapp' | 'sms' | 'share'
type History = {id:string;channel:string;recipient:string|null;staff_name:string;status:string;created_at:string;completed:boolean}
const input = 'mt-1 block w-full rounded-lg border border-white/20 bg-[#102017] p-2 text-white'
const action = 'rounded-lg border border-white/25 px-3 py-2 font-semibold disabled:opacity-50'
const labels = { email:'Email',whatsapp:'WhatsApp',sms:'SMS',share:'Device sharing' }
const deliveryStatuses:Record<string,string> = {
    prepared:'Prepared',sending:'Waiting for provider',accepted:'Provider accepted',unconfirmed:'Delivery unconfirmed',unavailable:'Channel unavailable',
}

export function RegistrationDistributionDialog({ organisationId, link, initialChannel, secret, onClose }: {
    organisationId:string;link:ManagedRegistrationLink;initialChannel?:RegistrationDistributionChannel;secret?:string;onClose:()=>void
}) {
    const [channel,setChannel]=useState(initialChannel ?? 'email')
    const [email,setEmail]=useState(link.individual ? link.recipient ?? '' : '')
    const [phone,setPhone]=useState('')
    const [consent,setConsent]=useState(false)
    const [busy,setBusy]=useState(false)
    const [error,setError]=useState('')
    const [notice,setNotice]=useState('')
    const [url,setUrl]=useState('')
    const [preparedSecret,setPreparedSecret]=useState('')
    const capability = link.individual ? secret : preparedSecret
    const [history,setHistory]=useState<History[]>([])
    const [historyUnavailable,setHistoryUnavailable]=useState(false)
    const recipient=channel==='email' ? email.trim() : channel==='share' ? '' : parseTelephone(phone)?.number ?? ''
    const draft=registrationInvitationMessage({club:link.club,team:link.team,season:link.season,url:url || '[secure registration link]',individual:link.individual,crest:link.crest,primaryColour:link.primary_colour})
    const canAutomate=import.meta.env.VITE_REGISTRATION_DISTRIBUTION_API_PREVIEW === 'true'
    const missingSecret=link.individual && !secret

    async function loadHistory() {
        const {data,error}=await supabase.rpc('list_registration_distribution_history',{p_org:organisationId,p_source:link.id})
        setHistoryUnavailable(Boolean(error))
        if (!error) setHistory(data ?? [])
    }
    useEffect(()=>{void loadHistory()},[organisationId,link.id])

    async function prepare(event:FormEvent, automated=false) {
        event.preventDefault()
        if (busy || missingSecret || (channel!=='share' && (!consent || !recipient))) return
        setBusy(true);setUrl('');setError('');setNotice('')
        try {
            const requestId=crypto.randomUUID()
            if (automated) {
                const {data,error}=await supabase.functions.invoke('registration-distribution',{
                    body:{organisationId,linkId:link.id,originalSecret:capability || undefined,channel,recipient,confirmed:consent,requestId},
                })
                if (error || data?.status!=='accepted') throw Error('Delivery was unavailable or unconfirmed. Check history or share manually.')
                setNotice('The provider accepted the invitation.')
            } else {
                const {data,error}=await supabase.rpc('prepare_registration_distribution',{
                    p_org:organisationId,p_link:link.id,p_secret:capability || null,p_channel:channel==='share'?'share':channel,
                    p_recipient:recipient || null,p_consent:consent,p_request:requestId,
                })
                if (error || !data) throw Error(error?.code==='22023' || error?.code==='23505' ? error.message : 'Could not prepare this invitation.')
                setPreparedSecret(data.secret)
                setUrl(location.origin+(data.individual?'/register/player':'/r/'+data.linkId)+'#token='+data.secret)
            }
        } catch (failure) {
            setError(failure instanceof Error?failure.message:'Invitation could not be prepared.')
        } finally { setBusy(false);void loadHistory() }
    }

    function resetPreview() { setUrl('');setConsent(false);setNotice('') }

    const handoff = channel==='email' ? 'mailto:'+encodeURIComponent(recipient)+'?subject='+encodeURIComponent(draft.subject)+'&body='+encodeURIComponent(draft.text)
        : channel==='sms' ? 'sms:'+recipient+(/iPhone|iPad|iPod/.test(navigator.userAgent)?'&':'?')+'body='+encodeURIComponent(draft.text)
        : 'https://wa.me/'+recipient.replace(/^\+/,'')+'?text='+encodeURIComponent(draft.text)

    return <CommunicationComposerModal title={initialChannel ? 'Send registration link' : 'Registration invitation history'}
        onClose={onClose} registrationContent={
        <div className="min-w-0 space-y-4">
            <p>{link.club} · {link.team} · {link.season}</p>
            {initialChannel && missingSecret && <p>For an individual invitation, create a replacement link to preserve the original email restriction.</p>}
            {initialChannel && !missingSecret && <form onSubmit={event=>void prepare(event)} className="min-w-0 space-y-3">
                <label className="block">Channel<select value={channel} className={input} disabled={busy}
                    onChange={event=>{setChannel(event.target.value as RegistrationDistributionChannel);resetPreview()}}>
                    {Object.entries(labels).map(([value,label])=><option key={value} value={value}>{label}</option>)}
                </select></label>
                {channel==='email' && <label className="block">Recipient email<input type="email" required maxLength={254} className={input}
                    readOnly={link.individual} value={email} disabled={busy} onChange={event=>{setEmail(event.target.value);resetPreview()}} /></label>}
                {(channel==='whatsapp' || channel==='sms') && <InternationalTelephoneInput label="Recipient telephone" value={phone}
                    fieldClassName={input} disabled={busy} required onChange={value=>{setPhone(value);resetPreview()}} />}
                {channel!=='share' && <label className="flex items-center gap-2"><input type="checkbox" checked={consent} disabled={busy}
                    onChange={event=>{setConsent(event.target.checked);setUrl('')}} />The recipient agreed to receive this registration invitation.</label>}
                <div className="rounded-xl border border-white/20 p-3">
                    {link.crest && /^https:\/\//i.test(link.crest) && <img src={link.crest} alt="" referrerPolicy="no-referrer" className="mb-2 h-10 w-10 object-contain" />}
                    <strong>{draft.subject}</strong><p className="mt-2 whitespace-pre-wrap [overflow-wrap:anywhere]">
                        {url ? draft.text.replace(url, '[Secure registration link]') : draft.text}
                    </p>
                </div>
                {channel !== 'share' && !canAutomate && <p className="text-sm">Automated sending is unavailable. Prepare the invitation to open your device’s {labels[channel]} composer.</p>}
                {!url && <div className="flex flex-wrap gap-2">
                    <button className={action} disabled={busy || (channel!=='share' && (!consent || !recipient))}>Prepare {channel==='share'?'share link':'manual invitation'}</button>
                    {canAutomate && channel!=='share' && <button type="button" className={action} disabled={busy || !consent || !recipient}
                        onClick={event=>void prepare(event,true)}>Send automatically</button>}
                </div>}
                {url && <>
                    {channel==='share' && typeof navigator.share==='function'
                        ? <button type="button" className={action} onClick={()=>void navigator.share({title:draft.subject,text:draft.text}).catch((failure:unknown)=>{
                            if (!(failure instanceof DOMException && failure.name==='AbortError')) setError('Device sharing was unavailable. Use Copy link.')
                        })}>Share on this device</button>
                        : channel!=='share' && <a className={action} href={handoff} target={channel==='whatsapp'?'_blank':undefined}
                            rel="noopener noreferrer" referrerPolicy="no-referrer">Open {channel==='email'?'email composer':channel==='sms'?'SMS composer':'in WhatsApp'}</a>}
                    <p className="text-sm">This message is prepared for manual sharing. TournamentHQ cannot confirm delivery from your device.</p>
                    <IssuedRegistrationLink url={url} description={link.team+' · '+link.season} />
                </>}
            </form>}
            {notice && <p role="status">{notice}</p>}
            {error && <p role="alert">{error}</p>}
            <section className="space-y-2">
                <h3 className="font-semibold">Invitation history</h3>
                {historyUnavailable && <p role="status">Invitation history is unavailable.</p>}
                {!historyUnavailable && history.length===0 && <p>No invitations recorded.</p>}
                {history.map(row=><div key={row.id} className="rounded-lg border border-white/15 p-3">
                    <p>{row.channel} {row.recipient && '· '+row.recipient} · {deliveryStatuses[row.status] ?? row.status}</p>
                    <p className="text-sm">{new Date(row.created_at).toLocaleString('en-GB')} · {row.staff_name}</p>
                    {row.completed && <p>A registration was completed through this link.</p>}
                </div>)}
            </section>
        </div>
    } />
}
