import { useEffect, useState } from 'react'
import { sampleMessage, templateCanSend, type TemplateManagementService, type TemplateRecord } from '../../../supabase/functions/_shared/whatsapp/templates'

export type ControlledTestStatus = {
    configured: boolean
    recipientEnding?: string
    canActivate?: boolean
    activated?: boolean
    outcome?: string
    delivery?: string | null
    reply?: boolean
}
type Props = {
    accountLabel: string
    connected: boolean
    ready: boolean
    messagingReady: boolean
    service: TemplateManagementService
    getStatus(): Promise<ControlledTestStatus>
    send(id: string): Promise<ControlledTestStatus>
    activate(): Promise<ControlledTestStatus>
}

export function WhatsAppConnectionReadiness({ accountLabel, connected, ready, messagingReady, service, getStatus, send, activate }: Props) {
    const [templates, setTemplates] = useState<TemplateRecord[]>([])
    const [status, setStatus] = useState<ControlledTestStatus | null>(null)
    const [selection, setSelection] = useState('')
    const [confirmed, setConfirmed] = useState(false)
    const [activateConfirmed, setActivateConfirmed] = useState(false)
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState('')
    const chosen = templates.find(item => item.id === selection)
    const receive = (cause: unknown) => setError(cause instanceof Error ? cause.message : 'Unable to check the test status.')

    useEffect(() => {
        let active = true
        if (!ready) return
        void Promise.all([service.list(), getStatus()]).then(([items, next]) => {
            if (active) {
                setTemplates(items.filter(item => templateCanSend(item)))
                setStatus(next)
            }
        }).catch(cause => { if (active) receive(cause) })
        return () => { active = false }
    }, [ready, service, getStatus])

    async function check(sendMessage: boolean) {
        if (busy || (sendMessage && (!chosen || !confirmed || !messagingReady || Boolean(status?.outcome)))) return
        setError('')
        setBusy(true)
        try {
            if (sendMessage && chosen) {
                setConfirmed(false)
                setStatus(await send(chosen.id))
            } else {
                const [items, next] = await Promise.all([service.sync(), getStatus()])
                setTemplates(items.filter(item => templateCanSend(item)))
                setStatus(next)
            }
        } catch (cause) { receive(cause) }
        finally { setBusy(false) }
    }

    async function approveActivation() {
        if (busy || !activateConfirmed || !status?.canActivate) return
        setBusy(true)
        setError('')
        try { setStatus(await activate()) }
        catch (cause) { receive(cause) }
        finally { setBusy(false); setActivateConfirmed(false) }
    }

    return <section className="wa-template" aria-label="WhatsApp readiness and controlled test">
        <h3>Readiness and test</h3>
        <ul>
            <li>Customer account: {connected ? accountLabel : 'Awaiting Meta authorisation'}</li>
            <li>Connection: {ready ? 'Credentials available' : 'Complete setup or reconnect'}</li>
            <li>Approved Utility templates: {templates.length}</li>
            <li>Synthetic test recipient: {status?.configured ? 'Ending ' + status.recipientEnding : 'Awaiting an authorised test number'}</li>
        </ul>
        {ready && !messagingReady && <p role="status">The controlled send requires verified Meta messaging access. Review the account and sender checks in WhatsApp Setup.</p>}
        {error && <p role="alert">{error}</p>}
        {ready && <button type="button" disabled={busy} onClick={() => void check(false)}>Refresh test readiness</button>}
        {ready && status?.configured && <>
            <label>Approved template<select value={selection} onChange={event => { setSelection(event.target.value); setConfirmed(false) }} disabled={busy}>
                <option value="">Choose a template</option>
                {templates.map(item => <option key={item.id} value={item.id}>{item.draft.name} ({item.draft.locale})</option>)}
            </select></label>
            {chosen && <p className="wa-sample">{sampleMessage(chosen.draft)}</p>}
            <label><span><input type="checkbox" checked={confirmed} disabled={busy} onChange={event => setConfirmed(event.target.checked)} />
                {' '}I authorise one WhatsApp service message to the synthetic recipient shown above.</span></label>
            <button type="button" disabled={busy || !chosen || !confirmed || !messagingReady || Boolean(status.outcome)} onClick={() => void check(true)}>Send one controlled test</button>
            {status.activated && <p role="status">Customer WhatsApp sending is active.</p>}
            {status.canActivate && <div className="wa-review">
                <label><span><input type="checkbox" checked={activateConfirmed} disabled={busy} onChange={event =>
                    setActivateConfirmed(event.target.checked)} />{' '}I approve enabling service messages for this workspace.</span></label>
                <button type="button" disabled={busy || !activateConfirmed} onClick={() => void approveActivation()}>Activate WhatsApp sending</button>
            </div>}
            {status.outcome && <dl aria-label="Controlled test evidence">
                <dt>Attempt</dt><dd>{status.outcome}</dd>
                <dt>Delivery</dt><dd>{status.delivery ?? 'Awaiting provider status'}</dd>
                <dt>Incoming message</dt><dd>{status.reply ? 'Received from the test number' : 'Awaiting a message from the test number'}</dd>
            </dl>}
        </>}
    </section>
}
