import {useState} from 'react'
import {communicationsService} from '../../../services/communicationsService'
import type {SendCommunicationResult} from '../../../types/communicationTypes'

type SenderModel = 'dedicated' | 'managed_shared'
type Review = {
    recipientName:string
    recipientEnding:string
    senders:{model:SenderModel;label:string;senderEnding:string;reviewTicket:string}[]
}

export function FinanceWhatsAppReminder({organisationId,chargeId,issueId}:{
    organisationId:string;chargeId:string;issueId:string
}) {
    const [review,setReview]=useState<Review|null>(null)
    const [model,setModel]=useState<SenderModel|''>('')
    const [consent,setConsent]=useState(false)
    const [busy,setBusy]=useState(false)
    const [accepted,setAccepted]=useState(false)
    const [notice,setNotice]=useState('')
    const sender=review?.senders.find(item=>item.model===model)

    async function prepare(){
        setBusy(true)
        setNotice('')
        setModel('')
        setConsent(false)
        try {
            setReview(await communicationsService.whatsAppAction<Review>(organisationId,'finance_whatsapp_review',{chargeId,issueId}))
        } catch(error) {
            setReview(null)
            setNotice(error instanceof Error ? error.message : 'Could not review the WhatsApp reminder.')
        } finally {
            setBusy(false)
        }
    }

    async function send(){
        if(!sender || !consent || busy || accepted) return
        setBusy(true)
        setNotice('')
        try {
            const result=await communicationsService.whatsAppAction<SendCommunicationResult>(organisationId,'finance_whatsapp_reminder',{
                chargeId,issueId,whatsappSenderModel:sender.model,reviewTicket:sender.reviewTicket,whatsappConsentConfirmed:true,
            })
            setAccepted(result.accepted===1)
            setNotice(result.accepted===1 ? 'WhatsApp accepted the reminder. Check Communications for delivery status.'
                : 'No reminder was confirmed. Check Communications history before trying again.')
        } catch(error) {
            setNotice(error instanceof Error ? error.message : 'Delivery could not be confirmed. Check Communications history.')
        } finally {
            setBusy(false)
            setReview(null)
            setModel('')
            setConsent(false)
        }
    }

    return <section aria-label="Private payment WhatsApp reminder" className="my-3 space-y-3 rounded-xl border border-white/15 p-3">
        {!review && !accepted && <button type="button" disabled={busy} onClick={()=>void prepare()}
            className="rounded-lg border border-lime-300/40 px-3 py-2 font-semibold text-lime-200 disabled:opacity-50">
            {busy?'Checking WhatsApp eligibility…':'Review WhatsApp reminder'}
        </button>}
        {review && <form className="space-y-3" onSubmit={event=>{event.preventDefault();void send()}}>
            <p><strong>Recipient:</strong> {review.recipientName} · WhatsApp ending {review.recipientEnding}</p>
            <p>The reminder contains the private sign-in link. It does not include the balance or payment instructions.</p>
            <label className="block">WhatsApp sender
                <select value={model} disabled={busy} onChange={event=>{
                    setModel(review.senders.find(item=>item.model===event.target.value)?.model ?? '')
                    setConsent(false)
                }} className="mt-1 block w-full rounded-lg border border-white/15 bg-[var(--thq-admin-surface)] p-2">
                    <option value="">Choose a sender</option>
                    {review.senders.map(item=><option key={item.model} value={item.model}>
                        {item.label}{item.senderEnding ? ' · ending '+item.senderEnding : ''}
                    </option>)}
                </select>
            </label>
            <label className="flex items-start gap-2"><input type="checkbox" checked={consent} disabled={!sender || busy}
                onChange={event=>setConsent(event.target.checked)}/>
                I reviewed this recipient and confirm they agreed to WhatsApp service messages.
            </label>
            <div className="flex flex-wrap gap-2">
                <button type="submit" disabled={!sender || !consent || busy}
                    className="rounded-lg bg-lime-300 px-3 py-2 font-bold text-black disabled:opacity-50">
                    {busy?'Checking and sending…':'Send WhatsApp reminder'}
                </button>
                <button type="button" disabled={busy} onClick={()=>{setReview(null);setConsent(false);setModel('')}}
                    className="rounded-lg border border-white/20 px-3 py-2">Cancel review</button>
            </div>
        </form>}
        {notice && <p role="status" className="text-sm text-slate-300">{notice}</p>}
    </section>
}
