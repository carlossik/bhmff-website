import { InternationalTelephoneInput } from '../../common/InternationalTelephoneInput'
import { hasInternationalTelephoneShape } from '../../../../supabase/functions/_shared/internationalTelephone'
import { useEffect, useState } from 'react'
import { Archive, CircleAlert, FileText, Inbox as InboxIcon, MailPlus, Send, Clock3, Trash2 } from 'lucide-react'
import { supabase } from '../../../lib/supabaseClient'
import { communicationsService } from '../../../services/communicationsService'
import { MailboxActions, useMailboxFolders } from './MailboxActions'

type Inbox = {
    connected: boolean
    sharedInboundOnly?: boolean
    inbound: { provider_message_id: string; sender_phone: string; body: string; created_at: string; media_type?: string | null; provider_received_at?: string | null }[]
    outbound: { id: string; status: string; queued_at: string;
        communication_recipients: { recipient_name: string; phone_e164: string | null; whatsapp_e164: string | null }
        communication_messages: { body_template: string }
    }[]
}
type Message = { id: string; phone: string; name?: string; body: string; at: string; incoming: boolean; status?: string; mediaType?: string | null; providerAt?: string | null }
const kind = 'communications.club.whatsapp.received'
const folders = [
    { name: 'Inbox', icon: InboxIcon }, { name: 'Sent', icon: Send }, { name: 'Outbox', icon: Clock3 },
    { name: 'Drafts', icon: FileText }, { name: 'Failed', icon: CircleAlert }, { name: 'Archive', icon: Archive },
    { name: 'Trash', icon: Trash2 },
] as const
type Folder = typeof folders[number]['name']
function matchesFolder(message: Message, folder: Folder) {
    if (folder === 'Inbox') return true
    if (message.incoming) return false
    if (folder === 'Outbox') return ['queued', 'delivery_delayed'].includes(message.status ?? '')
    if (folder === 'Failed') return ['failed', 'bounced', 'complained', 'skipped'].includes(message.status ?? '')
    return folder === 'Sent' && ['accepted', 'sent', 'delivered', 'read'].includes(message.status ?? '')
}

