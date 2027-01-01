import { SentEmailContent } from './SentEmailContent'
import { MailboxActions, useMailboxFolders } from './MailboxActions'
import type { RegistrationCommunication } from '../Registrations/registrationCommunication'
import './communicationsCentre.css'
import { supabase } from '../../../lib/supabaseClient'
import { whatsAppConnectionService } from '../../../services/whatsAppConnectionService'
import { ClubWhatsAppInbox } from './ClubWhatsAppInbox'
import { ClubEmailSettings } from './ClubEmailSettings'
import { ClubReceivedEmail } from './ClubReceivedEmail'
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
    { name: 'Archive', icon: Archive },
    { name: 'Trash', icon: Trash2 },
] as const
type EmailFolder = (typeof emailFolders)[number]['name']
const outboxStatuses = new Set(['queued', 'delivery_delayed'])
const failedStatuses = new Set(['failed', 'bounced', 'complained', 'skipped'])

function emailFolderFor(item: CommunicationHistoryItem): EmailFolder {
    if (outboxStatuses.has(item.status)) return 'Outbox'
    if (failedStatuses.has(item.status)) return 'Failed'
    return 'Sent'
}

const centreTabs = ['Overview', 'Email', 'WhatsApp'] as const
type CentreTab = typeof centreTabs[number]
function savedCentreTab(organisationId: string | null): CentreTab {
    const saved = localStorage.getItem('thq-communications-tab:' + organisationId)
    return centreTabs.find(tab => tab === saved) ?? 'Overview'
}

