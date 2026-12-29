import { useEffect, useRef, useState } from 'react'
import {
    emptyTemplateDraft, sampleMessage, templateCategories, templateCanSend, templateLocales, templateState,
    templateSlug, templateVariables, validateTemplate, type TemplateBlueprint, type TemplateDraft, type TemplateManagementService,
    type ProviderTemplateSummary, type TemplateRecord, type TemplateReviewEvent,
} from '../../../supabase/functions/_shared/whatsapp/templates'
import { StatusBadge } from '../../components/ui/StatusBadge'
import { whatsAppWorkflowTemplates } from '../../../supabase/functions/_shared/whatsapp/masterCatalogue'
import './templateManagement.css'

type Screen = 'library' | 'editor' | 'reviews'
type Props = {
    service: TemplateManagementService
    catalog: readonly TemplateBlueprint[]
    accountLabel: string
    initialScreen?: Screen
    templateTarget?: string
    onApprovedChange?: (approved: number) => void
}
const label = (value: string) => value.toLowerCase().replace(/_/g, ' ')
const templateTitle = (value: string) => label(value).replace(/^./, first => first.toUpperCase())
const within = (value: string, search: string) => value.toLowerCase().includes(search.toLowerCase().trim())

export function WhatsAppTemplateManagement({ service, catalog, accountLabel, initialScreen = 'library', templateTarget, onApprovedChange }: Props) {
    const [screen, setScreen] = useState<Screen>(initialScreen)
    const [records, setRecords] = useState<TemplateRecord[]>([])
    const [draft, setDraft] = useState<TemplateDraft>(emptyTemplateDraft)
    const [current, setCurrent] = useState<TemplateRecord | null>(null)
    const [confirm, setConfirm] = useState<TemplateRecord | null>(null)
    const [selected, setSelected] = useState<TemplateRecord | null>(null)
    const [events, setEvents] = useState<TemplateReviewEvent[]>([])
    const [existing, setExisting] = useState<ProviderTemplateSummary[] | null>(null)
    const [starterKeys, setStarterKeys] = useState<string[]>([])
    const [librarySearch, setLibrarySearch] = useState('')
    const [category, setCategory] = useState('')
    const [workflow, setWorkflow] = useState<keyof typeof whatsAppWorkflowTemplates | ''>('')
    const [reviewSearch, setReviewSearch] = useState('')
    const [reviewFilter, setReviewFilter] = useState('')
    const [busy, setBusy] = useState(false)
    const [loading, setLoading] = useState(true)
    const [notice, setNotice] = useState('')
    const [errors, setErrors] = useState<string[]>([])
    const operation = useRef(false)
    const focusTarget = useRef<HTMLHeadingElement>(null)
    const confirmTarget = useRef<HTMLHeadingElement>(null)
    const report = (error: unknown) => [error instanceof Error ? error.message : 'The template request failed.']
    const updateRecords = (record: TemplateRecord) =>
        setRecords(items => [record, ...items.filter(item => item.id !== record.id)])

    useEffect(() => {
        let active = true
        void service.list().then(items => { if (active) setRecords(items) })
            .catch(error => { if (active) setErrors(report(error)) })
            .finally(() => { if (active) setLoading(false) })
        return () => { active = false }
    }, [service])

    useEffect(() => {
        let active = true
        let refreshing = false
        const timer = window.setInterval(async () => {
            if (refreshing || operation.current || document.visibilityState !== 'visible') return
            refreshing = true
            try {
                const latest = await service.list()
                const candidate = latest.find(item => (item.localState === 'submitted' || item.localState === 'unconfirmed') &&
                    (item.needsSync || (item.providerState === 'PENDING' &&
                        (!item.syncedAt || Date.now() - Date.parse(item.syncedAt) > 120000))))
                const synced = candidate ? await service.sync(candidate.id) : latest
                if (active && !operation.current) setRecords(synced)
            } catch {
                // Retain the last visible record and let the operator explicitly sync to see errors.
            } finally { refreshing = false }
        }, 60000)
        return () => { active = false; window.clearInterval(timer) }
    }, [service])

    const approved = records.filter(item => templateCanSend(item)).length
    useEffect(() => { onApprovedChange?.(approved) }, [approved, onApprovedChange])
    useEffect(() => { focusTarget.current?.focus() }, [screen])
    useEffect(() => { if (confirm) confirmTarget.current?.focus() }, [confirm])

    async function run(work: () => Promise<void>) {
        if (operation.current) return
        operation.current = true
        setBusy(true)
        setNotice('')
        setErrors([])
        try { await work() }
        catch (error) { setErrors(report(error)) }
        finally { operation.current = false; setBusy(false) }
    }
    const starterDraft = (item: TemplateBlueprint): TemplateDraft => ({
        ...structuredClone(item.draft), blueprint: { key: item.key, revision: item.revision },
    })
    function edit(item?: TemplateRecord, blueprint?: TemplateBlueprint) {
        setDraft(item ? structuredClone(item.draft) : blueprint ? starterDraft(blueprint) : emptyTemplateDraft())
        setCurrent(item ?? null)
        setConfirm(null)
        setErrors([])
        setNotice('')
        setScreen('editor')
    }
    function change<K extends keyof TemplateDraft>(key: K, value: TemplateDraft[K]) {
        setDraft(previous => ({ ...previous, [key]: value }))
        setConfirm(null)
    }
    function updateBody(body: string) {
        setDraft(previous => ({ ...previous, body, examples: templateVariables(body).slice(0, 20).map((_, i) =>
            previous.examples[i] ?? { label: '', sample: '' }) }))
        setConfirm(null)
    }
    async function save(review: boolean) {
        const result = validateTemplate(draft)
        if (!result.draft) { setErrors(result.errors); return }
        const safeDraft = result.draft
        await run(async () => {
            const saved = await service.save(safeDraft, current ?? undefined)
            setCurrent(saved)
            updateRecords(saved)
            if (review) setConfirm(saved)
            else setNotice('Draft saved.')
        })
    }
    async function submit() {
        if (!confirm) return
        const reviewed = confirm
        await run(async () => {
            // Make a new confirmation explicit even when the network result is uncertain.
            setConfirm(null)
            try {
                updateRecords(await service.submit(reviewed))
            } catch (error) {
                setScreen('reviews')
                try { setRecords(await service.list()) } catch { /* keep the original failure */ }
                throw error
            }
            setNotice('Meta received the submission. Synchronise to check its review status.')
            setScreen('reviews')
        })
    }
    const linked = Boolean(current?.providerId)
    const workflowKeys: readonly string[] = workflow ? whatsAppWorkflowTemplates[workflow] : []
    const library = catalog.filter(item =>
        (!workflow || workflowKeys.includes(item.key)) &&
        (!category || item.draft.category === category) && within(item.title + ' ' + item.draft.purpose, librarySearch))
    const externallyExisting = (item: TemplateBlueprint) =>
        existing?.find(template => template.name === item.draft.name && template.language === item.draft.locale)
    const localStarter = (item: TemplateBlueprint) =>
        records.find(record => record.draft.name === item.draft.name && record.draft.locale === item.draft.locale)
    const availableSelected = library.filter(item => starterKeys.includes(item.key) && !localStarter(item) && !externallyExisting(item))
    const reviewRows = records.filter(item =>
        (!reviewFilter || templateState(item) === reviewFilter) && within(item.draft.name + ' ' + templateTitle(item.draft.name) + ' ' + item.draft.purpose, reviewSearch))

    const target = records.find(item => item.id === templateTarget)
    useEffect(() => {
        if (!target) return
        setScreen('reviews')
        setReviewFilter('')
        setReviewSearch(templateTitle(target.draft.name))
    }, [target?.id, templateTarget])

    return <section className="wa-template" aria-label="WhatsApp template management">
        <nav aria-label="Template management views">
            {([['library', 'Starter library'], ['editor', 'Template builder'], ['reviews', 'Approval dashboard']] as const).map(([key, value]) =>
                <button type="button" key={key} aria-pressed={screen === key} disabled={busy}
                    onClick={() => { setScreen(key); setConfirm(null) }}>{value}</button>)}
        </nav>
        {errors.length > 0 && <div role="alert"><ul>{errors.map(error => <li key={error}>{error}</li>)}</ul></div>}
        {notice && <p role="status">{notice}</p>}
        {screen === 'library' && <>
            <h3 ref={focusTarget} tabIndex={-1}>WhatsApp Template Library</h3>
            <p>Each template is reviewed by Meta for {accountLabel}.</p>
            <div className="wa-template-controls">
                <label>Search starters<input value={librarySearch} onChange={event => setLibrarySearch(event.target.value)} /></label>
                <label>Workflow<select aria-label="Workflow" value={workflow} onChange={event => {
                    setWorkflow(event.target.value as typeof workflow)
                }}>
                    <option value="">All workflows</option>
                    {Object.keys(whatsAppWorkflowTemplates).map(key => <option key={key}>{key}</option>)}
                </select></label>
                <label>Category<select value={category} onChange={event => setCategory(event.target.value)}>
                    <option value="">All categories</option>{templateCategories.map(item => <option key={item}>{item}</option>)}
                </select></label>
                <button type="button" onClick={() => edit()}>Create from scratch</button>
                {service.inventory && <button type="button" disabled={busy} onClick={() => void run(async () => {
                    setExisting(null)
                    setExisting(await service.inventory?.() ?? [])
                    setNotice('Existing templates checked against this WhatsApp account.')
                })}>Check existing Meta templates</button>}
                <button type="button" disabled={busy || !availableSelected.length} onClick={() => void run(async () => {
                    for (const item of availableSelected) {
                        updateRecords(await service.save(starterDraft(item)))
                        setStarterKeys(keys => keys.filter(key => key !== item.key))
                    }
                    setScreen('reviews')
                    setReviewSearch('')
                    setReviewFilter('DRAFT')
                })}>Save selected as drafts</button>
            </div>
            <div className="wa-catalog">{library.map(item => {
                const local = localStarter(item)
                const providerCopy = externallyExisting(item)
                return <article key={item.key}>
                    <small>{item.draft.category} · {item.draft.locale} · v{item.revision}</small>
                    <h4>{item.title}</h4><p>{item.draft.purpose}</p><p>{item.eligibility}</p>
                    <p className="wa-sample">{sampleMessage(item.draft)}</p>
                    {local && <div><StatusBadge status={templateState(local)} theme="dark" /></div>}
                    {local ? <button type="button" onClick={() => { setReviewSearch(local.draft.name); setReviewFilter(''); setScreen('reviews') }}>
                        View {item.title}
                    </button> : providerCopy ? <>
                        <div><StatusBadge status={providerCopy.status} theme="dark" /></div>
                        <p>{providerCopy.compatibility === 'exact' ? 'Exact match in this account'
                            : providerCopy.compatibility === 'different' ? 'Review conflict in this account' : 'Compatibility unverified'}</p>
                        {providerCopy.compatibility === 'exact' && ['APPROVED','PENDING'].includes(providerCopy.status) &&
                            <button type="button" onClick={() => edit(undefined, item)}>Review existing {item.title}</button>}
                    </> : <>
                        {existing && <p>No matching copy in this account.</p>}
                        <button type="button" onClick={() => edit(undefined, item)}>Use {item.title}</button>
                        <label><span><input type="checkbox" checked={starterKeys.includes(item.key)} onChange={event =>
                            setStarterKeys(keys => event.target.checked ? [...keys, item.key] : keys.filter(key => key !== item.key))} />
                            {' '}Select {item.title}</span></label>
                    </>}
                </article>
            })}</div>
            {!library.length && <p>No starter templates match.</p>}
        </>}
        {screen === 'editor' && <>
            <h3 ref={focusTarget} tabIndex={-1}>WhatsApp Template Builder</h3>
            <div className="wa-editor">
                <fieldset disabled={busy || confirm !== null}>
                    <label>Template name<input value={draft.name} maxLength={80} disabled={linked}
                        onChange={event => change('name', event.target.value)} /></label>
                    <label>Intended use<input value={draft.purpose} maxLength={180} onChange={event => change('purpose', event.target.value)} /></label>
                    {!linked && !draft.name && draft.purpose && <button type="button" onClick={() => change('name', templateSlug(draft.purpose))}>Generate name from intended use</button>}
                    <div className="wa-template-controls">
                        <label>Category<select value={draft.category} disabled={linked} onChange={event => change('category', event.target.value as TemplateDraft['category'])}>
                            {templateCategories.map(item => <option key={item}>{item}</option>)}
                        </select></label>
                        <label>Language<select value={draft.locale} disabled={linked} onChange={event => change('locale', event.target.value as TemplateDraft['locale'])}>
                            {templateLocales.map(item => <option key={item}>{item}</option>)}
                        </select></label>
                    </div>
                    <label>Text header (optional)<input value={draft.header} maxLength={60} onChange={event => change('header', event.target.value)} /></label>
                    <label>Message body<textarea value={draft.body} rows={5} maxLength={1024} onChange={event => updateBody(event.target.value)} /></label>
                    <small>{draft.body.length} / 1024. Use positional variables such as {'{{1}}'}.</small>
                    {draft.examples.length > 0 && <div><h4>Fictional sample values</h4>
                        {draft.examples.map((example, index) => <div className="wa-template-controls" key={index}>
                            <label>Variable {index + 1} label<input value={example.label} maxLength={80} onChange={event =>
                                change('examples', draft.examples.map((item, i) => i === index ? { ...item, label: event.target.value } : item))} /></label>
                            <label>Variable {index + 1} sample<input value={example.sample} maxLength={120} onChange={event =>
                                change('examples', draft.examples.map((item, i) => i === index ? { ...item, sample: event.target.value } : item))} /></label>
                        </div>)}
                    </div>}
                    <label>Footer (optional)<input value={draft.footer} maxLength={60} onChange={event => change('footer', event.target.value)} /></label>
                    {draft.quickReplies.map((reply, index) => <div className="wa-template-controls" key={index}>
                        <label>Quick reply {index + 1}<input value={reply} maxLength={25} onChange={event =>
                            change('quickReplies', draft.quickReplies.map((item, n) => n === index ? event.target.value : item))} /></label>
                        <button type="button" onClick={() => change('quickReplies', draft.quickReplies.filter((_, n) => n !== index))}>Remove reply {index + 1}</button>
                    </div>)}
                    {draft.quickReplies.length < 3 && <button type="button" onClick={() => change('quickReplies', [...draft.quickReplies, ''])}>Add quick reply</button>}
                    <div className="wa-template-controls">
                        <button type="button" onClick={() => void save(false)}>Save draft</button>
                        <button type="button" onClick={() => void save(true)}>Review submission</button>
                    </div>
                </fieldset>
                <aside className="wa-preview" aria-label="Live message preview">
                    <h4>Live message preview</h4>
                    <small>{accountLabel}</small>
                    <div className="wa-sample">
                        {draft.header && <strong>{draft.header}</strong>}
                        <p>{sampleMessage(draft) || 'Enter a message to preview it.'}</p>
                        {draft.footer && <small>{draft.footer}</small>}
                        {draft.quickReplies.filter(Boolean).map((reply, i) => <div className="wa-preview-reply" key={i}>{reply}</div>)}
                    </div>
                </aside>
            </div>
            {confirm && <section className="wa-review" aria-label="Review template submission">
                <h4 ref={confirmTarget} tabIndex={-1}>Confirm submission for {accountLabel}</h4>
                <p>{confirm.draft.name} · {confirm.draft.category} · {confirm.draft.locale} · Revision {confirm.revision}</p>
                <p className="wa-sample">{sampleMessage(confirm.draft)}</p>
                <p>This sends the template and fictional examples to Meta for review.</p>
                <button type="button" disabled={busy} onClick={() => void submit()}>Submit to Meta</button>
                <button type="button" disabled={busy} onClick={() => setConfirm(null)}>Back to editing</button>
            </section>}
        </>}
        {screen === 'reviews' && <>
            <h3 ref={focusTarget} tabIndex={-1}>WhatsApp Template Approvals</h3>
            <p>{approved} current Utility {approved === 1 ? 'template' : 'templates'} eligible for review in the message composer.</p>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {(['APPROVED', 'PENDING', 'REJECTED', 'DRAFT'] as const).map(state => <StatusBadge key={state} status={state} theme="dark"
                    count={loading ? '—' : records.filter(item => templateState(item) === state).length} />)}
            </div>
            <div className="wa-template-controls">
                <label>Search submissions<input value={reviewSearch} onChange={event => setReviewSearch(event.target.value)} /></label>
                <label>Review status<select value={reviewFilter} onChange={event => setReviewFilter(event.target.value)}>
                    <option value="">All statuses</option>{['DRAFT','SUBMITTING','UNCONFIRMED','PENDING','APPROVED','REJECTED','PAUSED','DISABLED','ARCHIVED','UNKNOWN']
                        .map(item => <option value={item} key={item}>{label(item)}</option>)}
                </select></label>
                <button type="button" disabled={busy || loading} onClick={() => void run(async () => {
                    setRecords(await service.sync())
                    setNotice('Review status synchronised.')
                })}>Synchronise with Meta</button>
            </div>
            {loading ? <p role="status">Loading templates…</p> : !reviewRows.length ? <p>No matching templates.</p> :
                <div className="wa-review-table"><table>
                    <thead><tr><th scope="col">Template</th><th scope="col">Workspace status</th><th scope="col">Meta status</th><th scope="col">Last sync</th><th scope="col">Actions</th></tr></thead>
                    <tbody>{reviewRows.map(item => <tr key={item.id}>
                        <td>{templateTitle(item.draft.name)}<small>{item.draft.category} · {item.draft.locale} · Revision {item.revision}</small></td>
                        <td><StatusBadge status={item.localState} theme="dark" /></td>
                        <td><StatusBadge status={item.providerState ?? "Awaiting Meta"} theme="dark" />
                            {item.providerCategory && item.providerCategory !== item.draft.category && <small>Meta category: {item.providerCategory}</small>}
                            {(item.needsSync || (item.syncedAt && Date.now() - Date.parse(item.syncedAt) > 86400000)) &&
                                <small>Needs synchronisation</small>}
                        </td>
                        <td>{item.syncedAt ? new Date(item.syncedAt).toLocaleString('en-GB') : 'Awaiting review'}</td>
                        <td>
                            {(item.localState === 'draft' || (templateState(item) === 'REJECTED' && !item.needsSync)) &&
                                <button type="button" disabled={busy} onClick={() => edit(item)}>{item.localState === 'draft' ? 'Edit draft' : 'Revise rejected template'}</button>}
                            <button type="button" disabled={busy} onClick={() => void run(async () => {
                                setSelected(item)
                                setEvents([])
                                setEvents(await service.history(item.id))
                            })}>Review history for {item.draft.name}</button>
                            {item.localState !== 'draft' && <button type="button" disabled={busy} onClick={() => void run(async () => {
                                setRecords(await service.sync(item.id))
                                setNotice('Review status synchronised.')
                            })}>Synchronise {item.draft.name}</button>}
                        </td>
                    </tr>)}</tbody>
                </table></div>}
            {existing && <section className="wa-review" aria-label="Existing provider templates">
                <h4>Templates already in this Meta account</h4>
                {existing.length ? <ul>{existing.filter(item => within(item.name, reviewSearch) && (!reviewFilter || reviewFilter === item.status)).map(item =>
                    <li key={item.id}>{item.name} · {item.language} · {item.category ?? 'Category unknown'} · <StatusBadge status={item.status} theme="dark" /></li>)}</ul> :
                    <p>No existing provider templates were returned.</p>}
            </section>}
            {selected && <section className="wa-review" aria-label="Template review history">
                <h4>Review history for {selected.draft.name}</h4>
                {selected.reason && <p>{selected.reason === 'META_REVIEW_REJECTED'
                    ? 'Meta rejected this template. Check its category, policy and sample content before editing.'
                    : label(selected.reason)}</p>}
                {selected.quality && <p>Meta quality: {label(selected.quality)}</p>}
                {events.length ? <ol>{events.map((event, index) => <li key={index}>
                    {new Date(event.at).toLocaleString('en-GB')} · {label(event.source)} · <StatusBadge status={event.state} theme="dark" />
                    {event.reason && <> · {label(event.reason)}</>}
                </li>)}</ol> : <p>No review events recorded.</p>}
                <button type="button" onClick={() => setSelected(null)}>Close history</button>
            </section>}
        </>}
    </section>
}
