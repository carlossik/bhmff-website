import './communicationsCentre.css'
import { supabase } from '../../../lib/supabaseClient'
import { whatsAppConnectionService } from '../../../services/whatsAppConnectionService'
import { ClubWhatsAppInbox } from './ClubWhatsAppInbox'
import { ClubEmailSettings } from './ClubEmailSettings'
import {
    useCallback,
    useEffect,
    useMemo,
    useState,
} from 'react'
import {
    Archive,
    CircleAlert,
    FileText,
    Inbox,
    Mail,
    MailPlus,
    Send,
    Trash2,
    MessageCircle,
    MessagesSquare,
    RefreshCw,
    Smartphone,
    UserRound,
    Users,
    UsersRound,
} from 'lucide-react'

import { useOrganisation } from '../../../context/OrganisationContext'
import { communicationsService } from '../../../services/communicationsService'
import type {
    CommunicationChannel,
    CommunicationDirectoryRecipient,
    CommunicationHistoryItem,
    CommunicationProviderStatus,
    CommunicationRecipientDraft,
} from '../../../types/communicationTypes'
import { WhatsAppConnectionPanel } from './WhatsAppConnectionPanel'
import { CommunicationComposerModal } from './CommunicationComposerModal'

type RecipientMode =
    | 'player'
    | 'all_players'
    | 'manual'

function shortDateTime(value: string): string {
    const date = new Date(value)
    if (Number.isNaN(date.getTime())) return value

    return new Intl.DateTimeFormat('en-GB', {
        day: '2-digit',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
    }).format(date)
}

function channelIcon(channel: CommunicationChannel) {
    if (channel === 'email') return Mail
    if (channel === 'sms') return Smartphone
    return MessageCircle
}

function isValidEmail(value: string): boolean {
    const trimmed = value.trim()
    if (!trimmed) return true
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)
}

function isValidPhone(value: string): boolean {
    const trimmed = value.trim()
    if (!trimmed) return true
    if (!/^[0-9+() \-]+$/.test(trimmed)) return false

    const digits = trimmed.replace(/\D/g, '')
    return digits.length >= 7 && digits.length <= 15
}

function isTestDelivery(
    item: CommunicationHistoryItem,
): boolean {
    return (
        item.provider === 'mock' ||
        Boolean(
            item.providerMessageId?.startsWith('mock-') ||
            item.providerMessageId?.startsWith('dry-run-'),
        )
    )
}

function statusClasses(
    item: CommunicationHistoryItem,
): string {
    if (isTestDelivery(item)) {
        return 'border-amber-300/25 bg-amber-300/10 text-amber-200'
    }

    if (
        item.status === 'delivered' ||
        item.status === 'read'
    ) {
        return 'border-emerald-400/25 bg-emerald-400/10 text-emerald-200'
    }

    if (item.status === 'sent') {
        return 'border-sky-300/25 bg-sky-300/10 text-sky-200'
    }

    if (
        item.status === 'accepted' ||
        item.status === 'queued' ||
        item.status === 'delivery_delayed' ||
        item.status === 'skipped'
    ) {
        return 'border-amber-300/25 bg-amber-300/10 text-amber-200'
    }

    if (
        item.status === 'failed' ||
        item.status === 'bounced' ||
        item.status === 'complained'
    ) {
        return 'border-red-400/25 bg-red-400/10 text-red-200'
    }

    return 'border-white/10 bg-white/5 text-slate-300'
}

function statusLabel(
    item: CommunicationHistoryItem,
): string {
    if (isTestDelivery(item)) return 'Test only'

    if (item.status === 'accepted') return 'Submitted'
    if (item.status === 'delivery_delayed') return 'Delayed'
    if (item.status === 'read') {
        return item.channel === 'email' ? 'Opened' : 'Read'
    }
    if (item.status === 'bounced') return 'Bounced'
    if (item.status === 'complained') return 'Spam complaint'
    if (item.status === 'skipped') return 'Not sent'

    return item.status.replace(/_/g, ' ')
}

function statusTime(
    item: CommunicationHistoryItem,
): string {
    if (item.status === 'read' && item.readAt) return item.readAt
    if (item.status === 'complained' && item.complainedAt) {
        return item.complainedAt
    }
    if (item.status === 'bounced' && item.bouncedAt) {
        return item.bouncedAt
    }
    if (item.status === 'failed' && item.failedAt) return item.failedAt
    if (item.status === 'delivered' && item.deliveredAt) {
        return item.deliveredAt
    }
    if (item.status === 'delivery_delayed' && item.delayedAt) {
        return item.delayedAt
    }
    if (item.status === 'sent' && item.sentAt) return item.sentAt

    return item.updatedAt || item.queuedAt
}

function isTrackingPending(
    item: CommunicationHistoryItem,
): boolean {
    return (
        !isTestDelivery(item) &&
        (
            item.status === 'queued' ||
            item.status === 'accepted' ||
            item.status === 'sent' ||
            item.status === 'delivery_delayed'
        )
    )
}

