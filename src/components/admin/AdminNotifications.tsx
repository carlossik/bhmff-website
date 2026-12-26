import { useEffect, useState } from 'react'
import { ArrowLeft, Bell, CheckCheck, Settings2 } from 'lucide-react'
import './AdminNotifications.css'
import { registrationSubmissionReceived } from './Registrations/usePendingRegistrations'
import { supabase } from '../../lib/supabaseClient'

export type AdminNotification = {
    id: string
    scope: 'platform' | 'club' | 'personal'
    organisation_id: string | null
    kind: string
    target_id: string | null
    source_key?: string
    created_at: string
    read_at: string | null
}

const fields = 'id,scope,organisation_id,kind,target_id,created_at,read_at,source_key'
const title = (kind: string) => ({
    'support.case.updated': 'Support case updated',
    'communications.email.received': 'New platform email',
    'communications.whatsapp.received': 'New platform WhatsApp message',
    'communications.club.whatsapp.received': 'New club WhatsApp message',
    'communications.club.template.approved': 'WhatsApp template approved',
    'communications.club.template.rejected': 'WhatsApp template rejected',
}[kind] ?? 'TournamentHQ notification')

function notificationTitle(row: AdminNotification) {
    if (row.kind !== 'support.case.updated') return title(row.kind)
    const state = row.source_key?.split(':').at(-1)
    return ({ pending: 'Support access requested', approved: 'Support access approved', rejected: 'Support access rejected', revoked: 'Support access revoked', active: 'Support session activated', ended: 'Support session ended', expired: 'Support access expired' } as Record<string,string>)[state ?? ''] ?? title(row.kind)
}

function relativeTime(value: string) {
    const minutes = Math.max(0, Math.floor((Date.now() - Date.parse(value)) / 60000))
    if (!Number.isFinite(minutes)) return ''
    if (minutes < 1) return 'Just now'
    if (minutes < 60) return `${minutes} min ago`
    const hours = Math.floor(minutes / 60)
    if (hours < 24) return `${hours} hr ago`
    const days = Math.floor(hours / 24)
    return `${days} ${days === 1 ? 'day' : 'days'} ago`
}

export function useAdminNotifications(userId: string, enabled: boolean, clubId: string | null, platform: boolean) {
    const [rows, setRows] = useState<AdminNotification[]>([])
    const [unread, setUnread] = useState(0)
    const [platformUnread, setPlatformUnread] = useState(0)
    const [clubUnread, setClubUnread] = useState(0)
    const scopeFilter = ['scope.eq.personal', ...(platform ? ['scope.eq.platform'] : []),
        ...(clubId ? [`and(scope.eq.club,organisation_id.eq.${clubId})`] : [])].join(',')
    const [emailPreviews, setEmailPreviews] = useState<{ sender: string; subject: string; provider_id: string }[]>([])
    const [visibleLimit, setVisibleLimit] = useState(30)
    const [toast, setToast] = useState<AdminNotification | null>(null)
    const [revision, setRevision] = useState(0)
    const [error, setError] = useState('')

    useEffect(() => {
        setRows([])
        setEmailPreviews([])
        setUnread(0)
        setPlatformUnread(0)
        setClubUnread(0)
        setToast(null)
        setError('')
        if (!enabled || !userId) return
        let active = true
        let generation = 0
        const seen = new Set<string>()
        let pendingRefresh: number | undefined
        const refresh = async () => {
            const request = ++generation
            const [feed, count, platformCount, clubCount] = await Promise.all([
                supabase.from('admin_notifications').select(fields).eq('recipient_id', userId).or(scopeFilter)
                    .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(visibleLimit),
                supabase.from('admin_notifications').select('id', { count: 'exact', head: true })
                    .eq('recipient_id', userId).is('read_at', null).or(scopeFilter),
                platform ? supabase.from('admin_notifications').select('id', { count: 'exact', head: true })
                    .eq('recipient_id', userId).eq('scope', 'platform').like('kind', 'communications.%').is('read_at', null) : null,
                clubId ? supabase.from('admin_notifications').select('id', { count: 'exact', head: true })
                    .eq('recipient_id', userId).eq('scope', 'club').eq('organisation_id', clubId).eq('kind', 'communications.club.whatsapp.received').is('read_at', null) : null,
            ])
            if (!active || request !== generation) return
            if (feed.error || count.error) return
            setRows(feed.data ?? [])
            setUnread(count.count ?? 0)
            setPlatformUnread(platformCount?.count ?? 0)
            setClubUnread(clubCount?.count ?? 0)
            setRevision(value => value + 1)
            if (platform && feed.data?.some(row => row.kind === 'communications.email.received')) {
                const result = await supabase.functions.invoke<{ records: typeof emailPreviews }>('platform-customer-communications', {
                    body: { action: 'inbound_emails' },
                })
                if (active && request === generation) setEmailPreviews(result.data?.records ?? [])
            }
        }
        const channel = supabase.channel('admin-notifications:' + userId)
            .on('postgres_changes', {
                event: '*', schema: 'public', table: 'admin_notifications', filter: 'recipient_id=eq.' + userId,
            }, event => {
                if (!active) return
                if (event.eventType === 'INSERT') {
                    const row = event.new as AdminNotification
                    const relevant = row.scope === 'personal' || (row.scope === 'platform' && platform) ||
                        (row.scope === 'club' && clubId === row.organisation_id)
                    if (relevant && row.kind === 'registrations.submitted' && clubId && row.organisation_id === clubId) {
                        window.dispatchEvent(new CustomEvent(registrationSubmissionReceived, { detail: clubId }))
                    }
                    if (relevant && !row.read_at && !seen.has(row.id)) {
                        if (seen.size >= 256) {
                            const oldest = seen.values().next().value
                            if (oldest) seen.delete(oldest)
                        }
                        seen.add(row.id)
                        setToast(row)
                    }
                }
                window.clearTimeout(pendingRefresh)
                pendingRefresh = window.setTimeout(() => void refresh(), 150)
            })
            .subscribe(status => { if (active && status === 'SUBSCRIBED') void refresh() })
        const onFocus = () => void refresh()
        window.addEventListener('focus', onFocus)
        void refresh()
        return () => { active = false; window.removeEventListener('focus', onFocus); window.clearTimeout(pendingRefresh); void supabase.removeChannel(channel) }
    }, [enabled, userId, clubId, platform, scopeFilter, visibleLimit])

    useEffect(() => {
        if (!toast) return
        const id = window.setTimeout(() => setToast(null), 5500)
        return () => window.clearTimeout(id)
    }, [toast])

    async function mark(id: string | null, read: boolean) {
        setError('')
        const readAt = read ? new Date().toISOString() : null
        const query = supabase.from('admin_notifications').update({ read_at: readAt }).eq('recipient_id', userId).or(scopeFilter)
        const result = await (id ? query.eq('id', id) : query.is('read_at', null))
        if (result.error) setError('Could not update notification status.')
    }

    return { rows, unread, platformUnread, clubUnread, toast, setToast, revision, error, mark,
        emailPreviews: platform ? emailPreviews : [],
        hasMore: rows.length === visibleLimit,
        loadMore: () => setVisibleLimit(limit => limit + 30),
    }
}

