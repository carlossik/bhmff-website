import { useEffect, useState } from 'react'
import { communicationsService } from '../../../services/communicationsService'

type SentContent = {
    recipient: string | null
    sender: string | null
    subject: string | null
    text: string | null
    html: string | null
    original: boolean
}

const previewPolicy = '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src https://*.supabase.co/storage/v1/object/public/organisation-assets/; style-src \'unsafe-inline\'; form-action \'none\'; base-uri \'none\'">'

export function SentEmailContent({ organisationId, deliveryId }: { organisationId: string; deliveryId: string }) {
    const [message, setMessage] = useState<SentContent | null>(null)
    const [failure, setFailure] = useState(false)
    const [showHtml, setShowHtml] = useState(false)
    useEffect(() => {
        let active = true
        void communicationsService.sentEmailDetail<SentContent>(organisationId, deliveryId).then(data => {
            if (active) setMessage(data)
        }, () => { if (active) setFailure(true) })
        return () => { active = false }
    }, [organisationId, deliveryId])
    if (failure) return <p role="status">Email content is unavailable.</p>
    if (!message) return <p role="status">Loading email content…</p>
    return <div className="mt-4 min-w-0 space-y-3 border-t border-current/20 pt-3">
        <h6 className="break-words font-semibold">{message.subject || 'Subject unavailable'}</h6>
        {message.sender && <p className="break-all text-sm">From {message.sender}</p>}
        {message.recipient && <p className="break-all text-sm">To {message.recipient}</p>}
        <p className="text-sm">{message.original ? 'Original content from the delivery provider.' :
            'Saved message text. The original provider copy is unavailable.'}</p>
        {message.html && <button type="button" className="btn secondary" aria-expanded={showHtml}
            onClick={() => setShowHtml(current => !current)}>{showHtml ? 'Hide branded preview' : 'View branded preview'}</button>}
        {showHtml && message.html && <iframe title="Read-only branded email preview" sandbox="" tabIndex={-1}
            referrerPolicy="no-referrer" className="pointer-events-none h-96 w-full rounded-xl border border-current/20 bg-white"
            srcDoc={previewPolicy + message.html} />}
        {message.text && <p className="whitespace-pre-wrap break-words text-sm">{message.text}</p>}
        {!message.text && !message.html && <p className="text-sm">This delivery has no saved body.</p>}
    </div>
}
