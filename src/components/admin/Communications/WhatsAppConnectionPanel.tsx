import { useEffect, useMemo, useRef, useState } from 'react'
import { whatsAppConnectionService, type WhatsAppConnectionStatus, type WhatsAppCustomerReadiness } from '../../../services/whatsAppConnectionService'

import { setupStepStates } from '../../../features/whatsapp/setupStepStates'
import { WhatsAppConnectionReadiness } from '../../../features/whatsapp/WhatsAppConnectionReadiness'
import { WhatsAppTemplateManagement } from '../../../features/whatsapp/WhatsAppTemplateManagement'
import { tournamentWhatsAppPack } from '../../../features/whatsapp/tournamentTemplates'
type WhatsAppConnectionPanelProps = {
    organisationId: string
    competitionId?: string
    onChanged?: () => void
    onViewTemplates?: (id?: string) => void
    initialMode?: 'business_app' | 'platform'
    templateOrganisationName?: string
    templateTarget?: string
    initialView?: 'setup' | 'test'
    notificationRevision?: number
}

export function WhatsAppConnectionPanel({
    organisationId, competitionId, onChanged, onViewTemplates, initialMode = 'business_app', templateOrganisationName, templateTarget, initialView = 'setup', notificationRevision = 0,
}: WhatsAppConnectionPanelProps) {
    const templatesOnly = templateOrganisationName !== undefined
    const [status, setStatus] = useState<WhatsAppConnectionStatus | null>(null)
    const [mode, setMode] = useState<'business_app' | 'platform'>(initialMode)
    const [prepared, setPrepared] = useState<Awaited<ReturnType<typeof whatsAppConnectionService.prepare>> | null>(null)
    const [ownsNumber, setOwnsNumber] = useState(false)
    const [busy, setBusy] = useState(false)
    const [disconnectReview, setDisconnectReview] = useState(false)
    const [renewOpen, setRenewOpen] = useState(false)
    const [renewToken, setRenewToken] = useState('')
    const [error, setError] = useState('')
    const [view, setView] = useState<'setup' | 'templates' | 'test'>(initialView)
    const [readiness, setReadiness] = useState<WhatsAppCustomerReadiness | null>(null)
    const [templateProgress, setTemplateProgress] = useState<{ total: number; drafts: number; pending: number; rejectedId?: string } | null>(null)
    const [reviewTarget, setReviewTarget] = useState<string>()
    const [approvedTemplates, setApprovedTemplates] = useState(0)
    const [testCompleted, setTestCompleted] = useState(false)
    const [billingAcknowledged, setBillingAcknowledged] = useState(false)
    const templates = useMemo(() => whatsAppConnectionService.workspaceTemplates(organisationId, competitionId), [organisationId, competitionId])
    const controlledTest = useMemo(() => whatsAppConnectionService.controlledTest(organisationId, competitionId), [organisationId, competitionId])
    const [revision, setRevision] = useState(0)
    const cancelRef = useRef<(() => void) | null>(null)
    const cancelConnectionRef = useRef<(() => void) | null>(null)
    const [connecting, setConnecting] = useState(false)

    useEffect(() => {
        let active = true
        setBillingAcknowledged(false)
        setOwnsNumber(false)
        setApprovedTemplates(0)
        setTemplateProgress(null)
        setPrepared(null)
        setStatus(null)
        setConnecting(false)
        setBusy(false)
        setConnecting(false)
        setError('')
        void whatsAppConnectionService.status(organisationId, competitionId).then(async (result) => {
            if (!active) return
            setStatus(result)
            if (templatesOnly) return
            if (result.connected && result.canManage && result.sender?.onboardingMode === 'business_app') {
                void whatsAppConnectionService.customerReadiness(organisationId, competitionId)
                    .then(value => { if (active) setReadiness(value) })
                    .catch(() => { if (active) setError('Meta account check unavailable. Saved progress is retained.') })
                void controlledTest.getStatus().then(test => {
                    if (active && test.configured) setTestCompleted(Boolean(test.activated || (test.reply && ['delivered', 'read'].includes(test.delivery ?? ''))))
                }).catch(() => {})
            }
            if (result.setupAvailable && result.canManage) {
                const connection = await whatsAppConnectionService.prepare(organisationId, mode, competitionId)
                if (active) setPrepared(connection)
            }
        }).catch((caught) => { if (active) setError(caught instanceof Error ? caught.message : 'Unable to load WhatsApp settings.') })
        return () => { active = false; cancelRef.current?.(); cancelRef.current = null; cancelConnectionRef.current = null }
    }, [organisationId, competitionId, mode, revision, templatesOnly, templates, controlledTest])

    useEffect(() => {
        if (templatesOnly || !status?.connected || !status.canManage || status.sender?.onboardingMode !== 'business_app') return
        let active = true
        void templates.list().then(items => {
            if (!active) return
            setTemplateProgress({ total: items.length, drafts: items.filter(item => item.localState === 'draft').length,
                pending: items.filter(item => item.providerState === 'PENDING').length,
                rejectedId: items.find(item => item.providerState === 'REJECTED' && !item.needsSync)?.id })
            setApprovedTemplates(items.filter(item => item.providerState === 'APPROVED' &&
                item.providerCategory === 'UTILITY' && !item.needsSync).length)
        }).catch(() => {})
        return () => { active = false }
    }, [status, templates, templatesOnly, notificationRevision, view])


    function connect() {
        if (busy || cancelRef.current || !prepared || !ownsNumber) return
        setBusy(true)
        setConnecting(true)
        setError('')
        let active = true
        let attempt: ReturnType<typeof whatsAppConnectionService.connect>
        try {
            attempt = whatsAppConnectionService.connect(organisationId, prepared, competitionId)
        } catch {
            setPrepared(null)
            setError('Could not start Meta login. Refresh options and try again.')
            setConnecting(false)
            setBusy(false)
            return
        }
        cancelRef.current = () => { active = false; attempt.cancel() }
        cancelConnectionRef.current = attempt.cancel
        void attempt.promise.then(() => {
            if (!active) return
            onChanged?.()
            setRevision((value) => value + 1)
        }).catch((caught) => {
            if (!active) return
            setPrepared(null)
            setError(caught instanceof Error ? caught.message : 'Unable to connect WhatsApp. Refresh options and try again.')
        }).finally(() => {
            if (!active) return
            setBusy(false)
            setConnecting(false)
            cancelRef.current = null
            cancelConnectionRef.current = null
        })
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

    async function confirmBilling() {
        if (busy || !billingAcknowledged || !readiness?.billingConfirmation?.canConfirm) return
        setBusy(true)
        setError('')
        try {
            setReadiness(await whatsAppConnectionService.confirmCustomerBilling(organisationId))
            setBillingAcknowledged(false)
        } catch (caught) {
            setError(caught instanceof Error ? caught.message : 'Unable to record billing confirmation.')
        } finally {
            setBusy(false)
        }
    }

    async function disconnect() {
        setBusy(true)
        setError('')
        try { await whatsAppConnectionService.disconnect(organisationId, competitionId); setDisconnectReview(false); setRevision((value) => value + 1); onChanged?.() }
        catch (caught) { setError(caught instanceof Error ? caught.message : 'Unable to disconnect WhatsApp.') }
        finally { setBusy(false) }
    }
    const button = 'rounded-xl border border-white/20 px-4 py-2 text-sm font-bold text-white disabled:opacity-50'
    const eligible = Boolean(status?.ready && status.canManage && status.sender)
    const credential = readiness?.credential
    const permissionsVerified = readiness?.assignment === 'found' && readiness.tasks.includes('MESSAGING') &&
        credential?.valid === true && credential.appMatches === true &&
        credential.grantedScopes.includes('whatsapp_business_management') &&
        credential.grantedScopes.includes('whatsapp_business_messaging') &&
        credential.granularManagement !== 'not_matched' && credential.granularMessaging !== 'not_matched'
    const messagingReady = permissionsVerified &&
        readiness?.accountHealth === 'AVAILABLE' && readiness.senderHealth === 'AVAILABLE'
    const billing = readiness?.billingConfirmation
    const billingComplete = !billing?.paymentRestriction &&
        (readiness?.funding === 'linked' || Boolean(billing?.confirmedAt))
    const billingDetail = billing?.paymentRestriction ? 'Meta reports a payment restriction. Resolve it in Meta, then check the account again.'
        : readiness?.funding === 'linked' ? 'Funding linked · verified by Meta.'
        : billing?.confirmedAt ? 'Customer-confirmed in Meta · API verification unavailable.'
        : readiness?.funding === 'not_returned' ? 'Meta did not return a payment method. Check the club’s WhatsApp account in Billing & payments.'
        : 'Billing is unverified. Check the club’s WhatsApp account in Billing & payments.'
    const steps = [
        { title: 'Connect your business account', detail: 'Connect an existing eligible WhatsApp Business number.', done: Boolean(status?.connected) },
        { title: 'Verify messaging permissions', detail: 'Verify the customer credential and effective Messages access.', done: permissionsVerified },
        { title: 'Configure billing', detail: billingDetail, done: billingComplete },
        { title: 'WhatsApp template approval', detail: templateProgress
            ? templateProgress.total === 0 ? 'No templates created. Open the library to get started.'
                : `${approvedTemplates} approved · ${templateProgress.pending} submitted and awaiting Meta approval · ${templateProgress.drafts} drafts`
            : 'Open Message Templates to check your review status.', done: approvedTemplates > 0 },
        { title: 'Test your connection', detail: 'Verify delivery and an incoming reply with an authorised test recipient.', done: testCompleted },
        { title: 'Activate WhatsApp', detail: 'Complete the controlled tests before enabling club communications.', done: Boolean(readiness?.onboarding?.activatedAt) },
    ]
    const templateState = templateProgress?.rejectedId ? 'Action required'
        : templateProgress?.pending ? 'In progress' : undefined
    const states = setupStepStates(steps.map(step => step.done), templateState)
    function viewTemplates(id?: string) {
        if (onViewTemplates) onViewTemplates(id)
        else {
            setReviewTarget(id)
            setView('templates')
        }
    }
    const completeCount = steps.filter(step => step.done).length
    return <section className="min-w-0 space-y-4 rounded-xl border border-[#30442e] bg-[#101b11] p-3 font-sans sm:p-5">
        {!templatesOnly && <nav className="flex flex-wrap gap-4 border-b border-[#30442e] pb-2" aria-label="WhatsApp management">
            <button type="button" aria-pressed={view === 'setup'} className={view === 'setup' ? 'font-bold text-lime-300' : 'text-[#a0b39b]'} onClick={() => setView('setup')}>WhatsApp setup</button>
            <button type="button" aria-pressed={view === 'templates'} className={view === 'templates' ? 'font-bold text-lime-300' : 'text-[#a0b39b]'} onClick={() => setView('templates')}>Template library</button>
            <button type="button" aria-pressed={view === 'test'} className={view === 'test' ? 'font-bold text-lime-300' : 'text-[#a0b39b]'} onClick={() => setView('test')}>Readiness and test</button>
        </nav>}
        {!templatesOnly && view === 'setup' ? <>
            <header><h3 className="text-2xl font-bold text-white sm:text-3xl">WhatsApp Setup</h3>
                <p className="mt-1 text-sm text-[#a0b39b]">Check how this organisation connects to WhatsApp.</p></header>
            <div className="grid gap-4 sm:grid-cols-2" aria-label="WhatsApp connection models">
                <section className="space-y-2 rounded-xl border border-[#30442e] bg-[#142017] p-4">
                    <h4 className="text-lg font-bold">Use TournamentHQ WhatsApp</h4>
                    <p className="text-sm text-[#a0b39b]">Requires an authorised TournamentHQ sender assigned to this organisation.</p>
                    <p className="text-sm">Managed sender assignment is unverified.</p>
                </section>
                <section className={'space-y-2 rounded-xl border bg-[#142017] p-4 ' +
                    (status?.sender?.onboardingMode === 'business_app' ? 'border-lime-400' : 'border-[#30442e]')}>
                    <h4 className="text-lg font-bold">Connect your own WhatsApp</h4>
                    <p className="text-sm text-[#a0b39b]">Use an eligible business account and a number you control.</p>
                    <p className="text-sm">{!status ? 'Checking connection…' : !status.connected ? 'Not connected'
                        : status.sender?.onboardingMode === 'business_app' ? 'Business App connection recorded'
                            : 'Cloud API connection recorded. Ownership requires verification.'}</p>
                </section>
            </div>
            <div className="grid min-w-0 gap-4 min-[1000px]:grid-cols-[minmax(0,2fr)_minmax(12rem,1fr)]">
              <section className="min-w-0 rounded-xl border border-[#30442e] bg-[#142017] p-3 sm:p-4">
                <div className="flex items-center justify-between gap-2"><h4 className="font-bold">Setup progress</h4><span className="text-sm text-lime-300">{completeCount} of 6 complete</span></div>
                <div role="progressbar" aria-label="WhatsApp setup progress" aria-valuemin={0} aria-valuemax={6} aria-valuenow={completeCount} className="my-3 h-2 overflow-hidden rounded-full bg-[#29392a]">
                    <div className="h-full bg-lime-400" style={{ width: `${completeCount / 6 * 100}%` }} />
                </div>
                <ol className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,11rem),1fr))] gap-2">{steps.map((step, index) => <li key={step.title}
                    className={`flex min-w-0 flex-col items-start gap-2 rounded-xl border border-[#30442e] bg-[#102017] p-2 sm:p-3 ${states[index] === 'Next step' ? 'rounded-lg bg-[#1b2c1b]' : ''}`}>
                    <span aria-hidden className="grid h-8 w-8 place-items-center rounded-full bg-[#263c24] text-lime-200">{step.done ? '✓' : index + 1}</span>
                    <div><strong className="text-sm">{step.title}</strong><p className="text-xs text-[#a0b39b]">{step.detail}</p></div>
                    <span className={`rounded-full px-2 py-1 text-xs ${step.done ? 'bg-[#1b3c29] text-emerald-300' : states[index] === 'Action required' ? 'bg-red-950 text-red-200' : states[index] === 'Pending' ? 'bg-[#253328]' : 'bg-[#403821] text-amber-200'}`}>
                        {states[index]}</span>
                    {index === 3 && states[index] === 'Action required' && <button type="button" className="text-xs font-bold text-lime-300 underline"
                        onClick={() => viewTemplates(templateProgress?.rejectedId)}>Review rejected template</button>}
                </li>)}</ol>
                {status?.connected && <div className="mt-4 space-y-2 text-sm text-slate-300">
                    <p>In Meta Business Settings, select your club’s portfolio. Open <strong>Billing &amp; payments</strong> for its WhatsApp account and check its payment method. If Meta requests business verification, open <strong>Security Centre</strong> for that portfolio.</p>
                    <a href="https://business.facebook.com/settings/" target="_blank" rel="noreferrer" className="text-lime-300 underline">Open Meta Business Settings</a>
                    {!competitionId && billing?.canConfirm && <div className="space-y-2 rounded-lg border border-[#30442e] p-3">
                        <label className="flex items-center gap-2">
                            <input type="checkbox" checked={billingAcknowledged} disabled={busy} onChange={event => setBillingAcknowledged(event.target.checked)} />
                            I configured a payment method for this club’s WhatsApp account directly in Meta.
                        </label>
                        <button type="button" className={button} disabled={busy || !billingAcknowledged} onClick={() => void confirmBilling()}>
                            Record customer-confirmed billing
                        </button>
                    </div>}
                    {status.canManage && <button type="button" className={button} onClick={() => viewTemplates()}>View template progress</button>}
                    {readiness && !messagingReady && <p>API messaging remains unavailable. Resolve Meta’s reported restrictions, then run the account check again. You can prepare Utility templates in the meantime.</p>}
                </div>}
        {status?.setupAvailable && status.canManage && <div className="mt-4 flex flex-wrap items-center gap-3">
            <label className="text-sm text-slate-300">Account type
                <select value={mode} disabled={busy} onChange={(event) => setMode(event.target.value as typeof mode)} className="mt-2 block w-full max-w-full rounded-lg bg-[#142019] p-2 text-white sm:ml-3 sm:mt-0 sm:inline-block sm:w-auto">
                    <option value="business_app">WhatsApp Business app on a phone</option>
                    <option value="platform">Existing WhatsApp Business Platform / API</option>
                </select>
            </label>
            <label className="flex items-center gap-2 text-sm text-slate-300">
                <input type="checkbox" checked={ownsNumber} disabled={busy} onChange={event => setOwnsNumber(event.target.checked)} />
                I am authorised to connect this business number
            </label>
            <button className={button} disabled={busy || !prepared || !ownsNumber} onClick={connect}>{busy ? 'Connecting…' : status.connected ? 'Reconnect with Meta' : 'Connect with Meta'}</button>
            <button className={button} disabled={busy} onClick={() => setRevision((value) => value + 1)}>Refresh options</button>
            {connecting && <button type="button" className={button} onClick={() => cancelConnectionRef.current?.()}>Cancel connection</button>}
        </div>}
                {eligible && <button type="button" className="mt-3 rounded-lg bg-lime-400 px-4 py-2 font-bold text-[#142008] disabled:opacity-50" disabled={busy} onClick={() => void checkReadiness()}>Check customer account</button>}
              </section>
              <aside className="space-y-3">
                <section className="rounded-xl border border-[#30442e] bg-[#142017] p-4">
                                    <h4 className="font-bold">Your connection</h4>
                  {readiness?.onboarding?.lastSuccessfulCheck && <p className="mt-1 text-xs text-slate-300">
                      Last successful account check {new Date(readiness.onboarding.lastSuccessfulCheck).toLocaleString('en-GB')}
                  </p>}
                  <dl className="mt-3 space-y-3 text-sm">
                    <div><dt>Business account</dt><dd className="text-lime-200">{status?.connected ? status.sender?.verifiedName || 'Connected' : 'Connect an account'}</dd></div>
                    <div><dt>Messaging access</dt><dd className="text-lime-200">{permissionsVerified ? 'Verified' : readiness ? 'Unverified · review account diagnostics' : 'Run account check'}</dd></div>
                    <div><dt>Billing</dt><dd className="text-amber-200">{billingDetail}</dd></div>
                    <div><dt>API messaging health</dt><dd>{!readiness ? 'Unchecked' : messagingReady ? 'Available' : 'Restricted or unverified'}</dd></div>
                  </dl>
                </section>
                <details className="rounded-xl border border-[#30442e] bg-[#142017] p-4">
                  <summary className="cursor-pointer text-lime-200">Advanced diagnostics</summary>
                  <div className="mt-2 break-words text-xs text-[#a0b39b]">
                    <p>{status?.sender?.displayPhoneNumber}</p>
                    <p>Effective tasks · {readiness?.tasks.join(', ') || 'Not returned'}</p>
                    <p>Account health · {readiness?.accountHealth ?? 'Unchecked'} · Sender health · {readiness?.senderHealth ?? 'Unchecked'}</p>
                    {readiness && <details className="mt-2 space-y-2 text-xs">
                        <summary className="cursor-pointer text-lime-200">Meta diagnostic details</summary>
                        <p>Business App: {readiness.coexistence?.isOnBusinessApp == null ? 'Unverified' : readiness.coexistence.isOnBusinessApp ? 'Confirmed' : 'No'} · Platform: {readiness.coexistence?.platformType ?? 'Unverified'}</p>
                        {readiness.credential && <>
                            <p>Customer credential: {readiness.credential.valid == null ? 'Unverified' : readiness.credential.valid ? 'Valid' : 'Invalid'} · Meta app match: {readiness.credential.appMatches == null ? 'Unverified' : readiness.credential.appMatches ? 'Yes' : 'No'}</p>
                            <p>Scopes: {readiness.credential.grantedScopes.join(', ') || 'Unverified'} · WABA grant: {readiness.credential.granularManagement} / {readiness.credential.granularMessaging}</p>
                            <p>Credential expiry: {readiness.credential.expiresAtUnix == null ? 'Unverified' : readiness.credential.expiresAtUnix === 0 ? 'No expiry reported by Meta' : new Date(readiness.credential.expiresAtUnix * 1000).toLocaleString()}</p>
                        </>}
                        <p>Webhook subscription: {readiness.webhookSubscription ?? 'unverified'}</p>
                        {[...(readiness.accountHealthErrors ?? []).map(item => ({ ...item, scope: 'Account' })),
                            ...(readiness.senderHealthErrors ?? []).map(item => ({ ...item, scope: 'Sender' }))].map(({ scope, entity, code, description, possibleSolution }, index) =>
                                                        <div key={index} className="space-y-1">
                                <p>{scope} messaging health · {entity} · Meta restriction {code}</p>
                                {description && <p>{description}</p>}
                                {possibleSolution && <p>Meta suggests {possibleSolution}</p>}
                            </div>)}
                        <p>SIP calling · Account {readiness.accountSipCalling ?? 'Unverified'} · Sender {readiness.senderSipCalling ?? 'Unverified'}</p>
                        {readiness.diagnostics?.map(({ operation, method, fields, message, failure }, index) =>
                            <p key={index}>{method} {operation.replaceAll('_', ' ')} ({fields}) · {message}
                                {failure.http_status && ` · HTTP ${failure.http_status}`}
                                {failure.subcode && ` · Subcode ${failure.subcode}`}
                                {failure.trace_id && ` · Trace ${failure.trace_id}`}</p>)}
                    </details>}
                                        {readiness?.diagnostics?.some(item => item.operation === 'account_funding' && item.failure.code === 10) &&
                        <p>Meta denied the funding lookup. Check billing directly in Meta Business Settings.</p>}
                  </div>
                </details>
              </aside>
            </div>
        </> : !templatesOnly && view === 'test' ?
            <WhatsAppConnectionReadiness accountLabel={status?.sender?.verifiedName || 'Connected WhatsApp account'}
                connected={Boolean(status?.connected)} ready={eligible} messagingReady={Boolean(messagingReady)} service={templates} {...controlledTest} /> :
            eligible ? <WhatsAppTemplateManagement service={templates} catalog={tournamentWhatsAppPack}
                accountLabel={templateOrganisationName ?? (status?.sender?.verifiedName || 'Connected WhatsApp account')}
                initialScreen={templatesOnly ? 'reviews' : 'library'} templateTarget={templateTarget ?? reviewTarget} onApprovedChange={setApprovedTemplates} /> :
            <p className="text-sm text-[#a0b39b]">{!status && !error ? 'Checking the organisation’s WhatsApp connection…' :
                'Connect the customer’s WhatsApp account from the workspace to manage templates.'}</p>}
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

