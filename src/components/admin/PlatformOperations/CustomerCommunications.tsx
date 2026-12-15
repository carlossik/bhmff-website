import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Ellipsis, FileText, Mail, MessageCircle, Plus, Search, UserRoundPlus, X } from 'lucide-react'
import './CustomerCommunications.css'
import { supabase } from '../../../lib/supabaseClient'

const channelNames = { email: 'Email', whatsapp: 'WhatsApp', sms: 'SMS' }
type Channel = keyof typeof channelNames
type Contact = { id: string; organisation_id: string | null; name: string; email: string | null; phone: string | null; email_allowed: boolean; sms_allowed: boolean; whatsapp_allowed: boolean }
type Template = { id: string; name: string; subject: string; body: string; channel: Channel; provider_template: string | null }
type Message = {
    id: string; contact_id: string; sender_id: string; recipient: string; cc: string[]; bcc?: string[]; subject: string; body: string; channel: Channel
    status: string; created_at: string; submitted_at: string | null; sent_at: string | null; scheduled_at: string | null; document_names: string[]
    provider_failure?: { kind?: string; http_status?: number; code?: number; subcode?: number; trace_id?: string } | null
}

function whatsappFailureAdvice(failure: NonNullable<Message['provider_failure']>) {
    if (failure.kind === 'timeout') return 'Meta did not respond before the request timed out. Verify delivery before retrying.'
    if (failure.kind === 'transport_error') return 'The connection to Meta failed. Verify delivery before retrying.'
    if (failure.kind === 'invalid_response') return 'Meta returned an unreadable response or no message receipt. Verify delivery before retrying.'
    if (failure.code === 131042) return 'Check the WhatsApp account payment method and billing status in Meta.'
    if (failure.code === 132001 || failure.code === 132000 || failure.code === 132012) return 'Check the approved template language, header and body parameters.'
    if (failure.code === 131052 || failure.code === 131053) return 'Check that Meta can retrieve the attachment and that its format is supported.'
    if (failure.code === 133010) return 'Check that the platform sender is registered in Meta.'
    if (failure.code === 190 || failure.code === 131005 || failure.http_status === 401 || failure.http_status === 403) return 'Check the dedicated platform token and its sender permissions.'
    if (failure.http_status === 429) return 'Check the sender limits in Meta before initiating another send.'
    return 'Use the provider codes and trace ID to investigate before initiating another send.'
}
type History = {
    records: Message[]
    replies: { provider_id: string; channel: Channel; body: string; created_at: string }[]
    preferences: { id: number; actor_id: string | null; channel: Channel; allowed: boolean; evidence: string; created_at: string }[]
}
type Directory = {
    contacts: Contact[]; templates: Template[]
    acquisition: { organisation_id: string; name: string; has_acquisition: boolean }[]
    library: { id: string; filename: string }[]
    leads: { id: string; name: string; organisation: string; email: string; phone: string | null }[]
    channels: Record<Channel, boolean>
    approved: Record<string, { document: boolean; preview?: string }>
    scheduler: boolean
}
const emptyDirectory: Directory = {
    contacts: [], templates: [], acquisition: [], library: [], leads: [], channels: { email: false, sms: false, whatsapp: false }, approved: {}, scheduler: false,
}
const emptyHistory: History = { records: [], replies: [], preferences: [] }
const tabs = ['Overview', 'Contacts', 'Messages', 'Templates', 'Documents'] as const
type Tab = typeof tabs[number]
type Summary = { contacts: number; sent: number; documents: number }

function Modal({ title, description, children, onClose, busy }: {
    title: string
    description: string
    children: ReactNode
    onClose: () => void
    busy: boolean
}) {
    const titleId = useId()
    const descriptionId = useId()
    const ref = useRef<HTMLDialogElement>(null)
    useEffect(() => {
        ref.current?.showModal()
        return () => ref.current?.close()
    }, [])
    return <dialog ref={ref} className="cc cc-modal font-sans" aria-labelledby={titleId} aria-describedby={descriptionId} onCancel={event => {
        event.preventDefault()
        if (!busy) onClose()
    }}>
        <header className="cc-modal-header">
            <div className="min-w-0">
                <img src="/assets/tournamenthq-logo.png" alt="TournamentHQ" className="h-9 w-auto object-contain" />
                <p className="cc-modal-section">Platform Communications</p>
                <h2 id={titleId}>{title}</h2>
                <p id={descriptionId} className="cc-modal-description">{description}</p>
            </div>
            <button
                type="button"
                className="inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-lime-700/60 bg-black/20 text-slate-200 transition hover:border-lime-400 hover:bg-lime-400/10 hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
                aria-label="Close"
                disabled={busy}
                onClick={onClose}
            ><X className="h-5 w-5" /></button>
        </header>
        {children}
    </dialog>
}

