import { InternationalTelephoneInput } from '../../common/InternationalTelephoneInput'
import { hasInternationalTelephoneShape } from '../../../../supabase/functions/_shared/internationalTelephone'
import type { AdminNotification } from '../AdminNotifications'
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Ellipsis, FileText, Mail, MessageCircle, Paperclip, Plus, Search, Send, Trash2, UserRoundPlus, X } from 'lucide-react'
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
    if (failure.code === 10 || failure.code === 190 || failure.code === 131005 || failure.http_status === 401 || failure.http_status === 403) return 'Check the dedicated platform token and its sender permissions.'
    if (failure.http_status === 429) return 'Check the sender limits in Meta before initiating another send.'
    return 'Use the provider codes and trace ID to investigate before initiating another send.'
}
type History = {
    whatsapp_window_expires_at?: string | null
    records: Message[]
    replies: { provider_id: string; channel: Channel; body: string; created_at: string }[]
    preferences: { id: number; actor_id: string | null; channel: Channel; allowed: boolean; evidence: string; created_at: string }[]
}
type Directory = {
    whatsappReplyAvailable?: boolean
    contacts: Contact[]; templates: Template[]
    acquisition: { organisation_id: string; name: string; has_acquisition: boolean }[]
    library: { id: string; filename: string }[]
    leads: { id: string; name: string; organisation: string; email: string; phone: string | null }[]
    channels: Record<Channel, boolean>
    approved: Record<string, { document: boolean; preview?: string }>
    senderEmail?: string
    scheduler: boolean
}
const emptyDirectory: Directory = {
    contacts: [], templates: [], acquisition: [], library: [], leads: [], channels: { email: false, sms: false, whatsapp: false }, approved: {}, scheduler: false,
}
const emptyHistory: History = { records: [], replies: [], preferences: [] }
const tabs = ['Inbox', 'Overview', 'Contacts', 'Templates', 'Documents'] as const
type Tab = typeof tabs[number]
type InboundRow = { provider_id: string; sender: string; subject: string; received_at: string; unread: boolean }
type InboundEmail = Omit<InboundRow, 'unread'> & {
    recipients: string[]
    cc?: string[]
    reply_to?: string[]
    sent_replies?: { id: string; recipient: string; body: string; sent_at: string | null }[]
    body_text: string | null
    attachments?: { id: string; filename: string; size: number }[]
    skipped_attachments?: number
    thread?: Omit<InboundRow, 'unread'>[]
}
type Summary = { contacts: number; sent: number; documents: number }