export function ClubWhatsAppSetup({ organisationId, organisationName, notificationRevision, templateTarget }: {
    organisationId: string; organisationName: string; notificationRevision: number; templateTarget?: string
}) {
    const [view, setView] = useState<'setup' | 'templates'>(templateTarget ? 'templates' : 'setup')
    const [selected, setSelected] = useState<string>()
    const button = 'rounded-xl border border-white/20 px-4 py-2 text-sm font-bold text-white aria-pressed:bg-lime-900/50'
    useEffect(() => {
        if (templateTarget) {
            setSelected(templateTarget)
            setView('templates')
        }
    }, [templateTarget])
    return <div className="space-y-4">
        <h2 className="text-xl font-bold text-white">WhatsApp Setup</h2>
        <nav aria-label="WhatsApp setup sections" className="flex flex-wrap gap-2">
            <button type="button" className={button} aria-pressed={view === 'setup'} onClick={() => setView('setup')}>Account and readiness</button>
            <button type="button" className={button} aria-pressed={view === 'templates'} onClick={() => setView('templates')}>WhatsApp Templates</button>
        </nav>
        {view === 'templates' ? <WhatsAppConnectionPanel organisationId={organisationId}
            templateOrganisationName={organisationName} templateTarget={selected ?? templateTarget} /> :
            <WhatsAppConnectionPanel organisationId={organisationId} notificationRevision={notificationRevision}
                onViewTemplates={id => { setSelected(id); setView('templates') }} />}
    </div>
}
