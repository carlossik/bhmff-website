import { useState } from 'react'
import type { RegistrationCommunication } from './registrationCommunication'

export function RegistrationLinkActions({ draft, onCompose, disabled, onCopyFallback, hideCopy }: {
    draft: Omit<RegistrationCommunication, 'channel'>
    onCompose?: (draft: RegistrationCommunication) => void
    disabled?: boolean
    onCopyFallback?: () => void
    hideCopy?: boolean
}) {
    const [notice, setNotice] = useState('')
    const button = hideCopy ? 'thq-action-primary inline-flex min-h-11 flex-1 items-center justify-center rounded-xl px-4 font-semibold disabled:opacity-50' : 'btn secondary min-h-11 justify-center disabled:opacity-50'
    const emailUnavailable = draft.correction ? !draft.recipient : false
    const whatsappUnavailable = draft.correction ? !draft.correction.whatsapp : Boolean(draft.recipient)
    async function copy() {
        try {
            await navigator.clipboard.writeText(draft.url)
            setNotice('Link copied.')
        } catch {
            onCopyFallback?.()
            setNotice('Copy the selected link using your device controls.')
        }
    }

    return <div className="space-y-2">
        <div className="flex flex-wrap gap-2">
            {onCompose && <button type="button" className={button} disabled={disabled || emailUnavailable}
                onClick={() => onCompose({ ...draft, channel: 'email' })}>Send via Email</button>}
            {onCompose && <button type="button" className={button} disabled={disabled || whatsappUnavailable}
                onClick={() => onCompose({ ...draft, channel: 'whatsapp' })}>Send via WhatsApp</button>}
            {!hideCopy && <button type="button" className={button} disabled={disabled} onClick={() => void copy()}>Copy Link</button>}
        </div>
        {hideCopy && <p className="text-sm">Communications checks channel availability and recipient permission before sending.</p>}
        {!draft.correction && whatsappUnavailable && <p className="text-sm">This invitation is bound to the recipient email address.</p>}
        {draft.correction && whatsappUnavailable && <p className="text-sm">The original applicant has no authorised WhatsApp number on this application.</p>}
        {draft.correction && emailUnavailable && <p className="text-sm">The original application has no authorised email address.</p>}
        {notice && <p className="text-sm" role="status">{notice}</p>}
    </div>
}