function Modal({ title, description, children, onClose, busy, compact = false }: {
    title: string
    description: string
    compact?: boolean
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
    return <dialog ref={ref} className={compact ? "cc cc-modal cc-compose" : "cc cc-modal font-sans"} aria-labelledby={titleId} aria-describedby={descriptionId} onKeyDown={event => {
        if (event.key !== 'Escape') return
        event.preventDefault()
        if (!busy) onClose()
    }} onCancel={event => {
        event.preventDefault()
        if (!busy) onClose()
    }}>
        <header className="cc-modal-header">
            <div className="min-w-0">
                {!compact && <img src="/assets/tournamenthq-logo.png" alt="TournamentHQ" className="cc-modal-logo" />}
                {!compact && <p className="cc-modal-section">Platform Communications</p>}
                <h2 id={titleId}>{compact && (title === "New WhatsApp" ? <MessageCircle size={18} /> : title === "New email" ? <Mail size={18} /> : null)}{title}</h2>
                <p id={descriptionId} className={compact ? "cc-visually-hidden" : "cc-modal-description"}>{description}</p>
            </div>
            <button
                type="button"
                className="cc-dialog-close"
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

export function CustomerCommunications({ notificationTarget, notificationRevision }: {
    notificationTarget?: AdminNotification | null
    notificationRevision?: number
} = {}) {
    const [directory, setDirectory] = useState(emptyDirectory)
    const [contactId, setContactId] = useState('')
    const [tab, setTab] = useState<Tab>('Inbox')
    const [query, setQuery] = useState('')
    const [summary, setSummary] = useState<Summary | null>(null)
    const [messages, setMessages] = useState<Message[]>([])
    const [whatsappThreads, setWhatsappThreads] = useState<{ id: string; name: string; phone: string; received_at: string }[]>([])
    const [overlay, setOverlay] = useState<'contact' | 'compose' | 'upload' | 'review' | null>(null)
    const [menu, setMenu] = useState('')
    const [libraryId, setLibraryId] = useState('')
    const [startingId, setStartingId] = useState('')
    const [initialAddress, setInitialAddress] = useState('')
    const [initialCc, setInitialCc] = useState('')
    const [inboundReplyTo, setInboundReplyTo] = useState<string | null>(null)
    const [files, setFiles] = useState<File[]>([])
    const [history, setHistory] = useState(emptyHistory)
    const [channel, setChannel] = useState<Channel>('email')
    const [subject, setSubject] = useState('')
    const [body, setBody] = useState('')
    const [providerTemplate, setProviderTemplate] = useState('')
    const [preferTemplate, setPreferTemplate] = useState(false)
    const [windowResult, setWindowResult] = useState<{ address: string; expiresAt: string | null } | null>(null)
    const [windowError, setWindowError] = useState('')
    const [windowClock, setWindowClock] = useState(Date.now)
    const [extras, setExtras] = useState<string[]>([])
    const [review, setReview] = useState<Message[]>([])
    const [scheduleAt, setScheduleAt] = useState('')
    const [inboxChannel, setInboxChannel] = useState<'all' | 'email' | 'whatsapp'>('all')
    const [inboxFolder, setInboxFolder] = useState<'inbox' | 'received' | 'sent' | 'drafts' | 'failed'>('inbox')
    const [inboxSearch, setInboxSearch] = useState('')
    const [incoming, setIncoming] = useState<InboundRow[]>([])
    const [incomingMore, setIncomingMore] = useState(false)
    const [openedEmail, setOpenedEmail] = useState<InboundEmail | null>(null)
    const [notice, setNotice] = useState('')
    const attachmentInput = useRef<HTMLInputElement>(null)
    const [copy, setCopy] = useState({ cc: false, bcc: false })
    const [composerDirty, setComposerDirty] = useState(false)
    const [discard, setDiscard] = useState(false)
    const [templateName, setTemplateName] = useState<string | null>(null)
    const [missingWhatsApp, setMissingWhatsApp] = useState(false)
    const [sendReview, setSendReview] = useState<Message[]>([])
    const [confirmAction, setConfirmAction] = useState<{ label: string; evidence: boolean; apply: (value: string) => void } | null>(null)
    const [busy, setBusy] = useState(false)

    const reloadSummary = async () => setSummary(await call<Summary>('summary'))
    const reloadMessages = async () => {
        const result = await call<{ records: Message[]; whatsapp_threads?: typeof whatsappThreads }>('messages')
        setMessages(result.records)
        setWhatsappThreads(result.whatsapp_threads ?? [])
    }
    const reloadIncoming = async (offset = 0) => {
        const result = await call<{ records: InboundRow[]; more: boolean }>('inbound_emails', { offset })
        setIncoming(current => offset ? [...new Map([...current, ...result.records].map(row => [row.provider_id, row])).values()] : result.records)
        setIncomingMore(result.more)
    }
    const readIncoming = (id: string) => void run(async () => {
        const { email } = await call<{ email: InboundEmail }>('open_inbound_email', { email_id: id })
        setContactId('')
        setOpenedEmail(email)
        setIncoming(current => current.map(row => row.provider_id === id ? { ...row, unread: false } : row))
    })
    const downloadInboundPdf = (emailId: string, attachmentId: string) => void run(async () => {
        const file = await call<{ filename: string; content: string }>('inbound_attachment', {
            email_id: emailId, attachment_id: attachmentId,
        })
        const bytes = Uint8Array.from(atob(file.content), character => character.charCodeAt(0))
        const url = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' }))
        const link = document.createElement('a')
        link.href = url
        link.download = file.filename
        link.click()
        window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    })
    const reloadDirectory = async () => {
        setDirectory(await call<Directory>('directory'))
        await reloadSummary()
    }
    const reloadHistory = async (id: string) => setHistory(await call<History>('history', { contact_id: id }))
    const report = (error: unknown) => setNotice(error instanceof Error ? error.message : 'Request failed.')
    useEffect(() => { void reloadDirectory().catch(report) }, [])
    useEffect(() => {
        if (tab === 'Inbox') void Promise.all([reloadMessages(), reloadIncoming()]).catch(report)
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

    useEffect(() => {
        if (tab !== 'Inbox' || !contactId || (notificationRevision ?? 0) > 0) return
        let active = true
        let loading = false
        const refresh = async () => {
            if (document.visibilityState !== 'visible' || loading) return
            loading = true
            try {
                const result = await call<History>('history', { contact_id: contactId })
                if (active) setHistory(result)
            } catch {
                // Keep the last visible history if a background refresh fails.
            } finally { loading = false }
        }
        const timer = window.setInterval(() => void refresh(), 30000)
        document.addEventListener('visibilitychange', refresh)
        return () => {
            active = false
            window.clearInterval(timer)
            document.removeEventListener('visibilitychange', refresh)
        }
    }, [contactId, tab, Boolean(notificationRevision)])

    useEffect(() => {
        if (!notificationTarget?.target_id) return
        setInboxChannel('all')
        setInboxFolder('inbox')
        setTab('Inbox')
        if (notificationTarget.kind === 'communications.email.received') {
            readIncoming(notificationTarget.target_id)
        } else if (notificationTarget.kind === 'communications.whatsapp.received') {
            setOpenedEmail(null)
            setContactId(notificationTarget.target_id)
        }
    }, [notificationTarget])
    useEffect(() => {
        if (!notificationRevision || tab !== 'Inbox') return
        void Promise.all([reloadMessages(), reloadIncoming(), contactId ? reloadHistory(contactId) : Promise.resolve()]).catch(report)
    }, [notificationRevision])

    const contact = directory.contacts.find(item => item.id === contactId)
    const knownConversations = new Map(messages.map(item => [item.contact_id, item.recipient]))
    whatsappThreads.forEach(item => knownConversations.set(item.id, item.name))
    directory.contacts.forEach(item => knownConversations.set(item.id, item.name))
    const inFolder = (message: Message) => {
        if (inboxFolder === 'received') return false
        if (inboxChannel !== 'all' && message.channel !== inboxChannel) return false
        if (inboxFolder === 'drafts') return message.status === 'draft'
        if (inboxFolder === 'failed') return ['failed', 'bounced', 'unconfirmed'].includes(message.status)
        if (inboxFolder === 'sent') return ['sent', 'delivered', 'read'].includes(message.status)
        return true
    }
    const conversationRows = new Map<string, Message>()
    for (const message of messages) {
        if (inFolder(message) && !conversationRows.has(message.contact_id)) conversationRows.set(message.contact_id, message)
    }
    const searchText = inboxSearch.trim().toLowerCase()
    const visibleThreads = [...conversationRows].filter(([id, message]) =>
        [knownConversations.get(id), message.subject, message.recipient].some(value => value?.toLowerCase().includes(searchText)))
    const visibleWhatsAppIncoming = inboxFolder === 'inbox' && inboxChannel !== 'email' ?
        whatsappThreads.filter(item => !conversationRows.has(item.id) && [item.name,item.phone].some(value => value.toLowerCase().includes(searchText))) : []
    const showInboundEmail = inboxFolder === 'received' || (inboxFolder === 'inbox' && inboxChannel !== 'whatsapp')
    const visibleIncoming = showInboundEmail
        ? incoming.filter(row => [row.sender, row.subject].some(value => value.toLowerCase().includes(searchText)))
        : []
    const visibleHistory = (contactId ? history.records : messages).filter(inFolder)
    const selected = directory.contacts.filter(item => [startingId, ...extras].includes(item.id))
    const whatsappAddresses = [initialAddress, ...selected.map(item => item.phone ?? '')]
        .filter(Boolean).join(',').replace(/[\s()-]/g, '')
    const singleWhatsApp = hasInternationalTelephoneShape(whatsappAddresses) ? whatsappAddresses : ''
    const checkingWindow = channel === 'whatsapp' && singleWhatsApp && windowResult?.address !== singleWhatsApp && !windowError
    const windowExpiry = windowResult?.address === singleWhatsApp ? windowResult?.expiresAt : null
    const windowOpen = Boolean(windowExpiry && Date.parse(windowExpiry) > windowClock)
    const replyMode = channel === 'whatsapp' && windowOpen && !preferTemplate
    const selectedChannelReady = replyMode ? directory.whatsappReplyAvailable : directory.channels[channel]
    useEffect(() => {
        if (overlay !== 'compose' || channel !== 'whatsapp' || !singleWhatsApp) return
        let current = true
        const timer = window.setTimeout(() => {
            void call<{ expires_at: string | null }>('whatsapp_window', { address: singleWhatsApp }).then(result => {
                if (!current) return
                setWindowClock(Date.now())
                setWindowResult({ address: singleWhatsApp, expiresAt: result.expires_at })
            }).catch(() => { if (current) setWindowError('Could not check the reply window. Use an approved template.') })
        }, 250)
        return () => { current = false; window.clearTimeout(timer) }
    }, [overlay, channel, singleWhatsApp])
    useEffect(() => {
        if (!windowExpiry) return
        const timer = window.setTimeout(() => setWindowClock(Date.now()), Math.max(0, Date.parse(windowExpiry) - Date.now() + 1))
        return () => window.clearTimeout(timer)
    }, [windowExpiry])
    const whatsappThread = [
        ...history.records.filter(item => item.channel === 'whatsapp').map(item => ({
            id: item.id, body: item.body, time: item.sent_at ?? item.created_at, status: item.status, incoming: false,
        })),
        ...history.replies.filter(item => item.channel === 'whatsapp').map(item => ({
            id: item.provider_id, body: item.body, time: item.created_at, status: 'received', incoming: true,
        })),
    ].sort((a, b) => Date.parse(a.time) - Date.parse(b.time))
    const threadWindow = history.whatsapp_window_expires_at
    const threadWindowOpen = Boolean(threadWindow && Date.parse(threadWindow) > windowClock)
    useEffect(() => {
        if (!threadWindow || Date.parse(threadWindow) <= Date.now()) return
        const timer = window.setTimeout(() => setWindowClock(Date.now()), Date.parse(threadWindow) - Date.now() + 1)
        return () => window.clearTimeout(timer)
    }, [threadWindow])
    const search = query.trim().toLowerCase()
    const visibleContacts = directory.contacts.filter(item =>
        [item.name, item.email, item.phone, item.organisation_id ? 'Customer' : 'Prospect']
            .some(value => value?.toLowerCase().includes(search)))
    const openCompose = (method: Channel = 'email', recipient = '', template?: Template, document = '') => {
        setChannel(method)
        setStartingId(recipient)
        setInitialAddress('')
        setInitialCc('')
        setInboundReplyTo(null)
        setExtras([])
        setSubject(template?.subject ?? '')
        setBody(template?.body ?? '')
        setProviderTemplate(template?.provider_template ?? '')
        setPreferTemplate(Boolean(template || document))
        setWindowResult(null)
        setWindowError('')
        setLibraryId(document)
        setFiles([])
        setMenu('')
        setCopy({ cc: false, bcc: false })
        setComposerDirty(false)
        setDiscard(false)
        setTemplateName(null)
        setSendReview([])
        setMissingWhatsApp(false)
        setOverlay('compose')
    }
    const replyToInbound = (email: InboundEmail, replyAll: boolean) => {
        const mailbox = (value: string) => {
            if (/[\r\n]/.test(value)) return ''
            const address = (value.match(/<([^<>]+)>$/)?.[1] ?? value).trim().toLowerCase()
            return /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(address) ? address : ''
        }
        const recipient = mailbox(email.reply_to?.[0] || email.sender)
        if (!recipient) { setNotice('This email has no valid reply address.'); return }
        const excluded = new Set([recipient, mailbox(email.sender), mailbox(directory.senderEmail || ''),
            'support@tournamenthq.co.uk', 'support@iezoruakro.resend.app'])
        const copies = replyAll ? [...new Set([...email.recipients, ...(email.cc ?? [])].map(mailbox))]
            .filter(address => address && !excluded.has(address)) : []
        if (copies.length > 10) { setNotice('This conversation has more than ten copy recipients. Use Reply or compose a new email.'); return }
        openCompose('email')
        setInboundReplyTo(email.provider_id)
        setInitialAddress(recipient)
        setInitialCc(copies.join(', '))
        setCopy({ cc: copies.length > 0, bcc: false })
        setSubject(/^(re:)/i.test(email.subject) ? email.subject.slice(0,200) : ('Re: '+(email.subject || '(No subject)')).slice(0,200))
    }
    const replyToWhatsApp = () => {
        const number = contact?.phone ?? whatsappThreads.find(item => item.id === contactId)?.phone
            ?? history.records.find(item => item.channel === 'whatsapp')?.recipient
        if (!number) { setNotice('This conversation has no WhatsApp reply number.'); return }
        openCompose('whatsapp')
        setInitialAddress(number)
        setSubject('WhatsApp reply')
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
        setConfirmAction({ label: allowed ? 'Record permission' : 'Opt out of this channel', evidence: true, apply: evidence => void run(async () => {
            await call('preference', { contact_id: contactId, channel: method, allowed, evidence })
            await reloadDirectory()
            await reloadHistory(contactId)
        }) })
    }
    function saveDraft(event: FormEvent<HTMLFormElement>) {
        event.preventDefault()
        const form = event.currentTarget
        const fields = new FormData(form)
        const wantsSend = (event.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'send'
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
            const documents = replyMode ? [] : await Promise.all(files.map(encode))
            const evidence = String(fields.get('permission_evidence') ?? '').trim()
            const known = selected.map(item => addressFor(item, channel))
            if (known.some(item => !item)) throw new Error('A selected contact has no address for this channel.')
            const all = [...known, ...direct, ...cc, ...bcc].map(item =>
                channel === 'whatsapp' ? item!.replace(/[\s()-]/g, '') : item!.toLowerCase())
            if (new Set(all).size !== all.length) throw new Error('Use each recipient address only once.')
            const resolve = (address: string, save: boolean, permission = '') => call<{ contact: Contact; whatsapp_opted_out?: boolean }>('resolve_recipient', {
                address, channel, save, confirm_permission: Boolean(permission), evidence: permission,
            }).then(result => {
                if (wantsSend && result.whatsapp_opted_out) throw new Error('A WhatsApp recipient has opted out. The composer cannot override that preference.')
                return result.contact
            })
            const oneWhatsApp = channel === 'whatsapp' && selected.length + direct.length === 1
            const directContacts = await Promise.all(direct.map(item => resolve(item, fields.get('save_recipients') === 'on',
                wantsSend && oneWhatsApp && missingWhatsApp ? evidence : '')))
            const selectedContacts = channel === 'whatsapp' && wantsSend
                ? await Promise.all(selected.map(item => item.whatsapp_allowed ? item : resolve(item.phone!, false,
                    oneWhatsApp && missingWhatsApp ? evidence : '')))
                : selected
            const targets = [...selectedContacts, ...directContacts]
            if (channel === 'whatsapp' && wantsSend && targets.some(item => !item.whatsapp_allowed)) {
                if (!oneWhatsApp) throw new Error('Each WhatsApp recipient must have a recorded opt-in. Review the selected contacts.')
                if (!evidence || !missingWhatsApp) {
                    setMissingWhatsApp(true)
                    throw new Error('Record the recipient’s existing WhatsApp opt-in before sending.')
                }
                throw new Error('WhatsApp opt-in could not be confirmed.')
            }
            if (channel === 'email') await Promise.all([...cc, ...bcc].map(item => resolve(item, false)))
            const result = await call<{ messages: Message[] }>('draft', {
                targets: targets.map(item => ({ id: crypto.randomUUID(), contact_id: item.id })),
                channel, subject, body, provider_template: providerTemplate, whatsapp_reply: replyMode, library_id: fields.get('library'),
                cc, bcc, documents, operational_email: channel === 'email',
                inbound_reply_to: channel === 'email' ? inboundReplyTo : null,
            })
            setReview(result.messages)
            if (!inboundReplyTo && !replyMode) setContactId('')
            setTab('Inbox')
            setComposerDirty(false)
            if (wantsSend && result.messages.length === 1) {
                await deliverMessages(result.messages, 'send')
            } else {
                if (wantsSend) setSendReview(result.messages)
                else setOverlay(null)
                await reloadMessages()
                setNotice(wantsSend ? '' : 'Draft saved.')
            }
            if (fields.get('save_recipients') === 'on') await reloadDirectory()
        })
    }

    function processMessages(messages: Message[], action: 'send' | 'schedule' | 'cancel', confirmed = false) {
        if (action === 'cancel' && !confirmed) {
            setConfirmAction({ label: 'Cancel message to ' + messages.map(message => message.recipient).join(', ') + '?', evidence: false, apply: () => processMessages(messages, action, true) })
            return
        }
        void run(() => deliverMessages(messages, action))
    }

    async function deliverMessages(messages: Message[], action: 'send' | 'schedule' | 'cancel') {
        setSendReview([])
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
        setOverlay(null)
        if (action === 'send' && succeeded && inboundReplyTo) {
            try {
                const { email } = await call<{ email: InboundEmail }>('open_inbound_email', { email_id: inboundReplyTo })
                setOpenedEmail(email)
            } catch { failures.push('The conversation could not refresh. Open it again before sending another reply.') }
        }
        const summary = action === 'send' ? 'accepted by the provider' : action === 'schedule' ? 'scheduled' : 'cancelled'
        setNotice([succeeded + ' ' + summary + '.', ...failures].join(' '))
        await Promise.all([reloadMessages(), reloadSummary(), contactId ? reloadHistory(contactId) : Promise.resolve()]).catch(() => {
            setNotice([succeeded + ' ' + summary + '.', ...failures, 'History could not refresh. Check the Inbox before sending again.'].join(' '))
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
            {tabs.map(item => <button type="button" key={item} aria-current={tab === item ? 'page' : undefined} onClick={() => { setTab(item); setMenu(''); if (item === 'Inbox') { setContactId(''); setOpenedEmail(null) } }}>{item}</button>)}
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
                                <button type="button" onClick={() => openContact(item.id)}>Contact details</button>
                                <button type="button" onClick={() => { setOpenedEmail(null); setContactId(item.id); setMenu(''); setTab('Inbox') }}>Open conversation</button>
                            </div>}
                        </div>
                    </div>
                </li>)}
            </ul>
            {tab === 'Contacts' && contact && <div className="cc-card cc-stack">
                <h3>{contact.name}</h3><p>{contact.email ?? 'No email address'} · {contact.phone ?? 'No mobile number'}</p>
                <details>
                    <summary>Communication preferences</summary>
                    <p>Email preferences here apply to optional outreach. Routine service emails respect recorded opt-outs. WhatsApp template messages require recorded opt-in.</p>
                    <fieldset className="cc-consent" disabled={busy} aria-label="Communication preferences">
                    {(Object.keys(channelNames) as Channel[]).map(method => <label key={method}>
                        <input type="checkbox" checked={allowedFor(contact, method)} disabled={!addressFor(contact, method)}
                            onChange={event => updatePreference(method, event.target.checked)} />
                        {channelNames[method]} <small>{!addressFor(contact, method) ? 'Missing details' : allowedFor(contact, method) ? 'Allowed' : 'Opted out or no consent'}</small>
                    </label>)}
                    </fieldset>
                    {history.preferences.length > 0 && <details><summary>Preference history</summary>
                    {history.preferences.map(item => <p key={item.id}>{channelNames[item.channel]} · {item.allowed ? 'Allowed' : 'Opted out'} · {readableDate(item.created_at)} · {item.actor_id ?? 'Provider'} · {item.evidence}</p>)}
                    </details>}
                </details>
            </div>}
        </section>}
        {tab === 'Inbox' && <section className="cc-panel cc-inbox" aria-label="Communications inbox">
            <header className="cc-bar"><h3>Inbox</h3><button className="cc-button" type="button" disabled={busy} onClick={() => void run(async () => {
                await Promise.all([reloadMessages(), reloadIncoming(), reloadSummary(), contactId ? reloadHistory(contactId) : Promise.resolve()])
            })}>Refresh</button></header>
            <nav className="cc-inbox-controls" aria-label="Channel filters">
                {(['all', 'email', 'whatsapp'] as const).map(method => <button type="button" key={method} className="cc-button"
                    aria-pressed={inboxChannel === method} onClick={() => {
                        if (inboxFolder === 'received' && method !== 'email') setInboxFolder('inbox')
                        setInboxChannel(method)
                        setContactId('')
                        setOpenedEmail(null)
                    }}>
                    {method === 'all' ? 'All' : channelNames[method]}</button>)}
                <button type="button" className="cc-button" disabled title="SMS provider is not configured">SMS</button>
            </nav>
            <div className="cc-inbox-layout" data-thread={Boolean(contactId || openedEmail)}>
                <aside className="cc-inbox-list" aria-label="Conversations">
                    <label className="cc-search"><Search size={17} /><input aria-label="Search conversations" placeholder="Search conversations…" value={inboxSearch} onChange={event => setInboxSearch(event.target.value)} /></label>
                    <nav className="cc-inbox-controls" aria-label="Message folders">
                        {(['inbox', 'received', 'sent', 'drafts', 'failed'] as const).map(folder => <button type="button" key={folder}
                            className="cc-button" aria-pressed={inboxFolder === folder} onClick={() => {
                                setInboxFolder(folder)
                                if (folder === 'received') setInboxChannel('email')
                                setContactId('')
                                setOpenedEmail(null)
                            }}>{statusLabel(folder)}</button>)}
                    </nav>
                    {!visibleThreads.length && !visibleIncoming.length && !visibleWhatsAppIncoming.length && <p className="cc-empty">
                        {inboxFolder === 'received' && !searchText ? 'No received emails.' : 'No conversations match these filters.'}
                    </p>}
                    {visibleIncoming.map(row => <button key={row.provider_id} type="button" className="cc-thread-row"
                        disabled={busy} aria-current={openedEmail?.provider_id === row.provider_id ? 'true' : undefined}
                        onClick={() => readIncoming(row.provider_id)}>
                        <span className="cc-bar"><strong>{row.sender}</strong><small>{row.unread ? 'Unread email' : 'Email'}</small></span>
                        <span>{row.subject || '(No subject)'}</span><small>{readableDate(row.received_at)}</small>
                    </button>)}
                    {showInboundEmail && incomingMore &&
                        <button type="button" className="cc-button" disabled={busy}
                            onClick={() => void run(() => reloadIncoming(incoming.length))}>Load older email</button>}
                    {visibleWhatsAppIncoming.map(item => <button key={item.id} type="button" className="cc-thread-row"
                        aria-current={item.id === contactId ? 'true' : undefined} onClick={() => { setOpenedEmail(null); setContactId(item.id) }}>
                        <span className="cc-bar"><strong>{item.name}</strong><small>WhatsApp</small></span>
                        <span>Received message</span><small>{readableDate(item.received_at)}</small>
                    </button>)}
                    {visibleThreads.map(([id, item]) => <button key={id} type="button" className="cc-thread-row"
                        aria-current={id === contactId ? 'true' : undefined} onClick={() => { setOpenedEmail(null); setContactId(id) }}>
                        <span className="cc-bar"><strong>{knownConversations.get(id)}</strong><small>{channelNames[item.channel]}</small></span>
                        <span>{item.subject}</span><small>{statusLabel(item.status)} · {readableDate(item.sent_at ?? item.created_at)}</small>
                    </button>)}
                </aside>
                <section className="cc-inbox-conversation" aria-label="Selected conversation">
                    {contactId && <div className="cc-bar"><h3>{knownConversations.get(contactId) ?? 'Conversation'}</h3>
                        <button type="button" className="cc-button" onClick={() => setContactId('')}>Back to conversations</button></div>}
                    {openedEmail && <article className="cc-stack">
                        <div className="cc-bar cc-conversation-header">
                            <h3>{openedEmail.subject || '(No subject)'}</h3>
                            <div className="cc-reply-actions" aria-label="Email reply actions">
                                <button type="button" className="cc-button cc-primary" disabled={busy || !directory.channels.email} onClick={() => replyToInbound(openedEmail, false)}>Reply</button>
                                <button type="button" className="cc-button" disabled={busy || !directory.channels.email} onClick={() => replyToInbound(openedEmail, true)}>Reply all</button>
                                <button type="button" className="cc-button" onClick={() => setOpenedEmail(null)}>Back to conversations</button>
                            </div>
                        </div>
                        {!directory.channels.email && <p role="status">Email sending is unavailable. Check the platform email provider configuration.</p>}
                        <p>From {openedEmail.sender}</p><small>{readableDate(openedEmail.received_at)}</small>
                        <p className="cc-body">{openedEmail.body_text ?? 'A plain-text version is unavailable.'}</p>
                        {openedEmail.attachments?.map(file => <button type="button" className="cc-button" key={file.id}
                            disabled={busy} onClick={() => downloadInboundPdf(openedEmail.provider_id, file.id)}>
                            Download {file.filename}
                        </button>)}
                        {!!openedEmail.skipped_attachments && <small>{openedEmail.skipped_attachments} attachment(s) were not imported under the attachment safety limits.</small>}
                        {openedEmail.thread && openedEmail.thread.length > 1 && <section className="cc-stack" aria-label="Email conversation">
                            <h4>In this conversation</h4>
                            {openedEmail.thread.map(row => <button type="button" className="cc-thread-row" key={row.provider_id}
                                disabled={busy} aria-current={row.provider_id === openedEmail.provider_id ? 'true' : undefined}
                                onClick={() => readIncoming(row.provider_id)}>
                                <strong>{row.subject || '(No subject)'}</strong>
                                <small>{row.sender} · {readableDate(row.received_at)}</small>
                            </button>)}
                        </section>}
                        {openedEmail.sent_replies?.map(message => <section key={message.id} className="cc-card">
                            <strong>Reply sent to {message.recipient}</strong><small>{readableDate(message.sent_at)}</small>
                            <p className="cc-body">{message.body}</p>
                        </section>)}
                    </article>}
                    {!contactId && !openedEmail && <p className="cc-empty">Select a conversation to view its history.</p>}
            {contactId && whatsappThread.length > 0 && inboxFolder === 'inbox' && inboxChannel !== 'email' && <section className="cc-stack">
                <div className="cc-bar cc-conversation-header"><h3>WhatsApp conversation</h3>
                    <button type="button" className="cc-button cc-primary"
                        disabled={busy || (threadWindowOpen ? !directory.whatsappReplyAvailable : !directory.channels.whatsapp)}
                        onClick={replyToWhatsApp}>Reply on WhatsApp</button>
                </div>
                {!directory.whatsappReplyAvailable && <p role="status">The platform WhatsApp sender is unavailable.</p>}
                {directory.whatsappReplyAvailable && !threadWindowOpen && !directory.channels.whatsapp &&
                    <p role="status">The reply window is closed and no approved platform template is available.</p>}
                <p className="cc-status" role="status">{threadWindowOpen && threadWindow
                    ? 'Reply window open until ' + readableDate(threadWindow)
                    : 'Reply window closed · Approved template required'}</p>
                <ol className="cc-whatsapp-thread">{whatsappThread.map(item => <li key={item.id} data-direction={item.incoming ? 'in' : 'out'}>
                    <p className="cc-body">{item.body}</p>
                    <small>{item.incoming ? 'Received' : statusLabel(item.status)} · {readableDate(item.time)}</small>
                </li>)}</ol>
            </section>}
            {contactId && inboxFolder === 'inbox' && history.replies.filter(reply => reply.channel !== 'whatsapp' && (inboxChannel === 'all' || reply.channel === inboxChannel)).map(reply => <article className="cc-card" key={reply.provider_id}>
                <small>{channelNames[reply.channel]} · {readableDate(reply.created_at)}</small><p className="cc-body">{reply.body}</p>
            </article>)}
            {contactId && (whatsappThread.length && inboxFolder === 'inbox' && inboxChannel !== 'email'
                ? <details className="cc-stack"><summary>Delivery and audit history</summary>{renderHistory(visibleHistory)}</details>
                : renderHistory(visibleHistory))}
                </section>
            </div>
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
                <InternationalTelephoneInput label="Mobile number" name="phone" fieldClassName="cc-input" disabled={busy} />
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
        {overlay === 'compose' && <Modal compact title={channel === 'whatsapp' ? 'New WhatsApp' : 'New email'} description="TournamentHQ Customer Services" busy={busy} onClose={() => {
            if (discard) { setDiscard(false); return }
            if (!sendReview.length && (composerDirty || subject || body || files.length || libraryId || providerTemplate)) setDiscard(true)
            else setOverlay(null)
        }}>
            {discard ? <div className="cc-modal-content"><div className="cc-modal-body"><p role="alert">Discard your unsaved changes?</p></div><footer>
                <button autoFocus type="button" className="cc-button" onClick={() => { setDiscard(false); requestAnimationFrame(() => document.getElementById('platform-composer-to')?.focus()) }}>Keep editing</button>
                <button type="button" className="cc-button cc-primary" onClick={() => setOverlay(null)}>Discard changes</button>
            </footer></div> : null}{sendReview.length ? <div className="cc-modal-content"><div className="cc-modal-body cc-stack">
                <p>Confirm the recipients and details below.</p>
                {sendReview.map(item => <article className="cc-card" key={item.id}>
                    <p>To {item.recipient}</p>
                    {!!item.cc.length && <p>CC {item.cc.join(', ')}</p>}
                    {!!item.bcc?.length && <p>BCC {item.bcc.join(', ')}</p>}
                    {!!item.document_names.length && <p>Attachments {item.document_names.join(', ')}</p>}
                </article>)}
            </div><footer>
                <button autoFocus type="button" className="cc-button" onClick={() => setOverlay(null)}>Keep draft</button>
                <button type="button" className="cc-button cc-primary" disabled={busy} onClick={() => processMessages(sendReview, 'send')}>Confirm Send {channelNames[channel]}</button>
            </footer></div> : <form hidden={discard} className="cc-modal-content" onSubmit={saveDraft} onChange={() => setComposerDirty(true)}>
                <div className="cc-modal-body cc-stack"><fieldset className="cc-form-grid" disabled={busy}>
                    <div className="cc-compose-row cc-wide"><span>From</span>
                        <strong>{channel === 'email' ? directory.senderEmail || 'TournamentHQ Customer Services' : 'TournamentHQ Customer Services'}</strong>
                    </div>
                    <div className="cc-compose-row cc-wide">
                        {channel === 'email' ? <>
                            <label htmlFor="platform-composer-to">To</label>
                            <input id="platform-composer-to" autoFocus name="to" value={initialAddress} onChange={event => setInitialAddress(event.target.value)}
                                type="email" multiple list="platform-recipient-suggestions"
                                placeholder="Enter email address or search contacts" maxLength={5100} />
                        </> : <InternationalTelephoneInput key={channel} label="To" name="to" value={initialAddress}
                            list="platform-recipient-suggestions" fieldClassName="cc-input"
                            onChange={value => { setInitialAddress(value); setMissingWhatsApp(false); setWindowError('') }} />}
                        {channel === 'email' && <div className="cc-copy-toggles">
                            <button type="button" aria-pressed={copy.cc} onClick={() => setCopy(current => ({ ...current, cc: !current.cc }))}>Cc</button>
                            <button type="button" aria-pressed={copy.bcc} onClick={() => setCopy(current => ({ ...current, bcc: !current.bcc }))}>Bcc</button>
                        </div>}
                        <datalist id="platform-recipient-suggestions">
                            {directory.contacts.filter(item => addressFor(item, channel)).map(item =>
                                <option key={item.id} value={addressFor(item, channel)!} label={item.name} />)}
                        </datalist>
                    </div>
                    {channel === 'email' && copy.cc && <label className="cc-compose-row cc-wide"><span>Cc</span><input name="cc" type="email" multiple defaultValue={initialCc} /></label>}
                    {channel === 'email' && copy.bcc && <label className="cc-compose-row cc-wide"><span>Bcc</span><input name="bcc" type="email" multiple /></label>}
                    {!!selected.length && <ul className="cc-wide cc-recipients" aria-label="Selected contacts">{selected.map(item => <li key={item.id}>
                        {item.name} · {addressFor(item, channel) ?? 'Missing address'}
                        <button type="button" className="cc-icon" aria-label={'Remove ' + item.name} onClick={() => {
                            if (item.id === startingId) setStartingId('')
                            setExtras(items => items.filter(id => id !== item.id))
                            setComposerDirty(true)
                        }}><X size={14} /></button>
                    </li>)}</ul>}
                    <label className="cc-wide cc-compose-row"><span>{channel === 'email' ? 'Subject' : 'Title'}</span><input value={subject} onChange={event => setSubject(event.target.value)} required maxLength={200} /></label>
                    {channel === 'whatsapp' && <div className="cc-wide cc-whatsapp-window">
                        <p role="status">{windowError || (checkingWindow ? 'Checking reply window…' : windowOpen && windowExpiry
                            ? 'Reply window open until ' + readableDate(windowExpiry)
                            : 'A free-form reply requires an open customer service window. Choose an approved template.')}</p>
                        {windowOpen && <label className="cc-compose-check"><input type="checkbox" checked={preferTemplate} onChange={event => {
                            setPreferTemplate(event.target.checked); setFiles([]); setLibraryId('')
                        }} /> Use an approved template instead</label>}
                    </div>}
                    {channel === 'whatsapp' && !replyMode ? <label className="cc-wide">Approved WhatsApp template<select aria-label="Approved WhatsApp template" required value={providerTemplate} onChange={event => setProviderTemplate(event.target.value)}>
                        <option value="">Choose an approved template</option>
                        {Object.entries(directory.approved).map(([key, item]) => <option key={key} value={key}>{key}{item.document ? ' (document)' : ''}</option>)}
                    </select>{directory.approved[providerTemplate]?.preview && <small className="cc-body">{directory.approved[providerTemplate].preview}</small>}</label> : <label className="cc-wide cc-compose-message"><span className="cc-visually-hidden">Message</span><textarea aria-label="Message" placeholder="Write your message…" value={body} onChange={event => setBody(event.target.value)} required rows={6} maxLength={replyMode ? 4096 : channel === 'sms' ? 1000 : 20000} /></label>}
                    {!replyMode && <>
                        <input ref={attachmentInput} hidden aria-label="Attach documents" type="file" multiple={channel === 'email'} accept={channel === 'whatsapp' ? '.pdf' : '.pdf,.docx'} onChange={event => {
                            setFiles(Array.from(event.target.files ?? []))
                            event.target.value = ''
                            setComposerDirty(true)
                        }} />
                        {files.map((file, index) => <div className="cc-wide cc-attachment" key={file.name + index}>
                            <FileText size={18} /><div><strong>{file.name}</strong><small>Attachment</small></div>
                            <button className="cc-icon" type="button" aria-label={'Remove ' + file.name} onClick={() => setFiles(items => items.filter((_, position) => position !== index))}><X size={16} /></button>
                        </div>)}
                    </>}
                    {channel !== 'sms' && <label className="cc-wide cc-compose-check"><input type="checkbox" name="save_recipients" /> Save recipient to contacts</label>}
                    {channel === 'email' && <p className="cc-wide">For individual service correspondence and requested information. Recipient opt-outs still apply.</p>}
                    {channel === 'whatsapp' && missingWhatsApp && <label className="cc-wide">
                        WhatsApp opt-in evidence<input name="permission_evidence" maxLength={500} placeholder="How and when the recipient opted in" />
                    </label>}
                    <details className="cc-wide cc-compose-options"><summary>Templates and more options</summary>
                        <div className="cc-form-grid">
                            {!replyMode && <label>Library document<select name="library" value={libraryId} onChange={event => setLibraryId(event.target.value)}><option value="">None</option>
                                {directory.library.map(item => <option key={item.id} value={item.id}>{item.filename}</option>)}
                            </select></label>}
                            <label>Message template<select defaultValue="" onChange={event => {
                                const template = directory.templates.find(item => item.id === event.target.value)
                                if (template) { setPreferTemplate(Boolean(template.provider_template)); setSubject(template.subject); setBody(template.body); setProviderTemplate(template.provider_template ?? '') }
                            }}><option value="">Choose a template</option>
                                {directory.templates.filter(item => item.channel === channel).map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
                            </select></label>
                        </div>
                    </details>
                </fieldset>
                {notice && <p role="status" className="cc-notice">{notice}</p>}
                {templateName !== null && <div className="cc-template-name">
                    <label>Template name<input autoFocus value={templateName} onChange={event => setTemplateName(event.target.value)} maxLength={120} /></label>
                    <button type="button" className="cc-button" onClick={() => setTemplateName(null)}>Cancel</button>
                    <button type="button" className="cc-button" disabled={busy || !templateName.trim()} onClick={() => void run(async () => {
                        await call('add_template', { name: templateName.trim(), subject, body: body || 'Approved WhatsApp template', channel, provider_template: providerTemplate })
                        await reloadDirectory()
                        setTemplateName(null)
                        setNotice('Template saved.')
                    })}>Save template</button>
                </div>}
                </div><footer>
                    <button type="submit" value="send" className="cc-button cc-primary" disabled={busy || Boolean(checkingWindow) || !selectedChannelReady}><Send size={16} /> Send {channel === 'email' ? 'email' : channelNames[channel]}</button>
                    {!replyMode && <button type="button" className="cc-compose-tool" aria-label="Attach documents" title="Attach documents" disabled={busy} onClick={() => attachmentInput.current?.click()}><Paperclip size={18} /></button>}
                    <button type="button" className="cc-button" disabled={busy || replyMode || !subject.trim() || !(channel === 'whatsapp' ? providerTemplate : body.trim())}
                        onClick={() => setTemplateName('')}>Save as template</button>
                    <button type="submit" value="draft" className="cc-compose-tool cc-save-draft" disabled={busy}>Save draft</button>
                    <button type="button" className="cc-compose-tool cc-discard-draft" aria-label="Discard draft" title="Discard draft" disabled={busy} onClick={() => setDiscard(true)}><Trash2 size={18} /></button>
                </footer>
            </form>}
        </Modal>}
        {confirmAction && <Modal compact title={confirmAction.label} description="Platform Communications" busy={busy} onClose={() => setConfirmAction(null)}>
            <form className="cc-modal-content" onSubmit={event => {
                event.preventDefault()
                const value = String(new FormData(event.currentTarget).get('evidence') ?? '').trim()
                if (confirmAction.evidence && !value) return
                confirmAction.apply(value)
                setConfirmAction(null)
            }}>
                {confirmAction.evidence && <div className="cc-modal-body"><label>Permission evidence<input name="evidence" autoFocus required maxLength={500} /></label></div>}
                <footer><button type="button" className="cc-button" onClick={() => setConfirmAction(null)}>Back</button>
                    <button type="submit" className="cc-button cc-primary">Confirm</button></footer>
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
                <button type="button" className="cc-button cc-primary" disabled={busy || !review.length || !review.every(item => item.whatsapp_reply ? directory.whatsappReplyAvailable : directory.channels[item.channel])}
                    onClick={() => processMessages(review, 'send')}>Confirm send</button>
            </footer></div>
        </Modal>}
    </section>
}