const addressFor = (contact: Contact, method: Channel) => method === 'email' ? contact.email : contact.phone
const allowedFor = (contact: Contact, method: Channel) => contact[`${method}_allowed`]
const readableDate = (date: string) => new Date(date).toLocaleString()
const statusLabel = (status: string) => status.charAt(0).toUpperCase() + status.slice(1)
const addresses = (value: FormDataEntryValue | null) => String(value ?? '').split(/[,;\n]/).map(item => item.trim()).filter(Boolean)

async function call<T>(action: string, fields: Record<string, unknown> = {}): Promise<T> {
    const result = await supabase.functions.invoke<T>('platform-customer-communications', { body: { action, ...fields } })
    if (result.error) {
        const context: unknown = 'context' in result.error ? result.error.context : null
        const response = context instanceof Response ? await context.json().catch(() => null) : null
        throw new Error(response?.error ?? 'Customer communications request failed.')
    }
    if (!result.data) throw new Error('Customer communications returned no result.')
    return result.data
}

function encode(file: File): Promise<{ filename: string; content: string }> {
    if (file.size > 5 * 1024 * 1024) return Promise.reject(new Error('A document can be at most 5 MiB.'))
    return new Promise((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve({ filename: file.name, content: String(reader.result).split(',')[1] })
        reader.onerror = () => reject(new Error('Could not read ' + file.name))
        reader.readAsDataURL(file)
    })
}