export function CommunicationsManager({ notificationRevision = 0, sourceKey, onWhatsAppSetup, registrationDraft, onRegistrationReturn }: { registrationDraft?: RegistrationCommunication; onRegistrationReturn?: () => void; notificationRevision?: number; sourceKey?: string; onWhatsAppSetup?: () => void }) {
    const { currentOrganisation, currentRole } = useOrganisation()
    const organisationId = currentOrganisation?.id ?? null
    const isClub =
        currentOrganisation?.organisation_type === 'club'

    const [tab, setTab] = useState<CentreTab>(() => registrationDraft ? (registrationDraft.channel === 'email' ? 'Email' : 'WhatsApp') : savedCentreTab(organisationId))
    const [pendingTemplates, setPendingTemplates] = useState<number | null>(null)
    const [whatsAppUnread, setWhatsAppUnread] = useState<number | null>(null)
    const [emailSearch, setEmailSearch] = useState('')
    const [emailFolder, setEmailFolder] = useState<EmailFolder>('Inbox')
    const [emailSettingsOpen, setEmailSettingsOpen] = useState(false)
    const [registrationComposerOpen, setRegistrationComposerOpen] = useState(Boolean(registrationDraft))
    const [emailComposeOpen, setEmailComposeOpen] = useState(false)
    useEffect(() => {
        if (!registrationDraft) return
        setTab(registrationDraft.channel === 'email' ? 'Email' : 'WhatsApp')
        setRegistrationComposerOpen(true)
    }, [registrationDraft])
    const [emailDeliveryId, setEmailDeliveryId] = useState<string>()
    const [checkedEmail, setCheckedEmail] = useState<string[]>([])
    function selectTab(next: CentreTab) {
        setTab(next)
        localStorage.setItem('thq-communications-tab:' + organisationId, next)
    }
    useEffect(() => {
        setTab(registrationDraft ? (registrationDraft.channel === 'email' ? 'Email' : 'WhatsApp') : sourceKey ? 'WhatsApp' : savedCentreTab(organisationId))
        setEmailSearch('')
        setEmailFolder('Inbox')
        setEmailComposeOpen(false)
        setEmailDeliveryId(undefined)
    }, [organisationId, sourceKey])
    useEffect(() => {
        let active = true
        setPendingTemplates(null)
        if (organisationId && tab === 'Overview') {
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
    const [showWhatsAppTest, setShowWhatsAppTest] = useState(false)
    const [composerOpen, setComposerOpen] = useState(false)
    const [managedComposerOpen, setManagedComposerOpen] = useState(false)
    const [managedContactKey, setManagedContactKey] = useState('')
    const [replyRecipient, setReplyRecipient] = useState<CommunicationRecipientDraft | null>(null)
    const whatsappProvider = providers.find(item => item.channel === 'whatsapp')
    const canPrepareWhatsApp = whatsappProvider?.configured && !whatsappProvider.dryRun && !whatsappProvider.activationRequired

    const [recipientMode, setRecipientMode] =
        useState<RecipientMode>('manual')
    const [selectedDirectoryKey, setSelectedDirectoryKey] =
        useState('')
    const [recipientName, setRecipientName] = useState('')
    const [email, setEmail] = useState('')
    const [phone, setPhone] = useState('')

    useEffect(() => {
        setRecipientMode('manual')
        setSelectedDirectoryKey('')
        setRecipientName('')
        setEmail('')
        setPhone('')
        setComposerOpen(false)
        setManagedComposerOpen(false)
        setManagedContactKey('')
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

                    return ''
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

            if (!isValidEmail(trimmedEmail) || !isValidPhone(trimmedPhone)) {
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

    const academyAnnouncement = directory.some(item => item.kind === 'announcement_scope')
    const managedContacts = directory.filter(item => (!whatsappProvider?.academyPilot || item.contactId === whatsappProvider.academyPilot.contactId) && item.contactId && (item.whatsappPhone || item.phone) &&
        (item.kind === 'contact' || item.kind === 'player'))
    const managedContact = managedContacts.find(item => item.key === managedContactKey)

    const activeRecipients = useMemo<
        CommunicationRecipientDraft[]
    >(() => {
        if (recipientMode === 'all_players') {
            const announcementRecipients = directory.filter(item => item.kind === 'announcement')
            return (academyAnnouncement ? announcementRecipients : registeredPlayers).map(toDraft)
        }

        if (recipientMode === 'player') {
            return selectedDirectoryRecipient
                ? [toDraft(selectedDirectoryRecipient)]
                : []
        }

        return manualRecipient ? [manualRecipient] : []
    }, [
        academyAnnouncement,
        manualRecipient,
        recipientMode,
        directory,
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
    const deliveryKey = (id: string) => 'delivery:' + id
    const emailHistory = history.filter(item => item.channel === 'email').slice(0,200)
    const mailbox = useMailboxFolders(isClub ? organisationId : null,'email',emailHistory.map(item=>deliveryKey(item.deliveryId)))
    const managementFolder = emailFolder === 'Archive' ? 'archive' : emailFolder === 'Trash' ? 'trash' : 'active'
    const emailRows = emailHistory.filter(item => {
        const storedFolder=mailbox.folders[deliveryKey(item.deliveryId)] ?? 'active'
        return (!isClub || mailbox.ready) && storedFolder===managementFolder
            && (managementFolder!=='active' || emailFolderFor(item)===emailFolder)
            && [item.recipientName,statusLabel(item)].some(value=>value.toLowerCase().includes(search))
    })
    const visibleKeys=emailRows.map(item=>deliveryKey(item.deliveryId))
    const checkedVisible=visibleKeys.filter(key=>checkedEmail.includes(key))
    const emailDetail = emailRows.find(item => item.deliveryId === emailDeliveryId)
    function openEmailFolder(folder: EmailFolder) {
        setEmailFolder(folder)
        setEmailSearch('')
        setEmailDeliveryId(undefined)
        setCheckedEmail([])
    }


    if (!currentOrganisation) {
        return (
            <div className="rounded-3xl border border-white/10 bg-[var(--thq-admin-background)] p-10 text-center text-slate-400">
                Select an organisation before using TournamentHQ Communications.
            </div>
        )
    }

    const emailRecipientControls = <section aria-label="Email recipients">
        <p className="text-sm">Choose a club recipient or enter an Email address.</p>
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
                                {activeRecipients.length} {academyAnnouncement ? 'eligible email' : 'player'}{activeRecipients.length === 1 ? '' : 's'} selected
                            </p>
                            <p className="mt-1 text-xs leading-5 text-slate-400">
                                {academyAnnouncement ? 'One message per eligible email address' : `${playerEmailCount} with email · ${playerMobileCount} with mobile`}
                            </p>
                            {activeRecipients.length === 0 && (
                                <p className="mt-2 text-xs font-semibold text-amber-200">
                                    No eligible recipients are available for this announcement.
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



        </div>
    </section>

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

            <nav aria-label="Communications Centre" className="grid grid-cols-3 gap-2 rounded-2xl border border-white/10 bg-[#0b1911] p-2">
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
                        ['Pending Meta approvals', pendingTemplates ?? 'Unavailable', 'WhatsApp'],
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
                {whatsappProvider?.sharedAvailable && <div className="flex flex-wrap items-end gap-3">
                    {whatsappProvider.academyPilot && <p role="status" className="w-full">Academy pilot · One live fixture update to the approved staff contact. General sending remains paused.</p>}
                    <label className="text-sm">Club contact
                        <select value={managedContactKey} onChange={event => setManagedContactKey(event.target.value)}
                            className="mt-1 block rounded-lg border border-white/15 bg-[var(--thq-admin-surface)] p-2">
                            <option value="">Choose one contact</option>
                            {managedContacts.map(item => <option key={item.key} value={item.key}>{item.recipientName}</option>)}
                        </select>
                    </label>
                    <button type="button" disabled={!managedContact || managedComposerOpen || composerOpen || registrationComposerOpen}
                        onClick={() => setManagedComposerOpen(true)}
                        className="rounded-lg bg-lime-400 px-3 py-2 text-sm font-bold text-[#142008] disabled:opacity-50">Compose shared WhatsApp</button>
                </div>}
                {onWhatsAppSetup && <button type="button" className="mb-3 rounded-lg border border-white/15 px-3 py-2 text-sm font-bold text-lime-300" onClick={onWhatsAppSetup}>WhatsApp Setup</button>}
                {!canPrepareWhatsApp && <div className="flex flex-wrap items-center gap-3">
                    <button type="button" disabled className="rounded-lg border border-white/15 px-3 py-2 text-sm text-slate-400">New message</button>
                    <p role="status" className="text-sm text-slate-300">{!whatsappProvider?.configured ? 'Verify the WhatsApp connection before composing.' : whatsappProvider.dryRun ? 'WhatsApp delivery is paused.' : 'General sending is inactive. Complete the authorised handset test first.'}</p>
                </div>}
                {onWhatsAppSetup && <button type="button" className="rounded-lg border border-white/15 px-3 py-2 text-sm font-bold text-lime-300" aria-expanded={showWhatsAppTest} onClick={() => setShowWhatsAppTest(open => !open)}>Readiness and controlled test</button>}
                {onWhatsAppSetup && showWhatsAppTest && <WhatsAppConnectionPanel key={organisationId} organisationId={organisationId} initialView="test" />}
                <div className="min-w-0">
                        <ClubWhatsAppInbox key={organisationId} organisationId={organisationId} revision={notificationRevision} sourceKey={sourceKey}
                            prepareReply={canPrepareWhatsApp ? (replyPhone, name) => {
                                setReplyRecipient({ recipientName: name || replyPhone, phone: replyPhone, whatsappPhone: replyPhone })
                                setComposerOpen(true)
                            } : undefined} />
                </div>
            </section>}
            {tab === 'Email' && emailSettingsOpen && organisationId && currentRole === 'super_admin' && <ClubEmailSettings key={organisationId} organisationId={organisationId} />}
            {tab === 'Email' && <section className="min-w-0 rounded-2xl border border-white/10 bg-[#0b1911] p-3 sm:p-4">
                <header className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-4">
                    <h3 className="flex items-center gap-2 text-lg font-bold text-white"><Mail className="h-5 w-5 text-lime-300" />Club Email</h3>
                    {currentRole === 'super_admin' && <button type="button" className="rounded-lg px-3 py-2 text-sm text-lime-300" aria-expanded={emailSettingsOpen} onClick={() => setEmailSettingsOpen(value => !value)}>Email Settings</button>}
                    <button type="button" disabled={emailComposeOpen || registrationComposerOpen} onClick={() => {
                        setRecipientMode('manual'); setSelectedDirectoryKey(''); setRecipientName(''); setEmail(''); setPhone('')
                        setEmailComposeOpen(true)
                    }}
                        className="inline-flex items-center gap-2 rounded-lg bg-[#8cf566] px-4 py-2 text-sm font-bold text-[#061008]">
                        <MailPlus className="h-4 w-4" /> Compose email
                    </button>
                </header>
                {!emailComposeOpen && !registrationComposerOpen && <div className="mt-4 grid min-w-0 gap-3 md:grid-cols-[10rem_minmax(0,1fr)] xl:grid-cols-[12rem_minmax(0,1fr)]">
                    <nav aria-label="Email folders" className="flex flex-wrap content-start gap-1 md:flex-col">
                        {emailFolders.map(({ name, icon: Icon }) => <button key={name} type="button"
                            aria-pressed={name === emailFolder} onClick={() => openEmailFolder(name)}
                            className="flex min-w-0 items-center gap-2 rounded-lg px-3 py-2 text-left text-sm text-slate-200 hover:bg-white/5 aria-pressed:bg-[var(--thq-admin-surface-elevated)] aria-pressed:font-semibold aria-pressed:text-lime-200">
                            <Icon className="h-4 w-4 shrink-0" /> {name}
                        </button>)}
                    </nav>
                    <div className="min-w-0 space-y-3">
                        {isClub && organisationId && (emailFolder === 'Inbox' || emailFolder === 'Archive' || emailFolder === 'Trash') &&
                            <ClubReceivedEmail key={organisationId + emailFolder} organisationId={organisationId}
                                folder={emailFolder === 'Archive' ? 'archive' : emailFolder === 'Trash' ? 'trash' : 'active'} />}
                        {(!isClub || emailFolder !== 'Inbox') && <>
                        <input type="search" value={emailSearch} onChange={event => {setEmailSearch(event.target.value);setCheckedEmail([])}}
                            aria-label="Search emails" placeholder="Search emails…" disabled={Boolean(unavailableFolder)}
                            className="w-full rounded-lg border border-white/15 bg-[#142019] p-3 text-sm disabled:opacity-55" />
                        <div className="flex items-center justify-between gap-2">
                            <h4 className="font-bold text-white">{emailFolder}</h4>
                            {!unavailableFolder && <button type="button" aria-label="Refresh email deliveries" disabled={refreshing}
                                onClick={() => void load(true)} className="rounded-lg p-2 hover:bg-white/5 disabled:opacity-50">
                                <RefreshCw className="h-4 w-4" />
                            </button>}
                        </div>
                        {isClub && !unavailableFolder && <>
                            {mailbox.status && <p role="status">{mailbox.status}</p>}
                            {mailbox.ready && <div className="flex flex-wrap items-center gap-3">
                                <label className="flex items-center gap-2 text-sm">
                                    <input type="checkbox" className="accent-[var(--thq-admin-accent)]" disabled={!visibleKeys.length || mailbox.busy}
                                        checked={visibleKeys.length>0 && checkedVisible.length===visibleKeys.length}
                                        onChange={event=>setCheckedEmail(event.target.checked ? visibleKeys : [])} />
                                    Select all visible emails
                                </label>
                                <MailboxActions folder={managementFolder} items={checkedVisible} busy={mailbox.busy}
                                    allowEmptyTrash move={async (...args)=>{
                                        const changed=await mailbox.move(...args)
                                        if(changed){setCheckedEmail([]);setEmailDeliveryId(undefined)}
                                        return changed
                                    }} />
                            </div>}
                        </>}
                        {unavailableFolder ? <div className="space-y-2 rounded-xl border border-white/15 p-6 text-center">
                            <FolderIcon className="mx-auto h-7 w-7 text-slate-300" />
                            <p className="font-semibold text-white">{emailFolder === 'Inbox' ? 'Incoming email' : emailFolder}</p>
                            <p className="text-sm text-slate-300">{unavailableFolder}</p>
                        </div> : <div className="grid min-w-0 divide-y divide-white/10 overflow-hidden rounded-xl border border-white/10 xl:grid-cols-2 xl:divide-x xl:divide-y-0">
                            <div className="min-w-0">
                                {loading ? <p role="status" className="p-4 text-sm text-slate-300">Loading emails…</p> : emailRows.length
                                    ? <ul className="max-h-[26rem] divide-y divide-white/10 overflow-y-auto">
                                        {emailRows.map(item => <li key={item.deliveryId} className="flex items-center">
                                            {isClub && <input type="checkbox" className="ml-3 accent-[var(--thq-admin-accent)]"
                                                aria-label={'Select email to '+item.recipientName}
                                                checked={checkedEmail.includes(deliveryKey(item.deliveryId))}
                                                disabled={mailbox.busy}
                                                onChange={event=>setCheckedEmail(current=>event.target.checked
                                                    ? [...current,deliveryKey(item.deliveryId)]
                                                    : current.filter(key=>key!==deliveryKey(item.deliveryId)))} />}
                                            <button type="button" aria-pressed={emailDetail?.deliveryId === item.deliveryId}
                                                onClick={() => setEmailDeliveryId(item.deliveryId)}
                                                className="block w-full min-w-0 px-4 py-3 text-left hover:bg-white/5 aria-pressed:bg-[var(--thq-admin-surface-elevated)]">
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
                                    {isClub && <MailboxActions folder={managementFolder} items={[deliveryKey(emailDetail.deliveryId)]} busy={mailbox.busy}
                                        move={async (...args)=>{
                                            const changed=await mailbox.move(...args)
                                            if(changed){setCheckedEmail([]);setEmailDeliveryId(undefined)}
                                            return changed
                                        }} />}
                                    {organisationId && <SentEmailContent key={organisationId + ':' + emailDetail.deliveryId}
                                        organisationId={organisationId} deliveryId={emailDetail.deliveryId} />}
                                </> : <p className="text-sm text-slate-300">Select an email to see its delivery details.</p>}
                            </section>
                        </div>}
                        </>}
                    </div>
                </div>}
            </section>}
            {emailComposeOpen && !registrationDraft && <div hidden={tab !== 'Email'}><CommunicationComposerModal
                open inline organisationId={currentOrganisation.id} organisationName={currentOrganisation.name}
                recipients={activeRecipients} recipientControls={emailRecipientControls}
                defaultTemplateCode="general_operational_message" fixedChannel="email" title="New email"
                sourceType={academyAnnouncement && recipientMode === 'all_players' ? 'club_announcement' : 'manual_message'}
                onClose={() => setEmailComposeOpen(false)}
                onSent={() => { openEmailFolder('Sent'); setEmailComposeOpen(false); void load(true) }}
            /></div>}
            {registrationDraft && <CommunicationComposerModal
                key={registrationDraft.linkId + ':' + registrationDraft.channel}
                open={registrationComposerOpen} inline
                organisationId={currentOrganisation.id}
                organisationName={currentOrganisation.name}
                recipients={[]}
                title={registrationDraft.correction ? "Registration correction request" : "Registration invitation"}
                fixedChannel={registrationDraft.channel}
                registrationDraft={registrationDraft}

                sourceType={registrationDraft.correction ? "registration_correction" : "registration_invitation"}
                sourceId={registrationDraft.correction?.applicationId ?? registrationDraft.linkId}
                onClose={() => { setRegistrationComposerOpen(false); onRegistrationReturn?.() }}
                onSent={() => {
                    setRegistrationComposerOpen(false)
                    if (onRegistrationReturn) onRegistrationReturn()
                    else if (registrationDraft.channel === 'email') openEmailFolder('Sent')
                    void load(true)
                }}
            />}
            {managedComposerOpen && managedContact && <CommunicationComposerModal
                key={managedContact.key} open organisationId={currentOrganisation.id} organisationName={currentOrganisation.name}
                recipients={[toDraft(managedContact)]} defaultTemplateCode="general_operational_message"
                fixedChannel="whatsapp" initialWhatsAppSenderModel="managed_shared" sourceType="manual_message"
                title="Compose WhatsApp" onClose={() => setManagedComposerOpen(false)}
                onSent={() => { setManagedComposerOpen(false); void load(true) }}
            />}
            <CommunicationComposerModal
                open={composerOpen}
                organisationId={currentOrganisation.id}
                organisationName={currentOrganisation.name}
                recipients={replyRecipient ? [replyRecipient] : activeRecipients}
                defaultTemplateCode="general_operational_message"
                sourceType={academyAnnouncement && !replyRecipient && recipientMode === 'all_players' ? 'club_announcement' : 'manual_message'}
                title={replyRecipient ? "Review message" : "New email"}
                fixedChannel={replyRecipient ? "whatsapp" : "email"}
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
