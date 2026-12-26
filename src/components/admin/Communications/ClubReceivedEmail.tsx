import { useEffect, useState } from 'react'
import { supabase } from '../../../lib/supabaseClient'
import { MailboxActions, useMailboxFolders } from './MailboxActions'

type ReceivedEmail = {
    id: string
    thread_id: string
    sender: string
    subject: string
    body_text: string | null
    received_at: string
    attachment_count: number
    unread: boolean
    legacyArchived?: boolean
}

export function ClubReceivedEmail({ organisationId, folder }: { organisationId: string; folder: 'active' | 'archive' | 'trash' }) {
    const [mail, setMail] = useState<ReceivedEmail[]>([])
    const [address, setAddress] = useState<string | null>(null)
    const [error, setError] = useState('')
    const [loading, setLoading] = useState(true)
    const [selected, setSelected] = useState('')
    const [search, setSearch] = useState('')
    const [revision, refresh] = useState(0)
    const [updating, setUpdating] = useState(false)
    const [checked, setChecked] = useState<string[]>([])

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
            const [active,archived] = await Promise.all([false,true].map(p_archived =>
                supabase.rpc('list_club_inbound_email', {p_org:organisationId,p_archived})))
            if (!current) return
            const combined: ReceivedEmail[] = [
                ...(active.data ?? []),
                ...(archived.data ?? []).map((message:ReceivedEmail)=>({...message,legacyArchived:true})),
            ]
            setMail(combined.sort((a,b)=>b.received_at.localeCompare(a.received_at)).slice(0,200))
            if (active.error || archived.error) setError('Could not load club email.')
            setLoading(false)
        }
        void load()
        return () => { current = false }
    }, [organisationId, revision])

    async function markRead(threadId: string) {
        setUpdating(true)
        setError('')
        const result = await supabase.rpc('update_club_email_thread', {
            p_org: organisationId, p_thread: threadId, p_action: 'read',
        })
        setUpdating(false)
        if (result.error) {
            setError('Could not update this conversation.')
            return
        }
        setMail(messages => messages.map(message => message.thread_id === threadId ? { ...message, unread: false } : message))
    }

    const term = search.trim().toLowerCase()
    const messageKey = (id:string) => 'inbound:'+id
    const mailbox = useMailboxFolders(address ? organisationId : null,'email',mail.map(message=>messageKey(message.id)))
    const visible = mailbox.ready ? mail.filter(message=>(mailbox.folders[messageKey(message.id)] ??
        (message.legacyArchived ? 'archive' : 'active'))===folder) : []
    const conversations = new Map<string, ReceivedEmail>()
    for (const message of visible) {
        if (!conversations.has(message.thread_id) && [message.sender, message.subject, message.body_text]
            .some(value => value?.toLowerCase().includes(term))) conversations.set(message.thread_id, message)
    }
    const visibleKeys=visible.filter(message=>conversations.has(message.thread_id)).map(message=>messageKey(message.id))
    const selectedKeys=visibleKeys.filter(key=>checked.includes(key))
    const thread = visible.filter(message => message.thread_id === selected).reverse()

    return <section aria-label={folder === 'active' ? 'Club inbox' : 'Received email'} className="min-w-0 space-y-3">
        <h4 className="font-bold text-white">{folder === 'active' ? 'Inbox' : 'Received email'}</h4>
        {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
        {loading ? <p role="status">Loading club email…</p> : !address ? <p className="text-sm text-slate-300">
            {folder === 'active' ? 'Inbox receiving is not yet configured for this club.' : 'No connected inbox for this club.'}
        </p> : <>
            {folder === 'active' && <p className="break-all text-sm text-slate-300">{address}</p>}
            <div className="flex gap-2">
                <input type="search" aria-label="Search received email" placeholder="Search emails…" value={search}
                    onChange={event => {setSearch(event.target.value);setChecked([])}} className="min-w-0 flex-1 rounded-lg border border-white/15 bg-[#142019] p-2" />
                <button type="button" onClick={() => refresh(value => value + 1)}>Refresh</button>
            </div>
            {mailbox.status && <p role="status">{mailbox.status}</p>}
            {mailbox.ready && <div className="flex flex-wrap items-center gap-2">
                <label className="flex items-center gap-2 text-sm"><input type="checkbox"
                    className="accent-[var(--thq-admin-accent)]" disabled={!visibleKeys.length || mailbox.busy}
                    checked={visibleKeys.length>0 && selectedKeys.length===visibleKeys.length}
                    onChange={event=>setChecked(event.target.checked ? visibleKeys : [])} /> Select all visible received emails</label>
                <MailboxActions folder={folder} items={selectedKeys} busy={mailbox.busy}
                    move={async (...args)=>{const changed=await mailbox.move(...args);if(changed)setChecked([]);return changed}} />
            </div>}
            <div className="grid min-w-0 divide-y divide-white/10 rounded-xl border border-white/10 xl:grid-cols-2 xl:divide-x xl:divide-y-0">
                <ul className="divide-y divide-white/10">
                    {[...conversations.values()].map(message => <li key={message.thread_id}>
                        <button type="button" aria-pressed={selected === message.thread_id} disabled={updating}
                            onClick={() => {
                                setSelected(message.thread_id)
                                if (visible.some(item => item.thread_id === message.thread_id && item.unread)) void markRead(message.thread_id)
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
                    {thread.map(message => <article key={message.id} className="space-y-2 border-t border-white/10 pt-3">
                        <label className="flex items-center gap-2 text-xs"><input type="checkbox"
                            className="accent-[var(--thq-admin-accent)]" checked={checked.includes(messageKey(message.id))}
                            disabled={mailbox.busy} onChange={event=>setChecked(current=>event.target.checked
                                ? [...current,messageKey(message.id)] : current.filter(id=>id!==messageKey(message.id)))} /> Select message</label>
                        <h5 className="break-words font-semibold">{message.subject || '(No subject)'}</h5>
                        <time className="text-xs text-slate-300" dateTime={message.received_at}>{new Date(message.received_at).toLocaleString()}</time>
                        <p className="whitespace-pre-wrap break-words text-sm">{message.body_text || 'No plain-text content available.'}</p>
                        {message.attachment_count > 0 && <p className="text-xs text-slate-300">Attachments: {message.attachment_count}</p>}
                        <MailboxActions folder={folder} items={[messageKey(message.id)]} busy={mailbox.busy} move={mailbox.move} />
                    </article>)}
                </section>
            </div>
        </>}
    </section>
}