export function CustomerCommunications() {
    const [directory, setDirectory] = useState(emptyDirectory)
    const [contactId, setContactId] = useState('')
    const [tab, setTab] = useState<Tab>('Overview')
    const [query, setQuery] = useState('')
    const [summary, setSummary] = useState<Summary | null>(null)
    const [messages, setMessages] = useState<Message[]>([])
    const [overlay, setOverlay] = useState<'contact' | 'compose' | 'upload' | 'review' | null>(null)
    const [menu, setMenu] = useState('')
    const [libraryId, setLibraryId] = useState('')
    const [startingId, setStartingId] = useState('')
    const [initialAddress, setInitialAddress] = useState('')
    const [files, setFiles] = useState<File[]>([])
    const [history, setHistory] = useState(emptyHistory)
    const [channel, setChannel] = useState<Channel>('email')
    const [subject, setSubject] = useState('')
    const [body, setBody] = useState('')
    const [providerTemplate, setProviderTemplate] = useState('')
    const [replyMode, setReplyMode] = useState(false)
    const [extras, setExtras] = useState<string[]>([])
    const [review, setReview] = useState<Message[]>([])
    const [scheduleAt, setScheduleAt] = useState('')
    const [notice, setNotice] = useState('')
    const [busy, setBusy] = useState(false)

    const reloadSummary = async () => setSummary(await call<Summary>('summary'))
    const reloadMessages = async () => setMessages((await call<{ records: Message[] }>('messages')).records)
    const reloadDirectory = async () => {
        setDirectory(await call<Directory>('directory'))
        await reloadSummary()
    }
    const reloadHistory = async (id: string) => setHistory(await call<History>('history', { contact_id: id }))
    const report = (error: unknown) => setNotice(error instanceof Error ? error.message : 'Request failed.')
    useEffect(() => { void reloadDirectory().catch(report) }, [])
    useEffect(() => {
        if (tab === 'Messages') void reloadMessages().catch(report)
    }, [tab])
    useEffect(() => {
        setHistory(emptyHistory)
        if (!contactId) return
        let current = true
        void call<History>('history', { contact_id: contactId }).then(result => {
            if (current) setHistory(result)
        }).catch(error => { if (current) report(error) })
        return () => { current = false }
    }, [contactId])

    const contact = directory.contacts.find(item => item.id === contactId)
    const knownConversations = new Map(messages.map(item => [item.contact_id, item.recipient]))
    directory.contacts.forEach(item => knownConversations.set(item.id, item.name))
    const selected = directory.contacts.filter(item => [startingId, ...extras].includes(item.id))
    const search = query.trim().toLowerCase()
    const visibleContacts = directory.contacts.filter(item =>
        [item.name, item.email, item.phone, item.organisation_id ? 'Customer' : 'Prospect']
            .some(value => value?.toLowerCase().includes(search)))
    const openCompose = (method: Channel = 'email', recipient = '', template?: Template, document = '') => {
        setChannel(method)
        setStartingId(recipient)
        setInitialAddress('')
        setExtras([])
        setSubject(template?.subject ?? '')
        setBody(template?.body ?? '')
        setProviderTemplate(template?.provider_template ?? '')
        setReplyMode(false)
        setLibraryId(document)
        setFiles([])
        setMenu('')
        setOverlay('compose')
    }
    const openContact = (id: string) => {
        setContactId(id)
        setMenu('')
        setTab('Contacts')
    }

    async function run(work: () => Promise<void>) {
        setBusy(true)
        setNotice('')
        try { await work() } catch (error) { report(error) } finally { setBusy(false) }
    }
    function addContact(event: FormEvent<HTMLFormElement>) {
        event.preventDefault()
        const form = event.currentTarget
        void run(async () => {
            const result = await call<{ contact: Contact }>('add_contact', Object.fromEntries(new FormData(form)))
            await reloadDirectory()
            openContact(result.contact.id)
            setOverlay(null)
            setNotice('Contact added.')
        })
    }
    function updatePreference(method: Channel, allowed: boolean) {
        const evidence = window.prompt(allowed ? 'Record consent or the basis for this communication' : 'Record why this channel was opted out')
        if (!evidence?.trim()) return
        void run(async () => {
            await call('preference', { contact_id: contactId, channel: method, allowed, evidence })
            await reloadDirectory()
            await reloadHistory(contactId)
        })
    }
    function saveDraft(event: FormEvent<HTMLFormElement>) {
        event.preventDefault()
        const form = event.currentTarget
        const fields = new FormData(form)
        void run(async () => {
            const direct = addresses(fields.get('to'))
            const cc = addresses(fields.get('cc'))
            const bcc = addresses(fields.get('bcc'))
            if (!selected.length && !direct.length) throw new Error('Enter or choose at least one recipient.')
            if (selected.length + direct.length > 20 || cc.length > 10 || bcc.length > 10) throw new Error('Choose up to 20 To recipients, 10 CC and 10 BCC.')
            if (cc.length + bcc.length && selected.length + direct.length !== 1) throw new Error('CC and BCC are available for email with one To recipient.')
            if (files.length > 5 || files.reduce((size, file) => size + file.size, 0) > 5 * 1024 * 1024) {
                throw new Error('Attach up to five documents totalling at most 5 MiB.')
            }
            const documents = await Promise.all(files.map(encode))
            const evidence = String(fields.get('permission_evidence') ?? '').trim()
            const confirmed = fields.get('confirm_permission') === 'on'
            if (confirmed && !evidence) throw new Error('Record the basis for the permission you confirmed.')
            const known = selected.map(item => addressFor(item, channel))
            if (known.some(item => !item)) throw new Error('A selected contact has no address for this channel.')
            const all = [...known, ...direct, ...cc, ...bcc].map(item =>
                channel === 'whatsapp' ? item!.replace(/[\s()-]/g, '') : item!.toLowerCase())
            if (new Set(all).size !== all.length) throw new Error('Use each recipient address only once.')
            const resolve = (address: string, save: boolean) => call<{ contact: Contact }>('resolve_recipient', {
                address, channel, save, confirm_permission: confirmed, evidence,
            }).then(result => result.contact)
            const directContacts = await Promise.all(direct.map(item => resolve(item, fields.get('save_recipients') === 'on')))
            if (confirmed) await Promise.all([
                ...selected.filter(item => !allowedFor(item, channel)).map(item => resolve(addressFor(item, channel)!, false)),
                ...[...cc, ...bcc].map(item => resolve(item, false)),
            ])
            const result = await call<{ messages: Message[] }>('draft', {
                targets: [...selected, ...directContacts].map(item => ({ id: crypto.randomUUID(), contact_id: item.id })),
                channel, subject, body, provider_template: providerTemplate, whatsapp_reply: replyMode, library_id: fields.get('library'),
                cc, bcc, documents,
            })
            setReview(result.messages)
            setContactId('')
            setTab('Messages')
            setOverlay('review')
            await reloadMessages()
            if (fields.get('save_recipients') === 'on') await reloadDirectory()
            setNotice('Draft saved. Review the recipients before sending.')
        })
    }

    function processMessages(messages: Message[], action: 'send' | 'schedule' | 'cancel') {
        const recipients = messages.map(message => message.recipient).join(', ')
        if (action === 'cancel' && !window.confirm('Cancel this message to ' + recipients + '?')) return
        void run(async () => {
            const scheduled_at = action === 'schedule' ? new Date(scheduleAt).toISOString() : undefined
            let succeeded = 0
            const failures: string[] = []
            for (const message of messages) {
                try {
                    await call(action, { id: message.id, scheduled_at })
                    succeeded++
                    setReview(items => items.filter(item => item.id !== message.id))
                } catch (error) {
                    failures.push(message.recipient + ' · ' + (error instanceof Error ? error.message : 'Request failed.'))
                }
            }
            if (contactId) await reloadHistory(contactId)
            await Promise.all([reloadMessages(), reloadSummary()])
            if (!failures.length) setOverlay(null)
            const summary = action === 'send' ? 'accepted by the provider' : action === 'schedule' ? 'scheduled' : 'cancelled'
            setNotice([succeeded + ' ' + summary + '.', ...failures].join(' '))
        })
    }

    function renderHistory(records: Message[]) {
        if (!records.length) return <p className="cc-empty">No messages yet.</p>
        return <div className="cc-stack">{records.map(message => <article key={message.id} className="cc-card cc-history">
            <div className="cc-bar"><h4>{message.subject}</h4><span className="cc-status" data-status={message.status}>{statusLabel(message.status)}</span></div>
            <p>{channelNames[message.channel]} · To {message.recipient}{message.cc.length > 0 && ' · CC ' + message.cc.join(', ')}</p>
            <time>{readableDate(message.sent_at ?? message.submitted_at ?? message.scheduled_at ?? message.created_at)}</time>
            <details><summary>Message and audit details</summary>
                <p className="cc-body">{message.body}</p><p>Sender ID {message.sender_id}</p>
                {!!message.document_names.length && <p>Documents {message.document_names.join(', ')}</p>}
                {!!message.bcc?.length && <p>BCC {message.bcc.join(', ')}</p>}
                {message.provider_failure && ['failed', 'unconfirmed'].includes(message.status) && <div>
                    <p>Meta submission{message.provider_failure.http_status != null && ` · HTTP ${message.provider_failure.http_status}`}
                        {message.provider_failure.code != null && ` · Code ${message.provider_failure.code}`}
                        {message.provider_failure.subcode != null && ` · Subcode ${message.provider_failure.subcode}`}
                        {message.provider_failure.trace_id && ` · Trace ${message.provider_failure.trace_id}`}</p>
                    <p>{whatsappFailureAdvice(message.provider_failure)}</p>
                </div>}
            </details>
            {message.status === 'draft' && <button type="button" className="cc-button" onClick={() => { setReview([message]); setOverlay('review') }}>Review draft</button>}
            {!contactId && <button type="button" className="cc-button" onClick={() => setContactId(message.contact_id)}>Conversation</button>}
            {['draft', 'scheduled'].includes(message.status) && <button type="button" className="cc-button" disabled={busy} onClick={() => processMessages([message], 'cancel')}>Cancel message</button>}
        </article>)}</div>
    }

    return <section className="cc cc-page" aria-labelledby="customer-communications-title">
        <header className="cc-bar cc-header">
            <div><h2 id="customer-communications-title">Customer Communications</h2><p>Manage customer engagement and onboarding</p></div>
            <div className="cc-bar">
                <button type="button" className="cc-button cc-primary" disabled={busy} onClick={() => openCompose('email')}><Mail size={17} /> New Email</button>
                <button type="button" className="cc-button" disabled={busy} onClick={() => openCompose('whatsapp')}><MessageCircle size={17} /> New WhatsApp</button>
            </div>
        </header>
        <dl className="cc-metrics">
            {([['Contacts', summary?.contacts], ['Messages sent', summary?.sent], ['Documents', summary?.documents]] as const).map(([label, count]) =>
                <div className="cc-card" key={label}><dt>{label}</dt><dd>{count ?? '—'}</dd></div>)}
        </dl>
        <nav className="cc-tabs" aria-label="Customer Communications sections">
            {tabs.map(item => <button type="button" key={item} aria-current={tab === item ? 'page' : undefined} onClick={() => { setTab(item); setMenu(''); if (item === 'Messages') setContactId('') }}>{item}</button>)}
        </nav>
        {notice && <p className="cc-notice" role="status">{notice}</p>}
        {(tab === 'Overview' || tab === 'Contacts') && <section className="cc-panel" aria-label="Customers and prospects">
            <div className="cc-bar"><h3>Customers and prospects</h3>
                <button type="button" className="cc-button" disabled={busy} onClick={() => setOverlay('contact')}><UserRoundPlus size={16} /> Add contact</button>
            </div>
            <label className="cc-search"><Search size={17} /><input value={query} onChange={event => { setQuery(event.target.value); setMenu('') }} placeholder="Search contacts..." aria-label="Search contacts" /></label>
            {visibleContacts.length === 0 && <p className="cc-empty">{directory.contacts.length ? 'No contacts match your search.' : 'No contacts yet. Add a customer or prospect to get started.'}</p>}
            <ul className="cc-directory">
                {visibleContacts.map(item => <li className="cc-contact" key={item.id}>
                    <button className="cc-person" type="button" onClick={() => openContact(item.id)}>
                        <span aria-hidden="true" className="cc-avatar">{item.name.trim().split(/\s+/).slice(0, 2).map(word => word[0]).join('').toUpperCase()}</span>
                        <span><strong>{item.name}</strong><small>{item.organisation_id ? 'Customer' : 'Prospect'}</small></span>
                    </button>
                    <div className="cc-actions">
                        <button className="cc-icon" type="button" aria-label={'Email ' + item.name} title={item.email ? 'Compose email' : 'No email address'} disabled={!item.email || busy} onClick={() => openCompose('email', item.id)}><Mail size={17} /></button>
                        <button className="cc-icon" type="button" aria-label={'WhatsApp ' + item.name} title={item.phone ? 'Compose WhatsApp message' : 'No mobile number'} disabled={!item.phone || busy} onClick={() => openCompose('whatsapp', item.id)}><MessageCircle size={17} /></button>
                        <div className="cc-context" onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setMenu('') }} onKeyDown={event => {
                            if (event.key === 'Escape') { setMenu(''); event.currentTarget.querySelector('button')?.focus() }
                        }}>
                            <button className="cc-icon cc-more" type="button" aria-expanded={menu === item.id} aria-label={'More actions for ' + item.name} onClick={() => setMenu(menu === item.id ? '' : item.id)}><Ellipsis size={19} /></button>
                            {menu === item.id && <div className="cc-popover">
                                <button type="button" onClick={() => openContact(item.id)}>Contact details and consent</button>
                                <button type="button" onClick={() => { setContactId(item.id); setMenu(''); setTab('Messages') }}>Communication history</button>
                            </div>}
                        </div>
                    </div>
                </li>)}
            </ul>
            {tab === 'Contacts' && contact && <div className="cc-card cc-stack">
                <h3>{contact.name}</h3><p>{contact.email ?? 'No email address'} · {contact.phone ?? 'No mobile number'}</p>
                <fieldset className="cc-consent" disabled={busy}><legend>Channel permissions</legend>
                    {(Object.keys(channelNames) as Channel[]).map(method => <label key={method}>
                        <input type="checkbox" checked={allowedFor(contact, method)} disabled={!addressFor(contact, method)}
                            onChange={event => updatePreference(method, event.target.checked)} />
                        {channelNames[method]} <small>{!addressFor(contact, method) ? 'Missing details' : allowedFor(contact, method) ? 'Allowed' : 'Opted out or no consent'}</small>
                    </label>)}
                </fieldset>
                {history.preferences.length > 0 && <details><summary>Permission audit history</summary>
                    {history.preferences.map(item => <p key={item.id}>{channelNames[item.channel]} · {item.allowed ? 'Allowed' : 'Opted out'} · {readableDate(item.created_at)} · {item.actor_id ?? 'Provider'} · {item.evidence}</p>)}
                </details>}
            </div>}
        </section>}
        {tab === 'Messages' && <section className="cc-panel">
            <div className="cc-bar"><h3>Communication history</h3><button className="cc-button" type="button" disabled={busy} onClick={() => void run(async () => {
                await Promise.all([reloadMessages(), reloadSummary(), contactId ? reloadHistory(contactId) : Promise.resolve()])
            })}>Refresh</button></div>
            <label>Filter by contact<select value={contactId} onChange={event => setContactId(event.target.value)}>
                <option value="">All contacts</option>{Array.from(knownConversations, ([id, name]) => <option value={id} key={id}>{name}</option>)}
            </select></label>
            {renderHistory(contactId ? history.records : messages)}
            {contactId && history.replies.length > 0 && <section className="cc-stack"><h3>Incoming replies</h3>{history.replies.map(reply => <article className="cc-card" key={reply.provider_id}>
                <small>{channelNames[reply.channel]} · {readableDate(reply.created_at)}</small><p className="cc-body">{reply.body}</p>
                {reply.channel === 'whatsapp' && <button type="button" className="cc-button" onClick={() => {
                    const thread = history.records.find(item => item.channel === 'whatsapp')
                    openCompose('whatsapp', contact?.id)
                    if (!contact && thread) setInitialAddress(thread.recipient)
                    setReplyMode(true)
                }}>Reply</button>}
            </article>)}</section>}
        </section>}
        {tab === 'Templates' && <section className="cc-panel"><div className="cc-bar"><h3>Message templates</h3><button className="cc-button" type="button" onClick={() => openCompose()}>Create from composer</button></div>
            {!directory.templates.length && <p className="cc-empty">No templates yet. Save a message as a template from the composer.</p>}
            {directory.templates.map(template => <article className="cc-card cc-resource" key={template.id}>
                <div><h4>{template.name}</h4><p>{channelNames[template.channel]} · {template.subject}</p></div>
                <button type="button" className="cc-button" onClick={() => openCompose(template.channel, '', template)}>Use template</button>
            </article>)}
        </section>}
        {tab === 'Documents' && <section className="cc-panel"><div className="cc-bar"><h3>Document library</h3><button className="cc-button" type="button" onClick={() => setOverlay('upload')}><Plus size={17} /> Upload document</button></div>
            {!directory.library.length && <p className="cc-empty">No documents yet. Upload a PDF or Word document to reuse it in messages.</p>}
            {directory.library.map(document => <article className="cc-card cc-resource" key={document.id}>
                <h4><FileText size={17} /> {document.filename}</h4>
                <button type="button" className="cc-button" onClick={() => openCompose('email', '', undefined, document.id)}>Attach to message</button>
            </article>)}
        </section>}
        {overlay === 'contact' && <Modal title="Add contact" description="Add a prospect or link a contact to an existing customer organisation." busy={busy} onClose={() => setOverlay(null)}>
            <form className="cc-modal-content" onSubmit={addContact}><div className="cc-modal-body cc-stack"><fieldset disabled={busy} className="cc-form-grid">
                <label>Name<input name="name" required maxLength={200} autoFocus /></label>
                <label>Email<input name="email" type="email" maxLength={254} /></label>
                <label>International mobile<input name="phone" type="tel" placeholder="+44…" maxLength={16} /></label>
                <label>Acquisition record<select name="organisation_id"><option value="">Independent prospect</option>
                    {directory.acquisition.map(item => <option key={item.organisation_id} value={item.organisation_id}>{item.name}</option>)}
                </select></label>
                <label className="cc-wide">Use a demo enquiry<select defaultValue="" onChange={event => {
                    const lead = directory.leads.find(item => item.id === event.target.value)
                    const form = event.currentTarget.form
                    if (!lead || !form) return
                    for (const [name, value] of Object.entries({ name: lead.name, email: lead.email, phone: lead.phone ?? '' })) {
                        const input = form.elements.namedItem(name)
                        if (input instanceof HTMLInputElement) input.value = value
                    }
                }}><option value="">Choose an enquiry</option>
                    {directory.leads.map(lead => <option key={lead.id} value={lead.id}>{lead.organisation} · {lead.name}</option>)}
                </select></label>
            </fieldset>
            {notice && <p role="status" className="cc-notice">{notice}</p>}
            </div><footer><button type="submit" className="cc-button cc-primary" disabled={busy}>Add contact</button></footer></form>
        </Modal>}
        {overlay === 'upload' && <Modal title="Upload document" description="Add a PDF or Word document to the private communications library." busy={busy} onClose={() => setOverlay(null)}>
            <form className="cc-modal-content" onSubmit={event => {
                event.preventDefault()
                const file = new FormData(event.currentTarget).get('upload')
                if (!(file instanceof File) || !file.size) return
                void run(async () => {
                    await call('add_document', { document: await encode(file) })
                    await reloadDirectory()
                    setOverlay(null)
                    setNotice('Document added to the private library.')
                })
            }}>
                <div className="cc-modal-body cc-stack"><label>PDF or Word document<input name="upload" type="file" accept=".pdf,.docx" required disabled={busy} /></label>
                {notice && <p role="status" className="cc-notice">{notice}</p>}
                </div><footer><button className="cc-button cc-primary" disabled={busy}>Add to library</button></footer>
            </form>
        </Modal>}
        {overlay === 'compose' && <Modal title="Compose message" description="Choose a channel and recipients, then add your message and any attachments." busy={busy} onClose={() => setOverlay(null)}>
            <form className="cc-modal-content" onSubmit={saveDraft}>
                <div className="cc-modal-body cc-stack"><fieldset className="cc-form-grid" disabled={busy}>
                    <label>Channel<select value={channel} onChange={event => {
                        setChannel(event.target.value as Channel); setProviderTemplate(''); setReplyMode(false); setStartingId(''); setInitialAddress(''); setExtras([])
                    }}>{(Object.keys(channelNames) as Channel[]).map(method => <option key={method} value={method}
                        disabled={method === 'sms' && !directory.channels.sms}>
                        {channelNames[method]}{directory.channels[method] ? '' : method === 'sms' ? ' (Not configured)' : ' (Delivery unavailable)'}
                    </option>)}</select></label>
                    {channel !== 'sms' && <div className="cc-wide">
                        <label>To<input key={channel} name="to" defaultValue={initialAddress} type={channel === 'email' ? 'email' : 'tel'}
                            multiple={channel === 'email'} list="platform-recipient-suggestions"
                            placeholder={channel === 'email' ? 'name@example.com' : '+44…'} maxLength={5100} /></label>
                        <datalist id="platform-recipient-suggestions">
                            {directory.contacts.filter(item => addressFor(item, channel)).map(item =>
                                <option key={item.id} value={addressFor(item, channel)!} label={item.name} />)}
                        </datalist>
                        <label><input type="checkbox" name="save_recipients" /> Save new To recipients to contacts</label>
                    </div>}
                    <label>Customer directory<select value={startingId} onChange={event => {
                        setStartingId(event.target.value); setExtras(items => items.filter(item => item !== event.target.value))
                    }}><option value="">Choose a recipient</option>
                        {directory.contacts.map(item => <option key={item.id} value={item.id}>{item.name} ({addressFor(item, channel) ?? 'Missing details'})</option>)}
                    </select></label>
                    <details className="cc-wide cc-card"><summary>Additional recipients {extras.length ? '(' + extras.length + ')' : ''}</summary>
                        <div className="cc-checklist">{directory.contacts.filter(item => item.id !== startingId).map(item => <label key={item.id}>
                            <input type="checkbox" checked={extras.includes(item.id)} onChange={event => {
                                const checked = event.target.checked
                                setExtras(items => checked ? [...items, item.id] : items.filter(id => id !== item.id))
                            }} /> {item.name}
                        </label>)}</div>
                    </details>
                    {!!selected.length && <ul className="cc-wide cc-recipients" aria-label="Recipient review">{selected.map(item => <li key={item.id}>
                        {item.name} · {addressFor(item, channel) ?? 'Missing address'} · {allowedFor(item, channel) ? 'Allowed' : 'Permission required'}
                    </li>)}</ul>}
                    <label className="cc-wide">Template<select key={channel} defaultValue="" onChange={event => {
                        const template = directory.templates.find(item => item.id === event.target.value)
                        if (template) { setSubject(template.subject); setBody(template.body); setProviderTemplate(template.provider_template ?? '') }
                    }}><option value="">Choose a template</option>
                        {directory.templates.filter(item => item.channel === channel).map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
                    </select></label>
                    {channel === 'email' && <>
                        <label>CC<input name="cc" type="email" multiple placeholder="Separate addresses with commas" /></label>
                        <label>BCC<input name="bcc" type="email" multiple placeholder="Separate addresses with commas" /></label>
                    </>}
                    {channel !== 'sms' && <details className="cc-wide cc-card"><summary>Recipient permission</summary>
                        <label><input type="checkbox" name="confirm_permission" /> I have permission or a valid communication basis for these recipients</label>
                        <label>Permission evidence<input name="permission_evidence" maxLength={500} /></label>
                    </details>}
                    <label className="cc-wide">{channel === 'email' ? 'Subject' : 'Internal message title'}<input value={subject} onChange={event => setSubject(event.target.value)} required maxLength={200} /></label>
                    {channel === 'whatsapp' && <label className="cc-wide">
                        <input type="checkbox" checked={replyMode} onChange={event => {
                            setReplyMode(event.target.checked); setFiles([]); setLibraryId('')
                        }} /> Reply to a WhatsApp message received within 24 hours
                    </label>}
                    {channel === 'whatsapp' && !replyMode ? <label className="cc-wide">Approved WhatsApp template<select required value={providerTemplate} onChange={event => setProviderTemplate(event.target.value)}>
                        <option value="">Choose an approved template</option>
                        {Object.entries(directory.approved).map(([key, item]) => <option key={key} value={key}>{key}{item.document ? ' (document)' : ''}</option>)}
                    </select>{directory.approved[providerTemplate]?.preview && <small className="cc-body">{directory.approved[providerTemplate].preview}</small>}</label> : <label className="cc-wide">Message<textarea value={body} onChange={event => setBody(event.target.value)} required rows={6} maxLength={replyMode ? 4096 : channel === 'sms' ? 1000 : 20000} /></label>}
                    {!replyMode && <><label>Documents<input name="documents" type="file" multiple={channel === 'email'} accept=".pdf,.docx" onChange={event => setFiles(Array.from(event.target.files ?? []))} /><small>PDF or Word (.docx), up to 5 MiB total.</small></label>
                    <label>Library document<select name="library" value={libraryId} onChange={event => setLibraryId(event.target.value)}><option value="">None</option>
                        {directory.library.map(item => <option key={item.id} value={item.id}>{item.filename}</option>)}
                    </select></label></>}
                </fieldset>
                {notice && <p role="status" className="cc-notice">{notice}</p>}
                </div><footer>
                    <button type="button" className="cc-button" disabled={busy || replyMode || !subject.trim() || !(channel === 'whatsapp' ? providerTemplate : body.trim())} onClick={() => {
                        const name = window.prompt('Template name')
                        if (name?.trim()) void run(async () => {
                            await call('add_template', { name, subject, body: body || 'Approved WhatsApp template', channel, provider_template: providerTemplate })
                            await reloadDirectory()
                            setNotice('Template saved.')
                        })
                    }}>Save as template</button>
                    <button type="submit" className="cc-button cc-primary" disabled={busy}>Save draft</button>
                </footer>
            </form>
        </Modal>}
        {overlay === 'review' && <Modal title="Review draft" description="Check the recipients, message and attached documents before sending." busy={busy} onClose={() => setOverlay(null)}>
            <div className="cc-modal-content"><div className="cc-modal-body cc-stack">{review.map(message => <article className="cc-card cc-stack" key={message.id}>
                <div className="cc-bar"><h4>{message.subject}</h4><span className="cc-status" data-status={message.status}>{statusLabel(message.status)}</span></div>
                <p>{channelNames[message.channel]} · To {message.recipient}</p>
                {!!message.cc.length && <p>CC {message.cc.join(', ')}</p>}
                {!!message.bcc?.length && <p>BCC {message.bcc.join(', ')}</p>}
                <p className="cc-body">{message.body}</p>
                {!!message.document_names.length && <p>Documents {message.document_names.join(', ')}</p>}
            </article>)}
            {directory.scheduler && <label>Schedule date and time<input type="datetime-local" value={scheduleAt} onChange={event => setScheduleAt(event.target.value)} /></label>}
            {notice && <p role="status" className="cc-notice">{notice}</p>}
            </div><footer>
                <button type="button" className="cc-button" disabled={busy} onClick={() => setOverlay(null)}>Keep draft</button>
                {directory.scheduler && <button type="button" className="cc-button" disabled={busy || !scheduleAt} onClick={() => processMessages(review, 'schedule')}>Schedule</button>}
                <button type="button" className="cc-button cc-primary" disabled={busy || !review.length || !review.every(item => directory.channels[item.channel])}
                    onClick={() => processMessages(review, 'send')}>Confirm send</button>
            </footer></div>
        </Modal>}
    </section>
}