export function AdminNotificationBell({ feed, open, userId }: {
    feed: ReturnType<typeof useAdminNotifications>
    open: (row: AdminNotification) => void
    userId: string
}) {
    const [view, setView] = useState<'recent' | 'all' | 'settings' | null>(null)
    const preferenceKey = 'thq-desktop-notifications:' + userId
    const [desktop, setDesktop] = useState(false)
    const [inApp, setInApp] = useState(true)
    const [sound, setSound] = useState(false)
    const [audio, setAudio] = useState<AudioContext | null>(null)
    const [desktopNotice, setDesktopNotice] = useState('')
    useEffect(() => {
        setDesktop(window.localStorage.getItem(preferenceKey) === 'on')
        setInApp(window.localStorage.getItem(preferenceKey + ':in-app') !== 'off')
        setSound(window.localStorage.getItem(preferenceKey + ':sound') === 'on')
    }, [preferenceKey])
    useEffect(() => {
        if (!feed.toast || !desktop || document.visibilityState === 'visible' ||
            !('Notification' in window) || Notification.permission !== 'granted') return
        try {
            const alert = new Notification('TournamentHQ', { body: notificationTitle(feed.toast), tag: feed.toast.id })
            alert.onclick = () => window.focus()
        } catch {
            // The in-app notification remains available on unsupported browsers.
        }
    }, [desktop, feed.toast])
    useEffect(() => {
        if (!feed.toast || !sound || audio?.state !== 'running') return
        const tone = audio.createOscillator()
        const volume = audio.createGain()
        tone.frequency.value = 580
        volume.gain.setValueAtTime(0.035, audio.currentTime)
        volume.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + 0.18)
        tone.connect(volume)
        volume.connect(audio.destination)
        tone.start()
        tone.stop(audio.currentTime + 0.18)
    }, [audio, feed.toast, sound])
    useEffect(() => () => { if (audio) void audio.close().catch(() => {}) }, [audio])
    const changeSound = async (enabled: boolean) => {
        if (enabled) {
            const context = audio ?? new AudioContext()
            setAudio(context)
            await context.resume()
        }
        setSound(enabled)
        window.localStorage.setItem(preferenceKey + ':sound', enabled ? 'on' : 'off')
    }
    const toggleDesktop = async () => {
        setDesktopNotice('')
        const next = !desktop
        if (next && (!('Notification' in window) || await Notification.requestPermission() !== 'granted')) {
            setDesktopNotice('Desktop notifications are unavailable in this browser.')
            return
        }
        window.localStorage.setItem(preferenceKey, next ? 'on' : 'off')
        setDesktop(next)
    }
    const navigate = (row: AdminNotification) => {
        void feed.mark(row.id, true)
        feed.setToast(null)
        setView(null)
        open(row)
    }
    const visibleRows = view === 'all' ? feed.rows : feed.rows.slice(0, 5)
    return <div className="admin-notification-control">
        <button type="button" className="btn secondary small admin-notification-bell" aria-label={`Notifications, ${feed.unread} unread`}
            aria-expanded={view !== null} onClick={() => setView(current => current ? null : 'recent')}>
            <Bell size={18} aria-hidden="true" />{feed.unread > 0 && <span className="admin-notification-count">{feed.unread}</span>}
        </button>
        {view && <section aria-label="Notifications" className="admin-notification-panel"
            onKeyDown={event => { if (event.key === 'Escape') setView(null) }}>
            <header className="admin-notification-heading">
                {view !== 'recent' && <button type="button" className="admin-notification-action" aria-label="Back to recent notifications"
                    onClick={() => setView('recent')}><ArrowLeft size={17} /></button>}
                <h2>{view === 'settings' ? 'Notification preferences' : view === 'all' ? 'All notifications' : 'Notifications'}</h2>
                {view !== 'settings' && <button type="button" className="admin-notification-action"
                    aria-label="Notification preferences" onClick={() => setView('settings')}><Settings2 size={18} /></button>}
            </header>
            {view === 'settings' ? <div className="admin-notification-preferences">
                <label><input type="checkbox" checked={desktop} onChange={() => void toggleDesktop()} /> Browser desktop alerts</label>
                <label><input type="checkbox" checked={inApp} onChange={event => {
                    setInApp(event.target.checked)
                    window.localStorage.setItem(preferenceKey + ':in-app', event.target.checked ? 'on' : 'off')
                }} /> In-app alerts</label>
                <label><input type="checkbox" checked={sound} onChange={event => {
                    void changeSound(event.target.checked).catch(() => setDesktopNotice('Sound requires browser permission or interaction.'))
                }} /> Notification sounds</label>
                {desktopNotice && <p role="status">{desktopNotice}</p>}
            </div> : <>
                <div className="admin-notification-tools">
                    <span>{feed.unread} unread</span>
                    <button type="button" className="admin-notification-action" disabled={!feed.unread}
                        onClick={() => void feed.mark(null, true)}><CheckCheck size={16} /> Mark all as read</button>
                </div>
                {feed.error && <p role="alert">{feed.error}</p>}
                {!visibleRows.length && <p className="admin-notification-empty">No notifications yet.</p>}
                <ul className="admin-notification-list">
                    {visibleRows.map(row => {
                        const email = row.kind === 'communications.email.received' && row.scope === 'platform'
                            ? feed.emailPreviews.find(item => item.provider_id === row.target_id) : undefined
                        return <li key={row.id} data-unread={!row.read_at}>
                            <button type="button" className="admin-notification-item" onClick={() => navigate(row)}>
                                <span className="admin-notification-indicator" aria-label={row.read_at ? 'Read' : 'Unread'} />
                                <span className="admin-notification-copy">
                                    <span className="admin-notification-type">{notificationTitle(row)}</span>
                                    {row.kind === 'support.case.updated' && row.target_id && <span>{row.scope === 'club' ? 'Club support' : 'Platform support'} · THQ-SUP-{row.target_id.slice(0,8).toUpperCase()}</span>}
                                    {email && <><strong title={email.sender}>{email.sender}</strong>
                                        <span title={email.subject}>{email.subject || '(No subject)'}</span></>}
                                </span>
                                <time dateTime={row.created_at}>{relativeTime(row.created_at)}</time>
                            </button>
                            <button type="button" className="admin-notification-action admin-notification-mark"
                                aria-label={row.read_at ? 'Mark as unread' : 'Mark as read'}
                                title={row.read_at ? 'Mark as unread' : 'Mark as read'}
                                onClick={() => void feed.mark(row.id, !row.read_at)}><CheckCheck size={16} /></button>
                        </li>
                    })}
                </ul>
                <footer className="admin-notification-footer">
                    {view === 'recent' && <button type="button" onClick={() => setView('all')}>View all notifications</button>}
                    {view === 'all' && feed.hasMore && <button type="button" onClick={feed.loadMore}>Load older notifications</button>}
                </footer>
            </>}
        </section>}
        {inApp && feed.toast && <div role="status" className="fixed bottom-4 right-4 z-50 flex max-w-[calc(100vw-2rem)] gap-3 rounded-xl border border-[var(--thq-admin-border)] bg-[var(--thq-admin-surface)] p-3 shadow-xl">
            <button type="button" onClick={() => feed.toast && navigate(feed.toast)}>{notificationTitle(feed.toast)}</button>
            <button type="button" aria-label="Dismiss notification" onClick={() => feed.setToast(null)}>×</button>
        </div>}
    </div>
}