function toDraft(
    recipient: CommunicationDirectoryRecipient,
): CommunicationRecipientDraft {
    return {
        recipientName: recipient.recipientName,
        email: recipient.email,
        phone: recipient.phone,
        whatsappPhone: recipient.whatsappPhone,
        playerId: recipient.playerId,
        teamId: recipient.teamId,
        contactId: recipient.contactId,
    }
}

const emailFolders = [
    { name: 'Inbox', icon: Inbox, unavailable: 'Inbox receiving is not yet configured for this club.' },
    { name: 'Sent', icon: Send },
    { name: 'Outbox', icon: MailPlus },
    { name: 'Drafts', icon: FileText, unavailable: 'Saving email drafts is not available yet.' },
    { name: 'Failed', icon: CircleAlert },
    { name: 'Archive', icon: Archive, unavailable: 'Archiving club email is not available yet.' },
    { name: 'Trash', icon: Trash2, unavailable: 'Moving club email to Trash is not available yet.' },
] as const
type EmailFolder = (typeof emailFolders)[number]['name']
const outboxStatuses = new Set(['queued', 'delivery_delayed'])
const failedStatuses = new Set(['failed', 'bounced', 'complained', 'skipped'])

function emailFolderFor(item: CommunicationHistoryItem): EmailFolder {
    if (outboxStatuses.has(item.status)) return 'Outbox'
    if (failedStatuses.has(item.status)) return 'Failed'
    return 'Sent'
}

const centreTabs = ['Overview', 'Email', 'WhatsApp', 'SMS', 'Templates', 'Settings'] as const
type CentreTab = typeof centreTabs[number]
function savedCentreTab(organisationId: string | null): CentreTab {
    const saved = localStorage.getItem('thq-communications-tab:' + organisationId)
    return centreTabs.find(tab => tab === saved) ?? 'Overview'
}

