import { useEffect, useRef, useState } from 'react'
import { whatsAppConnectionService, type WhatsAppConnectionStatus, type WhatsAppTemplateReview, type WhatsAppCustomerReadiness } from '../../../services/whatsAppConnectionService'

type TemplateDraft = { name: string; text: string }
type WhatsAppConnectionPanelProps = {
    organisationId: string
    competitionId?: string
    onChanged?: () => void
    initialMode?: 'business_app' | 'platform'
    templateOrganisationName?: string
}

export function WhatsAppConnectionPanel({
    organisationId, competitionId, onChanged, initialMode = 'business_app', templateOrganisationName,
}: WhatsAppConnectionPanelProps) {
    const templatesOnly = templateOrganisationName !== undefined
    const [status, setStatus] = useState<WhatsAppConnectionStatus | null>(null)
    const [mode, setMode] = useState<'business_app' | 'platform'>(initialMode)
    const [prepared, setPrepared] = useState<Awaited<ReturnType<typeof whatsAppConnectionService.prepare>> | null>(null)
    const [busy, setBusy] = useState(false)
    const [disconnectReview, setDisconnectReview] = useState(false)
    const [renewOpen, setRenewOpen] = useState(false)
    const [renewToken, setRenewToken] = useState('')
    const [error, setError] = useState('')
    const [view, setView] = useState<'setup' | 'templates'>('setup')
    const [filter, setFilter] = useState('')
    const [query, setQuery] = useState('')
    const [previewId, setPreviewId] = useState('')
    const [readiness, setReadiness] = useState<WhatsAppCustomerReadiness | null>(null)
    const [templateDraft, setTemplateDraft] = useState<TemplateDraft>({ name: '', text: '' })
    const [templateToSubmit, setTemplateToSubmit] = useState<TemplateDraft | null>(null)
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
            if (templatesOnly) {
                if (result.ready && result.canManage && result.sender?.onboardingMode === 'business_app') {
                    const { templates } = await whatsAppConnectionService.templateReviews(organisationId, competitionId)
                    if (active) setTemplateReviews(templates)
                }
                return
            }
            if (result.setupAvailable && result.canManage) {
                const connection = await whatsAppConnectionService.prepare(organisationId, mode, competitionId)
                if (active) setPrepared(connection)
            }
        }).catch((caught) => { if (active) setError(caught instanceof Error ? caught.message : 'Unable to load WhatsApp settings.') })
        return () => { active = false; cancelRef.current?.(); cancelRef.current = null }
    }, [organisationId, competitionId, mode, revision, templatesOnly])

    function connect() {
        if (!prepared) return
        setBusy(true)
        setError('')
        const attempt = whatsAppConnectionService.connect(organisationId, prepared, competitionId)
        let active = true
        cancelRef.current = () => { active = false; attempt.cancel() }
        void attempt.promise.then(() => { if (active) onChanged?.() })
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
            onChanged?.()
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
    async function submitTemplate() {
        if (!templateToSubmit || busy) return
        const draft = templateToSubmit
        setBusy(true)
        setError('')
        setSubmissionNote('')
        try {
            const { template } = await whatsAppConnectionService.submitUtilityTemplate(organisationId, draft.name, draft.text, competitionId)
            setSubmissionNote(`Meta returned ${template.status} for ${template.name}. Refresh approval status to check for updates.`)
            setTemplateReviews(current => [{ ...template, body: draft.text }, ...(current ?? []).filter(item => item.id !== template.id)])
            setTemplateToSubmit(null)
            if (templateDraft.name.trim() === draft.name && templateDraft.text.trim() === draft.text) {
                setTemplateDraft({ name: '', text: '' })
            }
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
        try { await whatsAppConnectionService.disconnect(organisationId, competitionId); setDisconnectReview(false); setRevision((value) => value + 1); onChanged?.() }
        catch (caught) { setError(caught instanceof Error ? caught.message : 'Unable to disconnect WhatsApp.') }
        finally { setBusy(false) }
    }
    const button = 'rounded-xl border border-white/20 px-4 py-2 text-sm font-bold text-white disabled:opacity-50'
    const eligible = Boolean(status?.ready && status.canManage && status.sender?.onboardingMode === 'business_app')
    const messagingReady = readiness?.assignment === 'found' && readiness.tasks.includes('MESSAGING') &&
        readiness.accountHealth === 'AVAILABLE' && readiness.senderHealth === 'AVAILABLE'
    const steps = [
        { title: 'Connect your business account', detail: 'Connect an existing eligible WhatsApp Business number.', done: Boolean(status?.connected) },
        { title: 'Verify messaging permissions', detail: 'Check effective access and the health of your connected sender.', done: Boolean(messagingReady) },
        { title: 'Configure billing', detail: 'Confirm your organisation’s own payment method in Meta.', done: false },
        { title: 'Install message templates', detail: 'Choose from the ready-made Utility templates.', done: Boolean(templateReviews?.some(item => item.status === 'APPROVED')) },
        { title: 'Test your connection', detail: 'Verify messages, documents and incoming replies with an authorised test recipient.', done: false },
        { title: 'Activate WhatsApp', detail: 'Complete the controlled tests before enabling club communications.', done: false },
    ]
    const nextStep = steps.findIndex(step => !step.done)
    const completeCount = steps.filter(step => step.done).length
    const visibleTemplates = templateReviews?.filter(item => (!filter || item.status === filter) &&
        item.name.replaceAll('_', ' ').toLowerCase().includes(query.trim().toLowerCase()))
    const preview = templateReviews?.find(item => item.id === previewId)
    const pill = (status: string) => status === 'APPROVED' ? 'bg-[#1b3c29] text-emerald-300'
        : status === 'REJECTED' ? 'bg-[#46282a] text-red-200' : 'bg-[#403821] text-amber-200'

    return <section className="min-w-0 space-y-4 rounded-xl border border-[#30442e] bg-[#101b11] p-3 font-sans sm:p-5">
        {!templatesOnly && <nav className="flex flex-wrap gap-4 border-b border-[#30442e] pb-2" aria-label="WhatsApp management">
            <button type="button" aria-pressed={view === 'setup'} className={view === 'setup' ? 'font-bold text-lime-300' : 'text-[#a0b39b]'} onClick={() => setView('setup')}>WhatsApp setup</button>
            <button type="button" aria-pressed={view === 'templates'} className={view === 'templates' ? 'font-bold text-lime-300' : 'text-[#a0b39b]'} onClick={() => {
                setView('templates')
                if (eligible && !templateReviews && !busy) void loadTemplateReviews()
            }}>Template library</button>
        </nav>}
        {!templatesOnly && view === 'setup' ? <>
            <header><h3 className="text-2xl font-bold text-white sm:text-3xl">Connect WhatsApp Business</h3>
                <p className="mt-1 text-sm text-[#a0b39b]">Set up your club’s own WhatsApp account.</p></header>
            <div className="grid min-w-0 gap-4 min-[1000px]:grid-cols-[minmax(0,2fr)_minmax(12rem,1fr)]">
              <section className="min-w-0 rounded-xl border border-[#30442e] bg-[#142017] p-3 sm:p-4">
                <div className="flex items-center justify-between gap-2"><h4 className="font-bold">Setup progress</h4><span className="text-sm text-lime-300">{completeCount} of 6 complete</span></div>
                <div role="progressbar" aria-label="WhatsApp setup progress" aria-valuemin={0} aria-valuemax={6} aria-valuenow={completeCount} className="my-3 h-2 overflow-hidden rounded-full bg-[#29392a]">
                    <div className="h-full bg-lime-400" style={{ width: `${completeCount / 6 * 100}%` }} />
                </div>
                <ol>{steps.map((step, index) => <li key={step.title}
                    className={`grid grid-cols-[2rem_minmax(0,1fr)] items-center gap-2 border-b border-[#30442e] px-1 py-3 sm:grid-cols-[2rem_minmax(0,1fr)_auto] ${index === nextStep ? 'rounded-lg bg-[#1b2c1b]' : ''}`}>
                    <span aria-hidden className="grid h-8 w-8 place-items-center rounded-full bg-[#263c24] text-lime-200">{step.done ? '✓' : index + 1}</span>
                    <div><strong className="text-sm">{step.title}</strong><p className="text-xs text-[#a0b39b]">{step.detail}</p></div>
                    <span className={`col-start-2 justify-self-start rounded px-2 py-1 text-xs sm:col-start-auto ${step.done ? 'bg-[#1b3c29] text-emerald-300' : index === nextStep ? 'bg-[#403821] text-amber-200' : 'bg-[#253328]'}`}>
                        {step.done ? 'Complete' : index === nextStep ? 'Next step' : 'Pending'}</span>
                </li>)}</ol>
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
                {eligible && <button type="button" className="mt-3 rounded-lg bg-lime-400 px-4 py-2 font-bold text-[#142008] disabled:opacity-50" disabled={busy} onClick={() => void checkReadiness()}>Check customer account</button>}
              </section>
              <aside className="space-y-3">
                <section className="rounded-xl border border-[#30442e] bg-[#142017] p-4">
                  <h4 className="font-bold">Your connection</h4>
                  <dl className="mt-3 space-y-3 text-sm">
                    <div><dt>Business account</dt><dd className="text-lime-200">{status?.connected ? status.sender?.verifiedName || 'Connected' : 'Connect an account'}</dd></div>
                    <div><dt>Messaging access</dt><dd className="text-lime-200">{messagingReady ? 'Verified by account checks' : readiness ? 'Review effective Messages access' : 'Run account check'}</dd></div>
                    <div><dt>Billing</dt><dd className="text-amber-200">{readiness?.funding === 'linked' ? 'Funding linked · confirm club ownership' : 'Confirm payment method in Meta'}</dd></div>
                  </dl>
                </section>
                <details className="rounded-xl border border-[#30442e] bg-[#142017] p-4">
                  <summary className="cursor-pointer text-lime-200">Advanced diagnostics</summary>
                  <div className="mt-2 break-words text-xs text-[#a0b39b]">
                    <p>{status?.sender?.displayPhoneNumber}</p>
                    <p>Effective tasks · {readiness?.tasks.join(', ') || 'Not returned'}</p>
                    <p>Account health · {readiness?.accountHealth ?? 'Unchecked'} · Sender health · {readiness?.senderHealth ?? 'Unchecked'}</p>
                    <p>For Meta code 10, check Messages access on the linked Messaging account.</p>
                  </div>
                </details>
              </aside>
            </div>
        </> : <>
            {!templatesOnly && <header><h3 className="text-2xl font-bold text-white sm:text-3xl">WhatsApp templates</h3>
                <p className="mt-1 text-sm text-[#a0b39b]">Create, install and track templates for your club’s connected account.</p></header>}
            {eligible ? <>
            <dl className="grid grid-cols-3 gap-2">
                {['APPROVED', 'PENDING', 'REJECTED'].map(review => <div key={review} className="min-w-0 rounded-lg border border-[#30462c] bg-[#1b2a1c] p-3">
                    <dt className="text-xs capitalize text-[#a0b39b]">{review.toLowerCase()}</dt>
                    <dd className={`mt-1 text-2xl font-bold ${pill(review).split(' ')[1]}`}>{templateReviews?.filter(item => item.status === review).length ?? '—'}</dd>
                </div>)}
            </dl>
            <section className="rounded-xl border border-[#30442e] bg-[#142017] p-3 sm:p-4">
                <div className="flex flex-wrap justify-between gap-2"><h4 className="font-bold">Template library</h4>
                    <button type="button" className={button} disabled={busy} onClick={() => void loadTemplateReviews()}>Refresh approval status</button></div>
            <details className="mt-3">
                <summary className="inline-block cursor-pointer rounded-lg bg-lime-400 px-3 py-2 text-sm font-bold text-[#142008]">+ Create template</summary>
                <form className="mt-3 grid gap-3" onSubmit={event => {
                    event.preventDefault()
                    setTemplateToSubmit({ name: templateDraft.name.trim(), text: templateDraft.text.trim() })
                }}>
                    <label className="grid gap-1 text-sm">Template name
                        <input className="rounded-lg bg-[#142019] p-2" required maxLength={80} pattern="[a-z][a-z0-9_]*"
                            value={templateDraft.name} onChange={event => setTemplateDraft({ ...templateDraft, name: event.target.value })} />
                    </label>
                    <label className="grid gap-1 text-sm">Service message
                        <textarea className="rounded-lg bg-[#142019] p-2" required rows={4} maxLength={1024}
                            value={templateDraft.text} onChange={event => setTemplateDraft({ ...templateDraft, text: event.target.value })} />
                    </label>
                    <p className="text-xs text-slate-300">Use text without variables. Meta reviews the category and content before the template can be sent.</p>
                    <button className={`${button} justify-self-start`} disabled={busy || !templateDraft.name.trim() || !templateDraft.text.trim()}>Review template</button>
                </form>
            </details>
            <details className="mt-4">
                <summary className="inline-block cursor-pointer rounded-lg border border-[#4a6041] px-3 py-2 text-sm font-semibold text-lime-200">Install starter templates</summary>
                <ul className="mt-3 grid gap-3">
                    {starterTemplates.map(draft => <li className="rounded-lg border border-white/15 p-3" key={draft.name}>
                        <p className="font-bold">{draft.name}</p><p className="my-2 text-sm">{draft.text}</p>
                        <button type="button" className={button} disabled={busy} onClick={() => setTemplateToSubmit(draft)}>Review {draft.name.replaceAll('_', ' ')}</button>
                    </li>)}
                </ul>
            </details>
                {templateToSubmit && <section className="mt-3 rounded-lg bg-[#203b27] p-3 text-sm" aria-label="Review template submission">
                    <h4 className="font-bold">Review template submission</h4>
                    <p>{templateOrganisationName ?? status?.sender?.verifiedName ?? 'Connected business account'} · {status?.sender?.displayPhoneNumber}</p>
                    <p className="mt-2 break-words font-semibold">{templateToSubmit.name} · Utility · English</p>
                    <p className="mt-2 whitespace-pre-wrap break-words">{templateToSubmit.text}</p>
                    <div className="mt-3 flex flex-wrap gap-2">
                        <button type="button" className={button} disabled={busy} onClick={() => void submitTemplate()}>Submit to Meta for review</button>
                        <button type="button" className={button} disabled={busy} onClick={() => setTemplateToSubmit(null)}>Cancel review</button>
                    </div>
                </section>}
                <div className="my-3 flex flex-wrap gap-2">
                  <input className="min-w-0 flex-1 rounded-lg border border-[#40513b] bg-[#0e1910] px-2 py-2" aria-label="Search templates" placeholder="Search templates…" value={query} onChange={e => setQuery(e.target.value)} />
                  <select className="rounded-lg border border-[#40513b] bg-[#0e1910] px-2 py-2" aria-label="Approval status" value={filter} onChange={e => setFilter(e.target.value)}>
                      <option value="">All statuses</option><option value="APPROVED">Approved</option><option value="PENDING">Pending</option><option value="REJECTED">Rejected</option>
                  </select>
                </div>
                {visibleTemplates?.length ? <table style={{ minWidth: 0 }} className="w-full table-fixed text-left text-xs sm:text-sm">
                  <thead className="bg-[#1a291b] text-[#a0b39b]"><tr><th className="w-1/2 p-2">Template</th><th className="p-2">Status</th><th className="p-2">Action</th></tr></thead>
                  <tbody>{visibleTemplates.map(item => <tr key={item.id} className="border-b border-[#30402f]">
                    <td className="break-words p-2 font-semibold capitalize">{item.name.replaceAll('_',' ')}<small className="block text-[#a0b39b]">Utility · {item.language}</small></td>
                    <td className="p-2"><span className={`rounded px-1.5 py-1 text-xs capitalize ${pill(item.status)}`}>{item.status.toLowerCase()}</span></td>
                    <td className="p-2"><button type="button" className="text-lime-300" onClick={() => setPreviewId(item.id)}>Preview</button></td>
                  </tr>)}</tbody>
                </table> : <p className="text-sm text-[#a0b39b]">{busy ? 'Loading templates…' : 'No templates match this view.'}</p>}
                {preview && <div className="mt-3 rounded-lg bg-[#203b27] p-3 text-sm">
                    <div className="flex justify-between gap-2"><strong>Template preview</strong><button type="button" className="text-lime-300" onClick={() => setPreviewId('')}>Close preview</button></div>
                    <p className="mt-2 whitespace-pre-wrap break-words">{preview.body || 'Meta did not return a text body for this template.'}</p>
                    {preview.status === 'REJECTED' && <p className="mt-2 text-amber-200">Review Meta’s decision before editing and resubmitting. Check that the content describes a specific service interaction.</p>}
                </div>}
                {submissionNote && <p className="mt-2 text-sm" role="status">{submissionNote}</p>}
            </section></> : <p className="text-sm text-[#a0b39b]">{!status && !error ? 'Checking the organisation’s WhatsApp connection…' : 'A connected customer-owned WhatsApp Business app account is required to manage Utility templates.'}</p>}
        </>}
        {!templatesOnly && status?.canRefreshToken && status.sender?.onboardingMode === 'platform' && <div className="mt-4 rounded-xl border border-emerald-500/30 p-4">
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
        {!templatesOnly && status?.canManage && status.connected && <div className="mt-3">
            {!disconnectReview ? <button className={button} disabled={busy} onClick={() => setDisconnectReview(true)}>Disconnect</button> : <div className="flex flex-wrap items-center gap-3 text-sm text-slate-300">
                <span>Stop direct sends from this organisation’s number? Message history is retained.</span>
                <button className={button} disabled={busy} onClick={() => void disconnect()}>Confirm disconnect</button>
                <button className={button} disabled={busy} onClick={() => setDisconnectReview(false)}>Keep connected</button>
            </div>}
        </div>}
        {!templatesOnly && mode === 'business_app' && status?.setupAvailable && <p className="mt-3 text-xs text-slate-400">Meta determines whether your existing number can remain active in the Business app while connected. Only complete onboarding if Meta confirms the setup you want.</p>}
        {!templatesOnly && mode === 'platform' && status?.setupAvailable && <p className="mt-3 text-xs text-slate-400">Select your existing Cloud API account and number in Meta. A number managed by another provider may require that provider’s assistance before it can be connected.</p>}
        {error && <p role="alert" className="mt-3 text-sm text-red-200">{error}</p>}
    </section>
}