export function ClubWhatsAppInbox({ organisationId, revision, sourceKey, prepareReply: openComposer }: {
    organisationId: string; revision: number; sourceKey?: string; prepareReply?: (phone: string, name?: string) => void
}) {
    const [inbox, setInbox] = useState<Inbox | null>(null)
    const prepareReply = inbox?.sharedInboundOnly ? undefined : openComposer
    const [selected, setSelected] = useState('')
    const [folder, setFolder] = useState<Folder>('Inbox')
    const [composing, setComposing] = useState(false)
    const [newPhone, setNewPhone] = useState('')
    const [search, setSearch] = useState('')
    const [onlyUnread, setOnlyUnread] = useState(false)
    const [checked, setChecked] = useState<string[]>([])
    const [unread, setUnread] = useState<Set<string>>(new Set())
    const [error, setError] = useState('')
    const [refresh, setRefresh] = useState(0)
    const [downloading, setDownloading] = useState<string>()
    const [draft, setDraft] = useState('')
    const [attachment, setAttachment] = useState<File>()
    const [sending, setSending] = useState(false)
    const [clock, setClock] = useState(Date.now)

    useEffect(() => {
        let active = true
        setError('')
        void Promise.all([
            communicationsService.whatsAppAction<Inbox>(organisationId, 'whatsapp_club_inbox'),
            supabase.from('admin_notifications').select('source_key').eq('organisation_id', organisationId)
                .eq('scope', 'club').eq('kind', kind).is('read_at', null),
        ]).then(([result, notifications]) => {
            if (notifications.error) throw notifications.error
            if (!active) return
            setInbox(result)
            setUnread(new Set((notifications.data ?? []).map(row => row.source_key)))
            const target = result.inbound.find(row => row.provider_message_id === sourceKey)
            if (target) { setFolder('Inbox'); setSelected(target.sender_phone) }
        }).catch(() => { if (active) setError('Could not load WhatsApp conversations. Refresh to retry.') })
        return () => { active = false }
    }, [organisationId, revision, refresh, sourceKey])

    async function downloadAttachment(messageId: string) {
        setDownloading(messageId)
        setError('')
        try {
            const { data, error: downloadError, response } = await supabase.functions.invoke<Blob>('communications', {
                body: { action: 'whatsapp_club_media', organisationId, messageId },
            })
            if (downloadError || !(data instanceof Blob)) throw new Error('Download failed')
            const url = URL.createObjectURL(data)
            const link = document.createElement('a')
            const filename = response?.headers.get('Content-Disposition')?.match(/filename="([a-z.-]+)"/)?.[1]
            link.href = url
            link.download = filename ?? 'whatsapp-attachment'
            link.click()
            window.setTimeout(() => URL.revokeObjectURL(url), 1000)
        } catch {
            setError('Could not download this WhatsApp attachment. It may have expired or exceeded the download limit.')
        } finally {
            setDownloading(undefined)
        }
    }

    const messages: Message[] = (inbox?.inbound ?? []).map(row => ({
        id: row.provider_message_id, phone: row.sender_phone, body: row.body, at: row.created_at, incoming: true, mediaType: row.media_type, providerAt: row.provider_received_at,
    }))
    for (const row of inbox?.outbound ?? []) {
        const recipient = row.communication_recipients
        const phone = recipient?.whatsapp_e164 || recipient?.phone_e164
        if (phone) messages.push({ id: row.id, phone, name: recipient.recipient_name,
            body: row.communication_messages?.body_template ?? '', at: row.queued_at, incoming: false, status: row.status })
    }
    messages.sort((a, b) => b.at.localeCompare(a.at))
    const messageKey = (item: Message) => (item.incoming ? 'inbound:' : 'delivery:') + item.id
    const mailbox = useMailboxFolders(organisationId,'whatsapp',messages.map(messageKey))
    const managementFolder = folder === 'Archive' ? 'archive' : folder === 'Trash' ? 'trash' : 'active'
    const threads = new Map<string, Message[]>()
    for (const item of messages) {
        if (!mailbox.ready || (mailbox.folders[messageKey(item)] ?? 'active') !== managementFolder
            || (managementFolder==='active' && !matchesFolder(item,folder))) continue
        const existing = threads.get(item.phone)
        if (existing) existing.push(item)
        else threads.set(item.phone, [item])
    }
    const visibleThreads = [...threads].filter(([phone, items]) => {
        const query = search.trim().toLowerCase()
        return (folder !== 'Inbox' || !onlyUnread || items.some(item => item.incoming && unread.has(item.id))) &&
            (!query || phone.includes(query) || items.some(item => item.name?.toLowerCase().includes(query) || item.body.toLowerCase().includes(query)))
    })
    const visibleKeys=visibleThreads.flatMap(([,items])=>items.map(messageKey))
    const selectedKeys=visibleKeys.filter(key=>checked.includes(key))
    const conversation = threads.get(selected)
    const contact = conversation?.find(item => item.name)?.name

    const lastInbound = managementFolder==='active' ? messages.filter(item => item.phone===selected && item.incoming && item.providerAt
        && (mailbox.folders[messageKey(item)] ?? 'active')==='active')
        .sort((a, b) => Date.parse(b.providerAt!) - Date.parse(a.providerAt!))[0]
        : undefined
    const deadline = lastInbound?.providerAt ? Date.parse(lastInbound.providerAt) + 86400000 : 0
    const remainingMinutes = Math.ceil(Math.max(0, deadline - clock) / 60000)
    useEffect(() => {
        setClock(Date.now())
        if (!deadline || deadline <= Date.now()) return
        const timer = window.setInterval(() => {
            setClock(Date.now())
            if (Date.now() >= deadline) window.clearInterval(timer)
        }, 1000)
        return () => window.clearInterval(timer)
    }, [deadline])
    useEffect(() => { setDraft(''); setAttachment(undefined) }, [organisationId, selected])

    async function reply() {
        if (!lastInbound || !prepareReply || sending || Date.now() >= deadline || (!draft.trim() && !attachment)) return
        setSending(true)
        setError('')
        try {
            let fileData
            if (attachment) {
                const bytes = new Uint8Array(await attachment.arrayBuffer())
                let binary = ''
                for (let i = 0; i < bytes.length; i += 8192) {
                    binary += String.fromCharCode(...bytes.subarray(i, i + 8192))
                }
                fileData = { mime: attachment.type, data: btoa(binary) }
            }
            const result = await communicationsService.whatsAppAction<{ accepted: number }>(organisationId, 'whatsapp_club_reply', {
                messageId: lastInbound.id, text: draft.trim(), attachment: fileData,
            })
            setRefresh(value => value + 1)
            if (!result.accepted) throw new Error('The reply was not accepted. Check message history before retrying.')
            setDraft('')
            setAttachment(undefined)
        } catch (caught) {
            setError(caught instanceof Error ? caught.message : 'Unable to send the WhatsApp reply.')
        } finally {
            setSending(false)
        }
    }

    async function mark(items: Message[], read: boolean) {
        const keys = items.filter(item => item.incoming && unread.has(item.id) === read).map(item => item.id)
        if (!keys.length) return
        const { error } = await supabase.from('admin_notifications').update({ read_at: read ? new Date().toISOString() : null })
            .eq('organisation_id', organisationId).eq('scope', 'club').eq('kind', kind).in('source_key', keys)
        if (error) { setError('Could not update the unread status.'); return }
        setUnread(old => {
            const next = new Set(old)
            for (const key of keys) {
                if (read) next.delete(key)
                else next.add(key)
            }
            return next
        })
    }

    return <section id="club-whatsapp-inbox" className="scroll-mt-28 min-w-0 rounded-2xl border border-white/10 bg-[#08120c] p-3 sm:p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-xl font-bold text-white">WhatsApp</h2>
            {prepareReply && <button type="button" className="rounded-lg bg-lime-400 px-3 py-2 text-sm font-bold text-[#142008]" onClick={() => setComposing(value => !value)}>New message</button>}
            <button type="button" className="text-sm font-bold text-lime-300" onClick={() => setRefresh(value => value + 1)}>Refresh inbox</button>
        </div>
        {inbox?.sharedInboundOnly && <p role="status" className="mt-2 text-sm text-slate-300">This inbox can receive shared-sender replies. Sending from this inbox is unavailable.</p>}
        {composing && prepareReply && <form className="mt-3 flex flex-wrap items-end gap-2 rounded-xl border border-white/10 p-3"
            onSubmit={event => { event.preventDefault(); if (hasInternationalTelephoneShape(newPhone.trim())) { prepareReply(newPhone.trim()); setComposing(false); setNewPhone('') } }}>
            <div className="min-w-0 flex-1 text-sm"><InternationalTelephoneInput label="WhatsApp number" required
                value={newPhone} onChange={setNewPhone} fieldClassName="mt-1 block rounded-lg border border-white/20 bg-[#142019] p-2" /></div>
            <button type="submit" disabled={!hasInternationalTelephoneShape(newPhone.trim())}
                className="rounded-lg bg-lime-400 px-3 py-2 text-sm font-bold text-[#142008] disabled:opacity-50">Choose approved template</button>
        </form>}
        <div className="mt-3 grid min-w-0 gap-3 lg:grid-cols-[9rem_minmax(0,1fr)]">
        <nav aria-label="WhatsApp folders" className="flex flex-wrap gap-1 lg:flex-col">
            {folders.map(({ name, icon: Icon }) => <button key={name} type="button" aria-pressed={folder === name}
                onClick={() => { setFolder(name); setSelected(''); setSearch(''); setOnlyUnread(false); setChecked([]) }}
                className="flex items-center gap-2 rounded-lg px-3 py-2 text-left text-sm text-white hover:bg-white/5 aria-pressed:bg-[#203d24] aria-pressed:text-lime-200">
                <Icon className="h-4 w-4 shrink-0" /> {name}
                {name === 'Inbox' && unread.size > 0 && <span className="ml-auto rounded-full bg-lime-400 px-1.5 text-xs font-bold text-[#142008]">{unread.size}</span>}
            </button>)}
        </nav>
        <div className="min-w-0">
        {error && <p role="alert" className="mt-2 text-red-200">{error}</p>}
        {!inbox && !error && <p role="status" className="mt-2">Loading conversations…</p>}
        {inbox && !inbox.connected && <p className="mt-2">Connect the club WhatsApp account to view its conversations.</p>}
        {inbox?.connected && !threads.size && <p className="mt-2">No WhatsApp conversations yet.</p>}
        {folder === 'Drafts' ? <p className="rounded-xl border border-white/10 p-4 text-sm text-slate-300">
            Saving WhatsApp drafts is not available yet.
        </p> : inbox?.connected && <div className="grid min-w-0 gap-3 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)]">
                        <div className="min-w-0 rounded-xl border border-white/10 bg-[#102017] p-3">
                <div className="mb-3 grid gap-2">
                    <input type="search" aria-label="Search WhatsApp conversations" placeholder="Search conversations…"
                        value={search} onChange={event => {setSearch(event.target.value);setChecked([])}} className="w-full rounded-lg border border-white/20 bg-[#142019] p-2 text-sm" />
                    {folder === 'Inbox' && <label className="flex gap-2 text-sm"><input type="checkbox" checked={onlyUnread}
                        onChange={event => setOnlyUnread(event.target.checked)} /> Unread only</label>}
                </div>
                {mailbox.status && <p role="status">{mailbox.status}</p>}
                {mailbox.ready && <div className="mb-3 space-y-2">
                    <label className="flex items-center gap-2 text-sm"><input type="checkbox"
                        className="accent-[var(--thq-admin-accent)]" disabled={!visibleKeys.length || mailbox.busy}
                        checked={visibleKeys.length>0 && selectedKeys.length===visibleKeys.length}
                        onChange={event=>setChecked(event.target.checked ? visibleKeys : [])} /> Select all visible messages</label>
                    <MailboxActions folder={managementFolder} items={selectedKeys} busy={mailbox.busy} allowEmptyTrash
                        move={async (...args)=>{const changed=await mailbox.move(...args);if(changed)setChecked([]);return changed}} />
                </div>}
                {!visibleThreads.length && <p className="text-sm text-slate-300">No matching conversations.</p>}
                <ul className="max-h-[28rem] space-y-1 overflow-y-auto">{visibleThreads.map(([phone, items]) => {
                const count = items.filter(item => item.incoming && unread.has(item.id)).length
                const latest = items[0]
                return <li key={phone}><button type="button" aria-pressed={selected === phone}
                    className="w-full break-words rounded-lg border border-white/10 p-2 text-left aria-pressed:border-lime-500"
                    onClick={() => { setSelected(phone); void mark(items, true) }}>
                    <span className="flex flex-wrap items-center justify-between gap-x-2">
                        <strong>{items.find(item => item.name)?.name || phone}</strong>
                        <time dateTime={latest.at} className="text-xs text-slate-300">{new Date(latest.at).toLocaleString('en-GB', { dateStyle: 'short', timeStyle: 'short' })}</time>
                    </span>
                    <span className="mt-1 flex items-center gap-2">
                        <span className="min-w-0 flex-1 truncate text-sm text-slate-300">{latest.body || (latest.mediaType ? 'WhatsApp attachment' : '')}</span>
                        {count > 0 && <span className="shrink-0 rounded-full bg-lime-400 px-2 py-0.5 text-xs font-bold text-[#142008]">{count} unread</span>}
                    </span>
                </button></li>
            })}</ul>
            </div>
            {conversation ? <div className="min-w-0 space-y-3 rounded-xl border border-white/10 bg-[#0d1b13] p-4">
                <header className="flex flex-wrap items-start justify-between gap-2">
                    <h3 className="font-bold">{contact ? `${contact} · ` : ''}{selected}</h3>
                    <div className="flex gap-3 text-xs text-lime-300">
                        <button type="button" onClick={() => void mark(conversation, true)}>Mark read</button>
                        <button type="button" onClick={() => void mark(conversation, false)}>Mark unread</button>
                    </div>
                </header>
                <ol className="max-h-[30rem] space-y-3 overflow-y-auto pr-2">{[...conversation].reverse().map(message => <li key={messageKey(message)} className={`max-w-[88%] rounded-2xl p-3 ${message.incoming ? 'bg-white/10' : 'ml-auto bg-[#23402a]'}`}>
                    <label className="flex items-center gap-2 text-xs"><input type="checkbox" className="accent-[var(--thq-admin-accent)]"
                        checked={checked.includes(messageKey(message))} disabled={mailbox.busy}
                        onChange={event=>setChecked(current=>event.target.checked ? [...current,messageKey(message)] :
                            current.filter(id=>id!==messageKey(message)))} /> Select message</label>
                    <p className="text-xs text-slate-300">{message.incoming ? 'Incoming' : 'Outgoing'} · {new Date(message.at).toLocaleString('en-GB')}
                        {message.status ? ` · ${message.status}` : ''}</p>
                    {message.body && <p className="whitespace-pre-wrap break-words">{message.body}</p>}
                    {message.mediaType && <button type="button" disabled={Boolean(downloading)}
                        onClick={() => void downloadAttachment(message.id)} className="mt-2 text-sm font-bold text-lime-300 underline">
                        {downloading === message.id ? 'Downloading…' : `Download ${message.mediaType === 'audio' ? 'audio or voice message' : message.mediaType}`}
                    </button>}
                    <MailboxActions folder={managementFolder} items={[messageKey(message)]} busy={mailbox.busy} move={mailbox.move} />
                </li>)}</ol>
                <p className="text-xs text-slate-300">{remainingMinutes
                    ? `Customer service window: ${Math.floor(remainingMinutes / 60)}h ${remainingMinutes % 60}m remaining`
                    : 'The customer service window is closed or unverified. Use an approved template.'}</p>
                {remainingMinutes > 0 && prepareReply && <form className="space-y-2" onSubmit={event => { event.preventDefault(); void reply() }}>
                    <label className="block text-sm font-medium">Reply to this conversation
                        <textarea value={draft} onChange={event => setDraft(event.target.value)} maxLength={attachment ? 1024 : 4096} rows={2}
                            className="mt-1 w-full rounded-lg border border-white/15 bg-[#102017] p-2 text-sm" disabled={sending} />
                    </label>
                    <label className="block text-sm text-slate-300">Attach an image or PDF (up to 1 MB)
                        <input type="file" accept="image/jpeg,image/png,application/pdf" disabled={sending}
                            className="mt-1 block w-full text-sm"
                            onChange={event => {
                                const file = event.target.files?.[0]
                                event.target.value = ''
                                if (!file) return
                                if (!['image/jpeg', 'image/png', 'application/pdf'].includes(file.type) || file.size > 1048576 || !file.size) {
                                    setError('Choose a JPEG, PNG or PDF of at most 1 MB.')
                                    return
                                }
                                setError('')
                                setAttachment(file)
                            }} />
                    </label>
                    {attachment && <div className="flex flex-wrap items-center gap-2 text-sm">
                        <span className="break-all">{attachment.name}</span>
                        <button type="button" disabled={sending} onClick={() => setAttachment(undefined)} className="text-lime-300 underline">Remove</button>
                    </div>}
                    <button type="submit" disabled={sending || (!draft.trim() && !attachment) || Boolean(attachment && draft.trim().length > 1024)} className="rounded-lg bg-lime-400 px-3 py-2 text-sm font-bold text-[#142008] disabled:opacity-50">
                        {sending ? 'Sending…' : 'Send reply'}
                    </button>
                </form>}
                {prepareReply ? <button type="button" onClick={() => prepareReply(selected, contact)}
                    className="rounded-lg bg-lime-400 px-3 py-2 text-sm font-bold text-[#142008]">Reply with approved template</button>
                    : <p className="text-xs text-slate-300">WhatsApp sending is paused or still requires activation.</p>}
            </div> : <p>Select a conversation.</p>}
        </div>}
        </div>
        </div>
    </section>
}