export function CommunicationsManager({ notificationRevision = 0, sourceKey, templateTarget }: { notificationRevision?: number; sourceKey?: string; templateTarget?: string }) {
    const { currentOrganisation, currentRole } = useOrganisation()
    const organisationId = currentOrganisation?.id ?? null
    const isClub =
        currentOrganisation?.organisation_type === 'club'

    const [whatsAppWorkspace, setWhatsAppWorkspace] = useState<'inbox' | 'setup'>('inbox')
    const [tab, setTab] = useState<CentreTab>(() => savedCentreTab(organisationId))
    const [localTemplateTarget, setLocalTemplateTarget] = useState<string>()
    const [templateChannel, setTemplateChannel] = useState<'WhatsApp' | 'Email' | 'SMS'>('WhatsApp')
    const [pendingTemplates, setPendingTemplates] = useState<number | null>(null)
    const [whatsAppUnread, setWhatsAppUnread] = useState<number | null>(null)
    const [emailSearch, setEmailSearch] = useState('')
    const [emailFolder, setEmailFolder] = useState<EmailFolder>('Inbox')
    const [emailComposeOpen, setEmailComposeOpen] = useState(false)
    const [emailDeliveryId, setEmailDeliveryId] = useState<string>()
    function openWhatsAppTemplates(id?: string) {
        setLocalTemplateTarget(id)
        setTemplateChannel('WhatsApp')
        selectTab('Templates')
    }
    function selectTab(next: CentreTab) {
        setTab(next)
        localStorage.setItem('thq-communications-tab:' + organisationId, next)
    }
    useEffect(() => {
        setTab(templateTarget ? 'Templates' : sourceKey ? 'WhatsApp' : savedCentreTab(organisationId))
        if (sourceKey) setWhatsAppWorkspace('inbox')
        setTemplateChannel('WhatsApp')
        setLocalTemplateTarget(undefined)
        setEmailSearch('')
        setEmailFolder('Inbox')
        setEmailComposeOpen(false)
        setEmailDeliveryId(undefined)
    }, [organisationId, sourceKey, templateTarget])
    useEffect(() => {
        let active = true
        setPendingTemplates(null)
        if (organisationId && (tab === 'Overview' || tab === 'Templates')) {
            void supabase.from('admin_notifications').select('id', { count: 'exact', head: true })
                .eq('organisation_id', organisationId).eq('scope', 'club')
                .eq('kind', 'communications.club.whatsapp.received').is('read_at', null)
                .then(({ count, error }) => { if (active && !error) setWhatsAppUnread(count) })
            void whatsAppConnectionService.workspaceTemplates(organisationId).list().then(records => {
                if (active) setPendingTemplates(records.filter(record => record.providerState === 'PENDING').length)
            }).catch(() => {})
        }
        return () => { active = false }
    }, [organisationId, tab, notificationRevision])
    const [providers, setProviders] =
        useState<CommunicationProviderStatus[]>([])
    const [history, setHistory] =
        useState<CommunicationHistoryItem[]>([])
    const [directory, setDirectory] =
        useState<CommunicationDirectoryRecipient[]>([])
    const [loading, setLoading] = useState(true)
    const [refreshing, setRefreshing] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [composerOpen, setComposerOpen] = useState(false)
    const [replyRecipient, setReplyRecipient] = useState<CommunicationRecipientDraft | null>(null)
    const whatsappProvider = providers.find(item => item.channel === 'whatsapp')
    const canPrepareWhatsApp = whatsappProvider?.configured && !whatsappProvider.dryRun && !whatsappProvider.activationRequired

    const [recipientMode, setRecipientMode] =
        useState<RecipientMode>(isClub ? 'player' : 'manual')
    const [selectedDirectoryKey, setSelectedDirectoryKey] =
        useState('')
    const [recipientName, setRecipientName] = useState('')
    const [email, setEmail] = useState('')
    const [phone, setPhone] = useState('')

    useEffect(() => {
        setRecipientMode(isClub ? 'player' : 'manual')
        setSelectedDirectoryKey('')
        setRecipientName('')
        setEmail('')
        setPhone('')
        setComposerOpen(false)
        setError(null)
    }, [organisationId, isClub])

    const load = useCallback(async (soft = false) => {
        if (!organisationId) {
            setProviders([])
            setHistory([])
            setDirectory([])
            setLoading(false)
            return
        }

        try {
            if (soft) setRefreshing(true)
            else setLoading(true)

            setError(null)

            const [
                providerResult,
                historyResult,
                directoryResult,
            ] = await Promise.allSettled([
                communicationsService.getProviderStatus(
                    organisationId,
                ),
                communicationsService.getHistory(
                    organisationId,
                    60,
                ),
                communicationsService.getRecipientDirectory(
                    organisationId,
                ),
            ])

            if (providerResult.status === 'fulfilled') {
                setProviders(providerResult.value)
            } else {
                setProviders([])
                setError(providerResult.reason instanceof Error ? providerResult.reason.message : 'Unable to check delivery channels. Refresh Communications and try again.')
            }

            if (historyResult.status === 'fulfilled') {
                setHistory(historyResult.value)
            } else {
                setHistory([])
            }

            if (directoryResult.status === 'fulfilled') {
                const directoryRows = directoryResult.value
                setDirectory(directoryRows)

                const playerRows = directoryRows.filter(
                    (item) => item.kind === 'player',
                )

                setSelectedDirectoryKey((current) => {
                    if (
                        current &&
                        playerRows.some(
                            (item) => item.key === current,
                        )
                    ) {
                        return current
                    }

                    return playerRows[0]?.key ?? ''
                })
            } else {
                setDirectory([])
                setSelectedDirectoryKey('')
                setError(
                    'The player and contact list could not be loaded. You can still use Other contact to send a message.',
                )
            }
        } finally {
            setLoading(false)
            setRefreshing(false)
        }
    }, [organisationId])

    useEffect(() => {
        void load()
    }, [load])

    const refreshHistory = useCallback(async () => {
        if (!organisationId) return

        try {
            const rows = await communicationsService.getHistory(
                organisationId,
                60,
            )
            setHistory(rows)
        } catch (caughtError) {
            console.error(
                'Unable to refresh communication delivery status:',
                caughtError,
            )
        }
    }, [organisationId])

    const hasPendingTracking = useMemo(
        () => history.some(isTrackingPending),
        [history],
    )

    useEffect(() => {
        if (!hasPendingTracking) return

        const timer = window.setInterval(() => {
            void refreshHistory()
        }, 10000)

        return () => window.clearInterval(timer)
    }, [hasPendingTracking, refreshHistory])

    const registeredPlayers = useMemo(
        () => directory.filter(
            (item) => item.kind === 'player',
        ),
        [directory],
    )

    const selectedDirectoryRecipient = useMemo(
        () => registeredPlayers.find(
            (item) => item.key === selectedDirectoryKey,
        ) ?? null,
        [registeredPlayers, selectedDirectoryKey],
    )

    const manualRecipient = useMemo<
        CommunicationRecipientDraft | null
    >(
        () => {
            const trimmedEmail = email.trim()
            const trimmedPhone = phone.trim()
            const trimmedName = recipientName.trim()

            if (!trimmedEmail && !trimmedPhone) {
                return null
            }

            return {
                recipientName:
                    trimmedName ||
                    trimmedEmail ||
                    trimmedPhone ||
                    'Recipient',
                email: trimmedEmail || null,
                phone: trimmedPhone || null,
                whatsappPhone: trimmedPhone || null,
            }
        },
        [email, phone, recipientName],
    )

    const activeRecipients = useMemo<
        CommunicationRecipientDraft[]
    >(() => {
        if (recipientMode === 'all_players') {
            return registeredPlayers.map(toDraft)
        }

        if (recipientMode === 'player') {
            return selectedDirectoryRecipient
                ? [toDraft(selectedDirectoryRecipient)]
                : []
        }

        return manualRecipient ? [manualRecipient] : []
    }, [
        manualRecipient,
        recipientMode,
        registeredPlayers,
        selectedDirectoryRecipient,
    ])

    const playerEmailCount = useMemo(
        () => registeredPlayers.filter(
            (player) => Boolean(player.email?.trim()),
        ).length,
        [registeredPlayers],
    )

    const playerMobileCount = useMemo(
        () => registeredPlayers.filter(
            (player) => Boolean(
                player.phone?.trim() ||
                player.whatsappPhone?.trim(),
            ),
        ).length,
        [registeredPlayers],
    )

    const selectedFolder = emailFolders.find(folder => folder.name === emailFolder) ?? emailFolders[0]
    const FolderIcon = selectedFolder.icon
    const unavailableFolder = 'unavailable' in selectedFolder ? selectedFolder.unavailable : undefined
    const search = emailSearch.trim().toLowerCase()
    const emailRows = history.filter(item => item.channel === 'email' && emailFolderFor(item) === emailFolder &&
        [item.recipientName, statusLabel(item)].some(value => value.toLowerCase().includes(search)))
    const emailDetail = emailRows.find(item => item.deliveryId === emailDeliveryId)
    function openEmailFolder(folder: EmailFolder) {
        setEmailFolder(folder)
        setEmailSearch('')
        setEmailDeliveryId(undefined)
    }

    function openComposer(): void {
        if (recipientMode === 'player') {
            if (!selectedDirectoryRecipient) {
                setError('Choose a player first.')
                return
            }
        } else if (recipientMode === 'all_players') {
            if (registeredPlayers.length === 0) {
                setError('There are no players available to message yet.')
                return
            }
        } else {
            if (!email.trim()) {
                setError(
                    'Enter an email address.',
                )
                return
            }

            if (!isValidEmail(email)) {
                setError('Enter a valid email address.')
                return
            }

            if (!isValidPhone(phone)) {
                setError('Enter a valid mobile number.')
                return
            }
        }

        setError(null)
        setComposerOpen(true)
    }

    if (!currentOrganisation) {
        return (
            <div className="rounded-3xl border border-white/10 bg-[#08120c] p-10 text-center text-slate-400">
                Select an organisation before using TournamentHQ Communications.
            </div>
        )
    }

    return (
        <div className="thq-comms-centre min-w-0 space-y-4">
            <section className="overflow-hidden rounded-3xl border border-white/10 bg-gradient-to-br from-[#08150d] via-[#08120c] to-[#061008] p-4 sm:p-5">
                <div className="flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between">
                    <div className="flex items-start gap-4">
                        <div className="rounded-2xl bg-[#8cf566]/10 p-3 text-[#8cf566]">
                            <MessagesSquare className="h-8 w-8" />
                        </div>
                        <div>
                            <p className="text-xs font-black uppercase tracking-[0.18em] text-[#8cf566]">
                                TournamentHQ · Communications
                            </p>
                            <h2 className="thq-comms-title font-bold text-white">
                                Communications Centre
                            </h2>
                            <p className="mt-3 max-w-3xl text-sm leading-6 text-slate-400">
                                Send updates, reminders and announcements to players, staff and other contacts.
                            </p>
                        </div>
                    </div>

                    <button
                        type="button"
                        onClick={() => void load(true)}
                        disabled={refreshing}
                        className="inline-flex items-center justify-center gap-2 rounded-xl border border-white/10 bg-white/5 px-4 py-2.5 text-sm font-black text-slate-200 transition hover:bg-white/10 disabled:opacity-50"
                    >
                        <RefreshCw
                            className={`h-4 w-4 ${
                                refreshing ? 'animate-spin' : ''
                            }`}
                        />
                        Refresh
                    </button>
                </div>
            </section>

            {error && (
                <div className="rounded-xl border border-red-400/30 bg-red-400/10 px-4 py-3 text-sm font-semibold text-red-200">
                    {error}
                </div>
            )}

            <nav aria-label="Communications Centre" className="grid grid-cols-2 gap-2 rounded-2xl border border-white/10 bg-[#0b1911] p-2 sm:grid-cols-3 xl:grid-cols-6">
                {centreTabs.map(name => <button key={name} type="button" aria-pressed={tab === name}
                    className="rounded-xl px-3 py-2.5 text-sm font-bold text-slate-200 hover:bg-white/5 aria-pressed:bg-[#a5ed49] aria-pressed:text-[#0b1909]"
                    onClick={() => selectTab(name)}>{name}</button>)}
            </nav>
            {tab === 'Overview' && <section className="space-y-4">
                <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                    {([
                        ['Recent email deliveries', history.filter(row => row.channel === 'email').length, 'Email'],
                        ['Unread WhatsApp messages', whatsAppUnread ?? 'Open conversations', 'WhatsApp'],
                        ['Recent email failures', history.filter(row => row.channel === 'email' && ['failed', 'bounced'].includes(row.status)).length, 'Email'],
                        ['Pending Meta approvals', pendingTemplates ?? 'Unavailable', 'Templates'],
                    ] as const).map(([label, value, destination]) => <button key={label} type="button" onClick={() => {
                        if (destination === 'Email') openEmailFolder(label === 'Recent email failures' ? 'Failed' : 'Sent')
                        selectTab(destination)
                    }} className="rounded-2xl border border-white/10 bg-[#102017] p-4 text-left hover:border-lime-400">
                        <span className="block text-sm text-slate-300">{label}</span>
                        <strong className="mt-2 block text-2xl text-white">{value}</strong>
                    </button>)}
                </div>
                <section className="rounded-2xl border border-white/10 bg-[#0b1911] p-4">
                    <h3 className="text-lg font-bold text-white">Recent delivery activity</h3>
                    <ul className="mt-2 divide-y divide-white/10">
                        {history.slice(0, 6).map(row => <li key={row.deliveryId} className="flex flex-wrap justify-between gap-2 py-2 text-sm">
                            <span>{row.recipientName} · {row.channel}</span><span>{row.status.replace(/_/g, ' ')}</span>
                        </li>)}
                    </ul>
                    {!history.length && <p className="text-sm text-slate-300">No recent deliveries.</p>}
                </section>
            </section>}
            {tab === 'WhatsApp' && organisationId && <section className="space-y-4">
                <div className="flex flex-wrap gap-2 border-b border-white/10 pb-3" aria-label="WhatsApp workspace">
                    {(['inbox', 'setup'] as const).map(view => <button key={view} type="button" aria-pressed={whatsAppWorkspace === view}
                        onClick={() => setWhatsAppWorkspace(view)}
                        className="rounded-xl px-3 py-2 text-sm font-bold aria-pressed:bg-[#a5ed49] aria-pressed:text-[#0b1909]">
                        {view === 'inbox' ? 'WhatsApp inbox' : 'Setup & templates'}
                    </button>)}
                    <button type="button" className="rounded-xl px-3 py-2 text-sm font-bold text-lime-300" onClick={() => selectTab('Settings')}>Manage connection</button>
                </div>
                {whatsAppWorkspace === 'setup' ? <WhatsAppConnectionPanel key={organisationId} organisationId={organisationId}
                    onViewTemplates={openWhatsAppTemplates} notificationRevision={notificationRevision} /> :
                    <div className="thq-comms-inbox-layout grid min-w-0 gap-4">
                        <ClubWhatsAppInbox key={organisationId} organisationId={organisationId} revision={notificationRevision} sourceKey={sourceKey}
                            prepareReply={canPrepareWhatsApp ? (replyPhone, name) => {
                                setReplyRecipient({ recipientName: name || replyPhone, phone: replyPhone, whatsappPhone: replyPhone })
                                setComposerOpen(true)
                            } : undefined} />
                        <aside className="thq-comms-inbox-aside grid min-w-0 gap-3 sm:grid-cols-2">
                            <section className="rounded-2xl border border-white/10 bg-[#0d1c14] p-4">
                                <h3 className="font-bold text-white">Channel status</h3>
                                <ul className="mt-2 divide-y divide-white/10">
                                    {(['email', 'whatsapp', 'sms'] as const).map(channel => {
                                        const provider = providers.find(item => item.channel === channel)
                                        const label = channel === 'whatsapp' ? 'WhatsApp' : channel === 'email' ? 'Email' : 'SMS'
                                        const state = channel === 'sms' ? 'Not configured' : !provider ? 'Unchecked'
                                            : provider.dryRun ? 'Delivery paused' : provider.activationRequired ? 'Sending restricted'
                                            : !provider.configured ? provider.connected ? 'Reconnect required' : 'Awaiting setup'
                                            : channel === 'whatsapp' ? 'Configured · subject to Meta' : 'Ready'
                                        return <li key={channel} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
                                            <span className="font-semibold">{label}</span>
                                            <span className="rounded-full bg-white/10 px-2 py-1 text-xs text-slate-200">{state}</span>
                                        </li>
                                    })}
                                </ul>
                            </section>
                            <section className="rounded-2xl border border-white/10 bg-[#0d1c14] p-4">
                                <h3 className="font-bold text-white">Recent deliveries</h3>
                                {history.length ? <ul className="mt-2 divide-y divide-white/10">
                                    {history.slice(0, 4).map(row => <li key={row.deliveryId} className="break-words py-2 text-sm">
                                        <strong>{row.recipientName}</strong>
                                        <p className="text-xs text-slate-300">{row.channel} · {row.status.replace(/_/g, ' ')}</p>
                                    </li>)}
                                </ul> : <p className="mt-2 text-sm text-slate-300">No recent deliveries.</p>}
                            </section>
                        </aside>
                    </div>}
            </section>}
            {tab === 'Templates' && organisationId && <section className="min-w-0 space-y-4 rounded-2xl border border-white/10 bg-[#0b1911] p-4">
                <h3 className="text-lg font-bold text-white">Message Templates</h3>
                <p className="text-sm text-slate-300">Manage reusable messages by channel.</p>
                <div className="grid gap-2 sm:grid-cols-3">
                    {(['WhatsApp', 'Email', 'SMS'] as const).map(channel => {
                        const Icon = channelIcon(channel === 'WhatsApp' ? 'whatsapp' : channel === 'Email' ? 'email' : 'sms')
                        return <button key={channel} type="button" aria-pressed={templateChannel === channel}
                            className={`min-w-0 rounded-xl border p-3 text-left ${templateChannel === channel ? 'border-lime-400 bg-lime-400/5' : 'border-white/15'}`}
                            onClick={() => setTemplateChannel(channel)}>
                            <Icon className="mb-2 h-5 w-5 text-lime-300" />
                            <strong className="block text-white">{channel} Templates</strong>
                            <span className="mt-1 block text-sm text-slate-300">{channel === 'WhatsApp' ? 'Meta-managed approval' : 'Club-managed'}</span>
                            <span className="mt-2 block text-sm text-amber-200">{channel === 'WhatsApp'
                                ? pendingTemplates === null ? 'Review status unavailable' : `${pendingTemplates} awaiting approval`
                                : channel === 'Email' ? 'Template management unavailable' : 'Channel not configured'}</span>
                        </button>
                    })}
                </div>
                {templateChannel === 'WhatsApp' && <WhatsAppConnectionPanel key={organisationId} organisationId={organisationId}
                    templateOrganisationName={currentOrganisation.name} templateTarget={localTemplateTarget ?? templateTarget} />}
            </section>}
            {tab === 'Settings' && organisationId && currentRole === 'super_admin' && <ClubEmailSettings key={organisationId} organisationId={organisationId} />}
            {tab === 'Settings' && organisationId && <WhatsAppConnectionPanel key={organisationId} organisationId={organisationId}
                onViewTemplates={openWhatsAppTemplates} notificationRevision={notificationRevision} />}
            {tab === 'SMS' && <section className="rounded-2xl border border-white/10 bg-[#0b1911] p-5">
                <h3 className="text-lg font-bold text-white">SMS</h3>
                <p className="mt-2 text-slate-300">Not configured</p>
            </section>}
            {tab === 'Email' && <section className="min-w-0 rounded-2xl border border-white/10 bg-[#0b1911] p-3 sm:p-4">
                <header className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-4">
                    <h3 className="flex items-center gap-2 text-lg font-bold text-white"><Mail className="h-5 w-5 text-lime-300" />Club Email</h3>
                    <button type="button" onClick={() => setEmailComposeOpen(value => !value)}
                        className="inline-flex items-center gap-2 rounded-lg bg-[#8cf566] px-4 py-2 text-sm font-bold text-[#061008]">
                        <MailPlus className="h-4 w-4" /> {emailComposeOpen ? 'Back to mailbox' : 'Compose email'}
                    </button>
                </header>
                {!emailComposeOpen && <div className="mt-4 grid min-w-0 gap-3 md:grid-cols-[10rem_minmax(0,1fr)] xl:grid-cols-[12rem_minmax(0,1fr)]">
                    <nav aria-label="Email folders" className="flex flex-wrap content-start gap-1 md:flex-col">
                        {emailFolders.map(({ name, icon: Icon }) => <button key={name} type="button"
                            aria-pressed={name === emailFolder} onClick={() => openEmailFolder(name)}
                            className="flex min-w-0 items-center gap-2 rounded-lg px-3 py-2 text-left text-sm text-slate-200 hover:bg-white/5 aria-pressed:bg-[#203d24] aria-pressed:font-semibold aria-pressed:text-lime-200">
                            <Icon className="h-4 w-4 shrink-0" /> {name}
                        </button>)}
                    </nav>
                    <div className="min-w-0 space-y-3">
                        <input type="search" value={emailSearch} onChange={event => setEmailSearch(event.target.value)}
                            aria-label="Search emails" placeholder="Search emails…" disabled={Boolean(unavailableFolder)}
                            className="w-full rounded-lg border border-white/15 bg-[#142019] p-3 text-sm disabled:opacity-55" />
                        <div className="flex items-center justify-between gap-2">
                            <h4 className="font-bold text-white">{emailFolder}</h4>
                            {!unavailableFolder && <button type="button" aria-label="Refresh email deliveries" disabled={refreshing}
                                onClick={() => void load(true)} className="rounded-lg p-2 hover:bg-white/5 disabled:opacity-50">
                                <RefreshCw className="h-4 w-4" />
                            </button>}
                        </div>
                        {unavailableFolder ? <div className="space-y-2 rounded-xl border border-white/15 p-6 text-center">
                            <FolderIcon className="mx-auto h-7 w-7 text-slate-300" />
                            <p className="font-semibold text-white">{emailFolder === 'Inbox' ? 'Incoming email' : emailFolder}</p>
                            <p className="text-sm text-slate-300">{unavailableFolder}</p>
                        </div> : <div className="grid min-w-0 divide-y divide-white/10 overflow-hidden rounded-xl border border-white/10 xl:grid-cols-2 xl:divide-x xl:divide-y-0">
                            <div className="min-w-0">
                                {loading ? <p role="status" className="p-4 text-sm text-slate-300">Loading emails…</p> : emailRows.length
                                    ? <ul className="max-h-[26rem] divide-y divide-white/10 overflow-y-auto">
                                        {emailRows.map(item => <li key={item.deliveryId}>
                                            <button type="button" aria-pressed={emailDetail?.deliveryId === item.deliveryId}
                                                onClick={() => setEmailDeliveryId(item.deliveryId)}
                                                className="block w-full min-w-0 px-4 py-3 text-left hover:bg-white/5 aria-pressed:bg-[#203d24]">
                                                <span className="flex flex-wrap items-baseline justify-between gap-x-2">
                                                    <strong className="break-all text-sm text-white">{item.recipientName}</strong>
                                                    <time dateTime={statusTime(item)} className="text-xs text-slate-300">{shortDateTime(statusTime(item))}</time>
                                                </span>
                                                <span className="mt-1 block text-xs capitalize text-slate-300">{statusLabel(item)}</span>
                                            </button>
                                        </li>)}
                                    </ul> : <p className="p-4 text-sm text-slate-300">No emails match this view.</p>}
                            </div>
                            <section aria-label="Email delivery details" className="min-w-0 p-4">
                                {emailDetail ? <>
                                    <p className="text-xs text-slate-300">Recipient</p>
                                    <h5 className="break-all text-lg font-bold text-white">{emailDetail.recipientName}</h5>
                                    <p className="mt-1 text-xs text-slate-300">{shortDateTime(statusTime(emailDetail))}</p>
                                    <p className="mt-4"><span className={`rounded-full border px-2 py-1 text-xs capitalize ${statusClasses(emailDetail)}`}>{statusLabel(emailDetail)}</span></p>
                                </> : <p className="text-sm text-slate-300">Select an email to see its delivery details.</p>}
                            </section>
                        </div>}
                    </div>
                </div>}
            </section>}
            {tab === 'Email' && emailComposeOpen && (
            <section className="min-w-0">
                <div className="rounded-2xl border border-white/10 bg-[#08120c] p-5 sm:p-6">
                    <h3 className="text-xl font-black text-white">
                        New email
                    </h3>
                    <p className="mt-2 text-sm leading-6 text-slate-400">
                        {isClub
                            ? 'Choose a player, message all players, or enter another contact.'
                            : 'Enter the contact details for the person you want to message.'}
                    </p>

                    {isClub && (
                        <div className="mt-5 grid grid-cols-1 gap-2 rounded-xl border border-white/10 bg-black/20 p-1.5 sm:grid-cols-3">
                            <button
                                type="button"
                                onClick={() => {
                                    setRecipientMode('player')
                                    setError(null)
                                }}
                                className={`inline-flex items-center justify-center gap-2 rounded-lg px-3 py-2.5 text-xs font-black transition ${
                                    recipientMode === 'player'
                                        ? 'bg-[#8cf566] text-[#061008]'
                                        : 'text-slate-400 hover:bg-white/5 hover:text-white'
                                }`}
                            >
                                <UserRound className="h-4 w-4" />
                                Player
                            </button>
                            <button
                                type="button"
                                onClick={() => {
                                    setRecipientMode('all_players')
                                    setError(null)
                                }}
                                className={`inline-flex items-center justify-center gap-2 rounded-lg px-3 py-2.5 text-xs font-black transition ${
                                    recipientMode === 'all_players'
                                        ? 'bg-[#8cf566] text-[#061008]'
                                        : 'text-slate-400 hover:bg-white/5 hover:text-white'
                                }`}
                            >
                                <UsersRound className="h-4 w-4" />
                                All players
                            </button>
                            <button
                                type="button"
                                onClick={() => {
                                    setRecipientMode('manual')
                                    setError(null)
                                }}
                                className={`inline-flex items-center justify-center gap-2 rounded-lg px-3 py-2.5 text-xs font-black transition ${
                                    recipientMode === 'manual'
                                        ? 'bg-[#8cf566] text-[#061008]'
                                        : 'text-slate-400 hover:bg-white/5 hover:text-white'
                                }`}
                            >
                                <Users className="h-4 w-4" />
                                Other contact
                            </button>
                        </div>
                    )}

                    <div className="mt-5 space-y-4">
                        {recipientMode === 'player' && isClub ? (
                            <>
                                <label className="block">
                                    <span className="text-xs font-black uppercase tracking-wide text-slate-500">
                                        Choose player
                                    </span>
                                    <select
                                        value={selectedDirectoryKey}
                                        onChange={(event) => {
                                            setSelectedDirectoryKey(
                                                event.target.value,
                                            )
                                            setError(null)
                                        }}
                                        className="mt-2 w-full rounded-xl border border-white/10 bg-[#0b1710] px-4 py-3 text-sm font-semibold text-white outline-none focus:border-[#8cf566]/60"
                                        disabled={
                                            loading ||
                                            registeredPlayers.length === 0
                                        }
                                    >
                                        {registeredPlayers.length === 0 && (
                                            <option value="">
                                                No players found
                                            </option>
                                        )}
                                        {registeredPlayers.map((recipient) => (
                                            <option
                                                key={recipient.key}
                                                value={recipient.key}
                                            >
                                                {recipient.recipientName}
                                                {recipient.teamNames.length > 0
                                                    ? ` · ${recipient.teamNames.join(', ')}`
                                                    : ''}
                                            </option>
                                        ))}
                                    </select>
                                </label>

                                {selectedDirectoryRecipient && (
                                    <div className="rounded-xl border border-white/10 bg-black/20 p-4">
                                        <p className="font-black text-white">
                                            {selectedDirectoryRecipient.recipientName}
                                        </p>
                                        {selectedDirectoryRecipient.teamNames.length > 0 && (
                                            <p className="mt-1 text-xs text-slate-500">
                                                {selectedDirectoryRecipient.teamNames.join(' · ')}
                                            </p>
                                        )}
                                        <div className="mt-3 flex flex-wrap gap-2">
                                            {selectedDirectoryRecipient.email && (
                                                <span className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/5 px-2.5 py-1 text-xs font-semibold text-slate-300">
                                                    <Mail className="h-3.5 w-3.5 text-[#8cf566]" />
                                                    Email available
                                                </span>
                                            )}
                                            {(selectedDirectoryRecipient.phone ||
                                                selectedDirectoryRecipient.whatsappPhone) && (
                                                <span className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/5 px-2.5 py-1 text-xs font-semibold text-slate-300">
                                                    <Smartphone className="h-3.5 w-3.5 text-[#8cf566]" />
                                                    Mobile available
                                                </span>
                                            )}
                                            {!selectedDirectoryRecipient.email &&
                                                !selectedDirectoryRecipient.phone &&
                                                !selectedDirectoryRecipient.whatsappPhone && (
                                                    <span className="text-xs font-semibold text-amber-200">
                                                        No email or mobile number is stored for this player.
                                                    </span>
                                                )}
                                        </div>
                                    </div>
                                )}
                            </>
                        ) : recipientMode === 'all_players' && isClub ? (
                            <div className="rounded-xl border border-white/10 bg-black/20 p-4">
                                <div className="flex items-start gap-3">
                                    <div className="rounded-xl bg-[#8cf566]/10 p-2 text-[#8cf566]">
                                        <UsersRound className="h-5 w-5" />
                                    </div>
                                    <div>
                                        <p className="font-black text-white">
                                            {registeredPlayers.length} player{registeredPlayers.length === 1 ? '' : 's'} selected
                                        </p>
                                        <p className="mt-1 text-xs leading-5 text-slate-400">
                                            {playerEmailCount} with email · {playerMobileCount} with mobile
                                        </p>
                                        {registeredPlayers.length === 0 && (
                                            <p className="mt-2 text-xs font-semibold text-amber-200">
                                                Add players to the squad before using this option.
                                            </p>
                                        )}
                                    </div>
                                </div>
                            </div>
                        ) : (
                            <>
                                <label className="block">
                                    <span className="text-xs font-black uppercase tracking-wide text-slate-500">
                                        Name (optional)
                                    </span>
                                    <input
                                        value={recipientName}
                                        onChange={(event) =>
                                            setRecipientName(event.target.value)
                                        }
                                        className="mt-2 w-full rounded-xl border border-white/10 bg-black/20 px-4 py-3 text-sm text-white outline-none focus:border-[#8cf566]/60"
                                        placeholder="e.g. Club Secretary"
                                    />
                                </label>
                                <div className="grid gap-4 sm:grid-cols-2">
                                    <label className="block">
                                        <span className="text-xs font-black uppercase tracking-wide text-slate-500">
                                            Email
                                        </span>
                                        <input
                                            type="email"
                                            value={email}
                                            onChange={(event) =>
                                                setEmail(event.target.value)
                                            }
                                            className="mt-2 w-full rounded-xl border border-white/10 bg-black/20 px-4 py-3 text-sm text-white outline-none focus:border-[#8cf566]/60"
                                            placeholder="name@example.com"
                                        />
                                    </label>
                                    <label className="block">
                                        <span className="text-xs font-black uppercase tracking-wide text-slate-500">
                                            Mobile
                                        </span>
                                        <input
                                            value={phone}
                                            onChange={(event) =>
                                                setPhone(event.target.value)
                                            }
                                            className="mt-2 w-full rounded-xl border border-white/10 bg-black/20 px-4 py-3 text-sm text-white outline-none focus:border-[#8cf566]/60"
                                            placeholder="+44… or 07…"
                                        />
                                    </label>
                                </div>
                            </>
                        )}



                        <button
                            type="button"
                            onClick={openComposer}
                            disabled={
                                loading ||
                                !activeRecipients.some(recipient => Boolean(recipient.email))
                            }
                            className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#8cf566] px-4 py-3 text-sm font-black text-[#061008] transition hover:brightness-105 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                            <MessagesSquare className="h-4 w-4" />
                            Continue to email
                        </button>

                    </div>
                </div>

            </section>)}
            <CommunicationComposerModal
                open={composerOpen}
                organisationId={currentOrganisation.id}
                organisationName={currentOrganisation.name}
                recipients={replyRecipient ? [replyRecipient] : activeRecipients}
                defaultTemplateCode="general_operational_message"
                sourceType="manual_message"
                title={replyRecipient ? "Review message" : "New email"}
                fixedChannel={replyRecipient ? undefined : "email"}
                onClose={() => { setComposerOpen(false); setReplyRecipient(null) }}
                onSent={() => {
                    setComposerOpen(false)
                    setReplyRecipient(null)

                    if (!replyRecipient) openEmailFolder('Sent')
                    setEmailComposeOpen(false)
                    void load(true)
                }}
            />
        </div>
    )
}
