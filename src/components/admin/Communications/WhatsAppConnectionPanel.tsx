import { useEffect, useRef, useState } from 'react'
import { whatsAppConnectionService, type WhatsAppConnectionStatus, type WhatsAppTemplateReview, type WhatsAppCustomerReadiness } from '../../../services/whatsAppConnectionService'

export function WhatsAppConnectionPanel({ organisationId, competitionId, onChanged, initialMode = 'business_app' }: { organisationId: string; competitionId?: string; onChanged: () => void; initialMode?: 'business_app' | 'platform' }) {
    const [status, setStatus] = useState<WhatsAppConnectionStatus | null>(null)
    const [mode, setMode] = useState<'business_app' | 'platform'>(initialMode)
    const [prepared, setPrepared] = useState<Awaited<ReturnType<typeof whatsAppConnectionService.prepare>> | null>(null)
    const [busy, setBusy] = useState(false)
    const [disconnectReview, setDisconnectReview] = useState(false)
    const [renewOpen, setRenewOpen] = useState(false)
    const [renewToken, setRenewToken] = useState('')
    const [error, setError] = useState('')
    const [readiness, setReadiness] = useState<WhatsAppCustomerReadiness | null>(null)
    const [templateDraft, setTemplateDraft] = useState({ name: "", text: "" })
    const [submissionNote, setSubmissionNote] = useState("")
    const [templateReviews, setTemplateReviews] = useState<WhatsAppTemplateReview[] | null>(null)
    const [revision, setRevision] = useState(0)
    const cancelRef = useRef<(() => void) | null>(null)

    useEffect(() => {
        let active = true
        setReadiness(null)
        setTemplateReviews(null)
        setPrepared(null)
        setStatus(null)
        setBusy(false)
        setError('')
        void whatsAppConnectionService.status(organisationId, competitionId).then(async (result) => {
            if (!active) return
            setStatus(result)
            if (result.setupAvailable && result.canManage) {
                const connection = await whatsAppConnectionService.prepare(organisationId, mode, competitionId)
                if (active) setPrepared(connection)
            }
        }).catch((caught) => { if (active) setError(caught instanceof Error ? caught.message : 'Unable to load WhatsApp settings.') })
        return () => { active = false; cancelRef.current?.(); cancelRef.current = null }
    }, [organisationId, competitionId, mode, revision])

    function connect() {
        if (!prepared) return
        setBusy(true)
        setError('')
        const attempt = whatsAppConnectionService.connect(organisationId, prepared, competitionId)
        let active = true
        cancelRef.current = () => { active = false; attempt.cancel() }
        void attempt.promise.then(() => { if (active) onChanged() })
            .catch((caught) => { if (active) setError(caught instanceof Error ? caught.message : 'Unable to connect WhatsApp.') })
            .finally(() => { if (active) { setBusy(false); cancelRef.current = null; setRevision((value) => value + 1) } })
    }
    async function renewPlatformToken() {
        if (!renewToken.trim()) { setError('Enter the new access token.'); return }
        setBusy(true)
        setError('')
        try {
            await whatsAppConnectionService.refreshToken(organisationId, renewToken.trim(), competitionId)
            setRenewToken('')
            setRenewOpen(false)
            setRevision((value) => value + 1)
            onChanged()
        } catch (caught) { setError(caught instanceof Error ? caught.message : 'Unable to renew the sender token.') }
        finally { setBusy(false) }
    }
    async function checkReadiness() {
        setBusy(true)
        setError('')
        try {
            setReadiness(await whatsAppConnectionService.customerReadiness(organisationId, competitionId))
        } catch (caught) {
            setError(caught instanceof Error ? caught.message : 'Unable to verify customer-owned WhatsApp readiness.')
        } finally { setBusy(false) }
    }

    const starterTemplates = [
        { name: 'training_invitation', text: 'Please confirm availability for the training session arranged by your club.' },
        { name: 'match_availability', text: 'Please confirm availability for the upcoming match arranged by your club.' },
        { name: 'rsvp_reminder', text: 'Your club is waiting for your response to an outstanding invitation. Please update your availability.' },
        { name: 'training_cancellation', text: 'Your scheduled club training session has been cancelled. Please check with your club for the revised arrangements.' },
        { name: 'payment_request', text: 'Your club has issued a payment request. Please sign in to review the request and the available payment options.' },
    ]
    async function submitTemplate(draft = templateDraft) {
        setBusy(true)
        setError('')
        setSubmissionNote('')
        try {
            const { template } = await whatsAppConnectionService.submitUtilityTemplate(organisationId, draft.name, draft.text, competitionId)
            setSubmissionNote(`Meta returned ${template.status} for ${template.name}. Refresh approval status to check for updates.`)
            setTemplateDraft({ name: '', text: '' })
        } catch (caught) {
            setError(caught instanceof Error ? caught.message : 'Unable to submit the template. Check approval status before trying again.')
        } finally { setBusy(false) }
    }
    async function loadTemplateReviews() {
        setBusy(true)
        setError('')
        try {
            setTemplateReviews((await whatsAppConnectionService.templateReviews(organisationId, competitionId)).templates)
        } catch (caught) {
            setError(caught instanceof Error ? caught.message : 'Unable to load template reviews.')
        } finally { setBusy(false) }
    }
    async function disconnect() {
        setBusy(true)
        setError('')
        try { await whatsAppConnectionService.disconnect(organisationId, competitionId); setDisconnectReview(false); setRevision((value) => value + 1); onChanged() }
        catch (caught) { setError(caught instanceof Error ? caught.message : 'Unable to disconnect WhatsApp.') }
        finally { setBusy(false) }
    }
    const button = 'rounded-xl border border-white/20 px-4 py-2 text-sm font-bold text-white disabled:opacity-50'
    return <section className="rounded-2xl border border-white/10 bg-[#08120c] p-5 font-sans sm:p-6">
        <h3 className="text-xl font-black text-white">Your organisation’s WhatsApp Business account</h3>
        <p className="mt-2 text-sm leading-6 text-slate-400">Connect your business number to send service messages directly from your organisation. You can also share announcements manually to existing groups.</p>
        {status?.sender && <p className="mt-3 text-sm font-bold text-emerald-200">{status.sender.verifiedName} · {status.sender.displayPhoneNumber} · {status.ready ? 'Credentials configured — test delivery before use' : 'Reconnect required'}</p>}
        {status && !status.setupAvailable && !status.ready && <p className="mt-3 text-sm text-amber-200">Direct business messaging is awaiting platform setup. Share to WhatsApp is available below.</p>}
        {status?.setupAvailable && status.canManage && <div className="mt-4 flex flex-wrap items-center gap-3">
            <label className="text-sm text-slate-300">Account type
                <select value={mode} disabled={busy} onChange={(event) => setMode(event.target.value as typeof mode)} className="mt-2 block w-full max-w-full rounded-lg bg-[#142019] p-2 text-white sm:ml-3 sm:mt-0 sm:inline-block sm:w-auto">
                    <option value="business_app">WhatsApp Business app on a phone</option>
                    <option value="platform">Existing WhatsApp Business Platform / API</option>
                </select>
            </label>
            <button className={button} disabled={busy || !prepared} onClick={connect}>{busy ? 'Connecting…' : status.connected ? 'Reconnect with Meta' : 'Connect with Meta'}</button>
            <button className={button} disabled={busy} onClick={() => setRevision((value) => value + 1)}>Refresh options</button>
        </div>}
        {status?.ready && status.canManage && status.sender?.onboardingMode === 'business_app' && <section className="mt-4 rounded-xl border border-white/15 p-4">
            <h4 className="font-bold text-white">Verify messaging access and billing</h4>
            <button type="button" className={`${button} mt-3`} disabled={busy} onClick={() => void checkReadiness()}>Check customer account</button>
            {readiness && <div className="mt-3 space-y-2 text-sm text-slate-200" role="status">
                <p>Messaging account assignment · {readiness.assignment}</p>
                <p>Effective asset tasks · {readiness.tasks.join(', ') || 'Not returned'}</p>
                <p>Account health · {readiness.accountHealth} · Sender health · {readiness.senderHealth}</p>
                <p>Sender status · {readiness.senderStatus} · Funding link · {readiness.funding.replaceAll('_', ' ')}</p>
                <p>For Meta code 10, review effective Messages access on this customer’s Messaging account. Verify delivery, a document attachment and inbound reply separately before go-live.</p>
            </div>}
            <details className="mt-4">
                <summary className="cursor-pointer text-lime-200">Starter Utility templates</summary>
                <ul className="mt-3 grid gap-3">
                    {starterTemplates.map(draft => <li className="rounded-lg border border-white/15 p-3" key={draft.name}>
                        <p className="font-bold">{draft.name}</p><p className="my-2 text-sm">{draft.text}</p>
                        <button type="button" className={button} disabled={busy} onClick={() => void submitTemplate(draft)}>Submit {draft.name.replaceAll('_', ' ')} to Meta</button>
                    </li>)}
                </ul>
            </details>
            <h4 className="font-bold text-white">Utility template approvals</h4>
            <button className={`${button} mt-3`} disabled={busy} onClick={() => void loadTemplateReviews()}>
                {templateReviews ? 'Refresh approval status' : 'View approval status'}
            </button>
            <details className="mt-3">
                <summary className="cursor-pointer text-lime-200">Create English Utility template</summary>
                <form className="mt-3 grid gap-3" onSubmit={event => { event.preventDefault(); void submitTemplate() }}>
                    <label className="grid gap-1 text-sm">Template name
                        <input className="rounded-lg bg-[#142019] p-2" required maxLength={80} pattern="[a-z][a-z0-9_]*"
                            value={templateDraft.name} onChange={event => setTemplateDraft({ ...templateDraft, name: event.target.value })} />
                    </label>
                    <label className="grid gap-1 text-sm">Service message
                        <textarea className="rounded-lg bg-[#142019] p-2" required rows={4} maxLength={1024}
                            value={templateDraft.text} onChange={event => setTemplateDraft({ ...templateDraft, text: event.target.value })} />
                    </label>
                    <p className="text-xs text-slate-300">Use text without variables. Meta reviews the category and content before the template can be sent.</p>
                    <button className={`${button} justify-self-start`} disabled={busy || !templateDraft.name.trim() || !templateDraft.text.trim()}>Submit to Meta for review</button>
                </form>
            </details>
            {submissionNote && <p className="mt-2 text-sm" role="status">{submissionNote}</p>}
            {templateReviews && <div className="mt-3 space-y-3">
                <dl className="grid grid-cols-3 gap-2">
                    {['APPROVED', 'PENDING', 'REJECTED'].map(review => <div key={review} className="rounded-lg border border-white/15 p-2">
                        <dt className="text-xs capitalize text-slate-300">{review.toLowerCase()}</dt>
                        <dd className="text-lg font-bold text-lime-300">{templateReviews.filter(template => template.status === review).length}</dd>
                    </div>)}
                </dl>
                {templateReviews.length ? <ul className="divide-y divide-white/10 text-sm text-slate-200">
                    {templateReviews.map(template => <li key={template.id} className="flex flex-wrap justify-between gap-2 py-2">
                        <span className="min-w-0 break-all">{template.name} · {template.language}</span>
                        <span>{template.status}</span>
                    </li>)}
                </ul> : <p className="text-sm text-slate-300">No utility templates found.</p>}
            </div>}
        </section>}
        {status?.canRefreshToken && status.sender?.onboardingMode === 'platform' && <div className="mt-4 rounded-xl border border-emerald-500/30 p-4">
            <h4 className="font-bold text-white">Platform sender credentials</h4>
            <p className="mt-1 text-sm text-slate-300">Platform administrators can renew an existing test or system-user token here. Club-owned accounts use Meta onboarding instead.</p>
            {!renewOpen ? <button className={`${button} mt-3`} disabled={busy} onClick={() => setRenewOpen(true)}>Renew access token</button> :
                <div className="mt-3 space-y-3">
                    <label className="block text-sm text-white" htmlFor="thq-whatsapp-renew-token">New Meta access token</label>
                    <input id="thq-whatsapp-renew-token" type="password" autoComplete="off" spellCheck={false} value={renewToken} disabled={busy}
                        onChange={(event) => setRenewToken(event.target.value)} className="w-full rounded-lg border border-white/20 bg-[#142019] p-3 text-white" />
                    <p className="text-xs text-slate-400">Sent only to the secured Supabase function for Meta validation and encrypted storage. Never include tokens in screenshots.</p>
                    <div className="flex gap-2">
                        <button className={button} disabled={busy || !renewToken.trim()} onClick={() => void renewPlatformToken()}>{busy ? 'Verifying…' : 'Validate and save'}</button>
                        <button className={button} disabled={busy} onClick={() => { setRenewToken(''); setRenewOpen(false) }}>Cancel</button>
                    </div>
                </div>}
        </div>}
        {status?.canManage && status.connected && <div className="mt-3">
            {!disconnectReview ? <button className={button} disabled={busy} onClick={() => setDisconnectReview(true)}>Disconnect</button> : <div className="flex flex-wrap items-center gap-3 text-sm text-slate-300">
                <span>Stop direct sends from this organisation’s number? Message history is retained.</span>
                <button className={button} disabled={busy} onClick={() => void disconnect()}>Confirm disconnect</button>
                <button className={button} disabled={busy} onClick={() => setDisconnectReview(false)}>Keep connected</button>
            </div>}
        </div>}
        {mode === 'business_app' && status?.setupAvailable && <p className="mt-3 text-xs text-slate-400">Meta determines whether your existing number can remain active in the Business app while connected. Only complete onboarding if Meta confirms the setup you want.</p>}
        {mode === 'platform' && status?.setupAvailable && <p className="mt-3 text-xs text-slate-400">Select your existing Cloud API account and number in Meta. A number managed by another provider may require that provider’s assistance before it can be connected.</p>}
        {error && <p role="alert" className="mt-3 text-sm text-red-200">{error}</p>}
    </section>
}
