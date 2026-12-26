import { useEffect, useState } from 'react'
import { supabase } from '../../../lib/supabaseClient'

type ReceivedEmail = {
    id: string
    thread_id: string
    sender: string
    subject: string
    body_text: string | null
    received_at: string
    attachment_count: number
    unread: boolean
}

export function ClubReceivedEmail({ organisationId, archived }: { organisationId: string; archived: boolean }) {
    const [mail, setMail] = useState<ReceivedEmail[]>([])
    const [address, setAddress] = useState<string | null>(null)
    const [error, setError] = useState('')
    const [loading, setLoading] = useState(true)
    const [selected, setSelected] = useState('')
    const [search, setSearch] = useState('')
    const [revision, refresh] = useState(0)
    const [updating, setUpdating] = useState(false)

    useEffect(() => {
        let current = true
        async function load() {
            setLoading(true)
            setError('')
            const mailbox = await supabase.rpc('get_club_email_address', { p_org: organisationId })
            if (!current) return
            if (mailbox.error || !mailbox.data) {
                setAddress(null)
                setMail([])
                setLoading(false)
                if (mailbox.error && mailbox.error.code !== 'PGRST202') setError('Could not check email availability.')
                return
            }
            setAddress(mailbox.data)
            const messages = await supabase.rpc('list_club_inbound_email', { p_org: organisationId, p_archived: archived })
            if (!current) return
            setMail(messages.data ?? [])
            if (messages.error) setError('Could not load club email.')
            setLoading(false)
        }
        void load()
        return () => { current = false }
    }, [organisationId, archived, revision])

    async function update(threadId: string, action: 'read' | 'archive' | 'restore') {
        setUpdating(true)
        setError('')
        const result = await supabase.rpc('update_club_email_thread', {
            p_org: organisationId, p_thread: threadId, p_action: action,
        })
        setUpdating(false)
        if (result.error) {
            setError('Could not update this conversation.')
            return
        }
        if (action === 'read') {
            setMail(messages => messages.map(message => message.thread_id === threadId ? { ...message, unread: false } : message))
        } else {
            setSelected('')
            setMail(messages => messages.filter(message => message.thread_id !== threadId))
        }
    }

    const term = search.trim().toLowerCase()
    const conversations = new Map<string, ReceivedEmail>()
    for (const message of mail) {
        if (!conversations.has(message.thread_id) && [message.sender, message.subject, message.body_text]
            .some(value => value?.toLowerCase().includes(term))) conversations.set(message.thread_id, message)
    }
    const thread = mail.filter(message => message.thread_id === selected).reverse()

    return <section aria-label={archived ? 'Archived email' : 'Club inbox'} className="min-w-0 space-y-3">
        <h4 className="font-bold text-white">{archived ? 'Archive' : 'Inbox'}</h4>
        {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
        {loading ? <p role="status">Loading club email…</p> : !address ? <p className="text-sm text-slate-300">
            {archived ? 'Email archive is not yet available for this club.' : 'Inbox receiving is not yet configured for this club.'}
        </p> : <>
            {!archived && <p className="break-all text-sm text-slate-300">{address}</p>}
            <div className="flex gap-2">
                <input type="search" aria-label="Search received email" placeholder="Search emails…" value={search}
                    onChange={event => setSearch(event.target.value)} className="min-w-0 flex-1 rounded-lg border border-white/15 bg-[#142019] p-2" />
                <button type="button" onClick={() => refresh(value => value + 1)}>Refresh</button>
            </div>
            <div className="grid min-w-0 divide-y divide-white/10 rounded-xl border border-white/10 xl:grid-cols-2 xl:divide-x xl:divide-y-0">
                <ul className="divide-y divide-white/10">
                    {[...conversations.values()].map(message => <li key={message.thread_id}>
                        <button type="button" aria-pressed={selected === message.thread_id} disabled={updating}
                            onClick={() => {
                                setSelected(message.thread_id)
                                if (mail.some(item => item.thread_id === message.thread_id && item.unread)) void update(message.thread_id, 'read')
                            }} className="block w-full break-words px-4 py-3 text-left hover:bg-white/5 aria-pressed:bg-[#203d24]">
                            <strong>{message.subject || '(No subject)'}</strong>
                            <span className="block text-sm text-slate-300">{message.sender}</span>
                            {mail.some(item => item.thread_id === message.thread_id && item.unread) && <span className="text-xs text-lime-300">Unread</span>}
                        </button>
                    </li>)}
                    {!conversations.size && <li className="p-4 text-sm text-slate-300">No conversations match this view.</li>}
                </ul>
                <section aria-label="Conversation" className="min-w-0 space-y-4 p-4">
                    {!thread.length && <p className="text-sm text-slate-300">Select a conversation to read it.</p>}
                    {!!thread.length && <button type="button" disabled={updating}
                        onClick={() => void update(selected, archived ? 'restore' : 'archive')} className="rounded border border-white/15 px-2 py-1 text-sm">
                        {archived ? 'Restore to Inbox' : 'Archive conversation'}
                    </button>}
                    {thread.map(message => <article key={message.id} className="space-y-2 border-t border-white/10 pt-3">
                        <h5 className="break-words font-semibold">{message.subject || '(No subject)'}</h5>
                        <time className="text-xs text-slate-300" dateTime={message.received_at}>{new Date(message.received_at).toLocaleString()}</time>
                        <p className="whitespace-pre-wrap break-words text-sm">{message.body_text || 'No plain-text content available.'}</p>
                        {message.attachment_count > 0 && <p className="text-xs text-slate-300">Attachments: {message.attachment_count}</p>}
                    </article>)}
                </section>
            </div>
        </>}
    </section>
}
