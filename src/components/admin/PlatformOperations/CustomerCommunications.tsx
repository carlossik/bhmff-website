import { useEffect, useState, type FormEvent } from 'react'
import { supabase } from '../../../lib/supabaseClient'

const channelNames = { email: 'Email', whatsapp: 'WhatsApp', sms: 'SMS' }
type Channel = keyof typeof channelNames
type Contact = { id: string; name: string; email: string | null; phone: string | null; email_allowed: boolean; sms_allowed: boolean; whatsapp_allowed: boolean }
type Template = { id: string; name: string; subject: string; body: string; channel: Channel; provider_template: string | null }
type Message = {
    id: string; sender_id: string; recipient: string; cc: string[]; subject: string; body: string; channel: Channel
    status: string; created_at: string; submitted_at: string | null; sent_at: string | null; scheduled_at: string | null; document_names: string[]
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
    approved: Record<string, { document: boolean }>
    scheduler: boolean
}
const emptyDirectory: Directory = {
    contacts: [], templates: [], acquisition: [], library: [], leads: [], channels: { email: false, sms: false, whatsapp: false }, approved: {}, scheduler: false,
}
const emptyHistory: History = { records: [], replies: [], preferences: [] }
const field = 'rounded border border-current/20 bg-transparent p-2'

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
    const [history, setHistory] = useState(emptyHistory)
    const [channel, setChannel] = useState<Channel>('email')
    const [subject, setSubject] = useState('')
    const [body, setBody] = useState('')
    const [providerTemplate, setProviderTemplate] = useState('')
    const [extras, setExtras] = useState<string[]>([])
    const [review, setReview] = useState<Message[]>([])
    const [scheduleAt, setScheduleAt] = useState('')
    const [notice, setNotice] = useState('')
    const [busy, setBusy] = useState(false)

    const reloadDirectory = async () => setDirectory(await call<Directory>('directory'))
    const reloadHistory = async (id: string) => setHistory(await call<History>('history', { contact_id: id }))
    const report = (error: unknown) => setNotice(error instanceof Error ? error.message : 'Request failed.')
    useEffect(() => { void reloadDirectory().catch(report) }, [])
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
    const selected = directory.contacts.filter(item => [contactId, ...extras].includes(item.id))
    const getAddress = (item: Contact, method: Channel) => method === 'email' ? item.email : item.phone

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
            setContactId(result.contact.id)
            setExtras([])
            form.reset()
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
            const files = fields.getAll('documents').filter((file): file is File => file instanceof File && file.size > 0)
            if (files.length > 5 || files.reduce((size, file) => size + file.size, 0) > 5 * 1024 * 1024) {
                throw new Error('Attach up to five documents totalling at most 5 MiB.')
            }
            const result = await call<{ messages: Message[] }>('draft', {
                targets: selected.map(item => ({ id: crypto.randomUUID(), contact_id: item.id })),
                channel, subject, body, provider_template: providerTemplate, library_id: fields.get('library'),
                cc: String(fields.get('cc') ?? '').split(/[,;]/).map(email => email.trim()).filter(Boolean),
                documents: await Promise.all(files.map(encode)),
            })
            setReview(result.messages.length > 1 ? result.messages : [])
            form.reset()
            setSubject('')
            setBody('')
            await reloadHistory(contactId)
            setNotice('Draft saved. Review the recipients before sending.')
        })
    }

    function processMessages(messages: Message[], action: 'send' | 'schedule' | 'cancel') {
        const recipients = messages.map(message => message.recipient).join(', ')
        if (!window.confirm(action === 'send' ? 'Send to ' + recipients + '?' : action === 'schedule' ? 'Schedule for ' + recipients + '?' : 'Cancel this message?')) return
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
            await reloadHistory(contactId)
            const summary = action === 'send' ? 'accepted by the provider' : action === 'schedule' ? 'scheduled' : 'cancelled'
            setNotice([succeeded + ' ' + summary + '.', ...failures].join(' '))
        })
    }

    return <section className="space-y-5 rounded-xl border border-current/20 p-5" aria-labelledby="customer-communications-title">
        <h2 id="customer-communications-title" className="text-xl font-semibold">Customer Communications</h2>
        <p role="status">{notice}</p>
        <form onSubmit={addContact}>
            <fieldset disabled={busy} className="flex flex-wrap gap-3">
                <legend>Add a customer or prospect</legend>
                <label>Name <input name="name" required maxLength={200} className={field} /></label>
                <label>Email <input name="email" type="email" maxLength={254} className={field} /></label>
                <label>International mobile <input name="phone" type="tel" placeholder="+44…" maxLength={16} className={field} /></label>
                <label>Acquisition record <select name="organisation_id" className={field}>
                    <option value="">Independent prospect</option>
                    {directory.acquisition.map(item => <option key={item.organisation_id} value={item.organisation_id}>{item.name}{item.has_acquisition ? ' (acquisition)' : ''}</option>)}
                </select></label>
                <label>Use a demo enquiry <select defaultValue="" className={field} onChange={event => {
                    const lead = directory.leads.find(item => item.id === event.target.value)
                    const form = event.currentTarget.form
                    if (!lead || !form) return
                    const values = { name: lead.name, email: lead.email, phone: lead.phone ?? '' }
                    for (const [name, value] of Object.entries(values)) {
                        const input = form.elements.namedItem(name)
                        if (input instanceof HTMLInputElement) input.value = value
                    }
                }}>
                    <option value="">Choose an enquiry</option>
                    {directory.leads.map(item => <option key={item.id} value={item.id}>{item.organisation} · {item.name}</option>)}
                </select></label>
                <button className={field}>Add contact</button>
            </fieldset>
        </form>
        <form onSubmit={event => {
            event.preventDefault()
            const form = event.currentTarget
            const file = new FormData(form).get('upload')
            if (!(file instanceof File) || !file.size) return
            void run(async () => {
                await call('add_document', { document: await encode(file) })
                await reloadDirectory()
                form.reset()
                setNotice('Document added to the private library.')
            })
        }}>
            <fieldset disabled={busy}>
                <legend>Document library</legend>
                <label>Upload PDF or Word <input name="upload" type="file" accept=".pdf,.docx" required /></label>
                <button className={field}>Add to library</button>
            </fieldset>
        </form>
        <label>Customer directory <select disabled={busy} value={contactId} onChange={event => {
            setContactId(event.target.value)
            setExtras([])
        }} className={field}>
            <option value="">Choose a contact</option>
            {directory.contacts.map(item => <option key={item.id} value={item.id}>{item.name} ({item.email ?? item.phone})</option>)}
        </select></label>
        {contact && <>
            <fieldset disabled={busy} className="flex flex-wrap gap-4">
                <legend>Communication permissions for {contact.name}</legend>
                {(Object.keys(channelNames) as Channel[]).map(method => <label key={method}>
                    <input type="checkbox" checked={contact[method + '_allowed' as `${Channel}_allowed`]}
                        onChange={event => updatePreference(method, event.target.checked)} /> {channelNames[method]}
                </label>)}
            </fieldset>
            <form onSubmit={saveDraft}>
                <fieldset disabled={busy} className="grid gap-3">
                    <legend>Compose message</legend>
                    <label>Channel <select value={channel} className={field} onChange={event => {
                        setChannel(event.target.value as Channel)
                        setProviderTemplate('')
                    }}>
                        {(Object.keys(channelNames) as Channel[]).map(method => <option key={method} value={method}>
                            {channelNames[method]}{directory.channels[method] ? '' : method === 'sms' ? ' (Not configured)' : ' (Delivery unavailable)'}
                        </option>)}
                    </select></label>
                    <label>Additional recipients <select multiple value={extras} className={field}
                        onChange={event => setExtras(Array.from(event.target.selectedOptions, option => option.value))}>
                        {directory.contacts.filter(item => item.id !== contactId).map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
                    </select></label>
                    <ul aria-label="Recipient review">
                        {selected.map(item => <li key={item.id}>{item.name} · {getAddress(item, channel) ?? 'Missing address'} · {item[channel + '_allowed' as `${Channel}_allowed`] ? 'Allowed' : 'Permission required'}</li>)}
                    </ul>
                    <label>Template <select key={channel} defaultValue="" className={field} onChange={event => {
                        const template = directory.templates.find(item => item.id === event.target.value)
                        if (template) { setSubject(template.subject); setBody(template.body); setProviderTemplate(template.provider_template ?? '') }
                    }}>
                        <option value="">Choose a template</option>
                        {directory.templates.filter(template => template.channel === channel).map(template => <option key={template.id} value={template.id}>{template.name}</option>)}
                    </select></label>
                    {channel === 'email' && extras.length === 0 && <label>CC <input name="cc" className={field} placeholder="Separate addresses with commas" /></label>}
                    <label>{channel === 'email' ? 'Subject' : 'Internal message title'} <input value={subject} onChange={event => setSubject(event.target.value)} required maxLength={200} className={'w-full ' + field} /></label>
                    {channel === 'whatsapp' ? <label>Approved WhatsApp template <select required value={providerTemplate} onChange={event => setProviderTemplate(event.target.value)} className={field}>
                        <option value="">Choose an approved template</option>
                        {Object.entries(directory.approved).map(([sid, item]) => <option key={sid} value={sid}>{sid}{item.document ? ' (document)' : ''}</option>)}
                    </select></label> : <label>Message <textarea value={body} onChange={event => setBody(event.target.value)} required maxLength={channel === 'sms' ? 1000 : 20000} className={'w-full ' + field} rows={6} /></label>}
                    <label>Documents <input name="documents" type="file" multiple={channel === 'email'} accept=".pdf,.docx" /> PDF or Word (.docx), up to 5 MiB total.</label>
                    <label>Library document <select name="library" className={field}>
                        <option value="">None</option>
                        {directory.library.map(item => <option key={item.id} value={item.id}>{item.filename}</option>)}
                    </select></label>
                    <div className="flex gap-3">
                        <button className={field}>Save draft</button>
                        <button type="button" className={field} disabled={!subject.trim() || !(channel === 'whatsapp' ? providerTemplate : body.trim())} onClick={() => {
                            const name = window.prompt('Template name')
                            if (name?.trim()) void run(async () => {
                                await call('add_template', { name, subject, body: body || 'Approved WhatsApp template', channel, provider_template: providerTemplate })
                                await reloadDirectory()
                                setNotice('Template saved.')
                            })
                        }}>Save as template</button>
                    </div>
                </fieldset>
            </form>
            {directory.scheduler && <label>Schedule date and time <input type="datetime-local" value={scheduleAt} onChange={event => setScheduleAt(event.target.value)} className={field} /></label>}
            {review.length > 0 && <div className="space-y-2 rounded border border-current/20 p-3">
                <h3>Review bulk recipients</h3>
                <ul>{review.map(message => <li key={message.id}>{channelNames[message.channel]} · {message.recipient} · {message.subject}</li>)}</ul>
                <button type="button" className={field} disabled={busy || !review.every(item => directory.channels[item.channel])}
                    onClick={() => processMessages(review, 'send')}>Send reviewed batch</button>
                {directory.scheduler && <button type="button" className={field} disabled={busy || !scheduleAt} onClick={() => processMessages(review, 'schedule')}>Schedule reviewed batch</button>}
            </div>}
            <div className="space-y-3">
                <div className="flex items-center gap-3"><h3 className="font-semibold">Communication history</h3>
                    <button type="button" disabled={busy} onClick={() => void run(() => reloadHistory(contactId))}>Refresh</button></div>
                {history.records.length === 0 && <p>No messages yet.</p>}
                {history.records.map(message => <article key={message.id} className="space-y-1 rounded border border-current/20 p-3">
                    <h4 className="font-semibold">{message.subject}</h4>
                    <p>{message.status} · {new Date(message.sent_at ?? message.submitted_at ?? message.scheduled_at ?? message.created_at).toLocaleString()} · {channelNames[message.channel]}</p>
                    <p>To {message.recipient}{message.cc.length > 0 && ' · CC ' + message.cc.join(', ')}</p>
                    <p>Sender ID {message.sender_id}</p>
                    <p className="whitespace-pre-wrap">{message.body}</p>
                    {!!message.document_names.length && <p>Documents {message.document_names.join(', ')}</p>}
                    {message.status === 'draft' && <>
                        <button type="button" disabled={busy || !directory.channels[message.channel]} className={field} onClick={() => processMessages([message], 'send')}>Send message</button>
                        {directory.scheduler && <button type="button" disabled={busy || !scheduleAt} className={field} onClick={() => processMessages([message], 'schedule')}>Schedule</button>}
                    </>}
                    {['draft','scheduled'].includes(message.status) && <button type="button" disabled={busy} className={field} onClick={() => processMessages([message], 'cancel')}>Cancel message</button>}
                </article>)}
                {!!history.replies.length && <section>
                    <h3 className="font-semibold">Incoming replies</h3>
                    {history.replies.map(reply => <p key={reply.provider_id}>{channelNames[reply.channel]} · {new Date(reply.created_at).toLocaleString()} · {reply.body}</p>)}
                </section>}
                {!!history.preferences.length && <details>
                    <summary>Communication permissions history</summary>
                    {history.preferences.map(preference => <p key={preference.id}>{channelNames[preference.channel]} · {preference.allowed ? 'Allowed' : 'Opted out'} · {new Date(preference.created_at).toLocaleString()} · {preference.actor_id ?? 'Provider'} · {preference.evidence}</p>)}
                </details>}
            </div>
        </>}
    </section>
}
