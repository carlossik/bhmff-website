import type { RegistrationCommunication } from './admin/Registrations/registrationCommunication'
import { usePendingRegistrations } from './admin/Registrations/usePendingRegistrations'
import { ACADEMY_PILOT_ORG } from '../multisport/pilot'
import { ClubMatchWorkspace } from '../multisport/ClubMatchWorkspace'
import { ClubRegistrations } from './admin/Registrations/ClubRegistrations'
import { ClubCalendarManager } from './admin/Calendar/ClubCalendarManager'
import { NextSessionCard } from './admin/Calendar/NextSessionCard'
import { BexleyPilotManager } from './admin/PlatformOperations/BexleyPilotManager'
import { SiteVisitorStats } from './admin/SiteVisitorStats'
import {
    useCallback,
    useEffect,
    useMemo,
    useRef,
    useState,
} from 'react'
import type { LucideIcon } from 'lucide-react'
import { Gavel } from 'lucide-react'
import OfficialsPage from '../pages/OfficialsPage'
import {
    Activity,
    BadgeCheck,
    Banknote,
    BarChart3,
    Bot,
    Building2,
    CalendarDays,
    ChevronDown,
    CircleAlert,
    CircleUserRound,
    ClipboardList,
    CreditCard,
    ExternalLink,
    Flag,
    Handshake,
    Image,
    Layers3,
    LayoutDashboard,
    Mail,
    MessagesSquare,
    MapPin,
    Newspaper,
    Palette,
    Shield,
    ScrollText,
    Sparkles,
    Target,
    Trophy,
    UserPlus,
    Users,
} from 'lucide-react'

import { AITournamentDirector } from './admin/AITournamentDirector/AITournamentDirector'
import CompetitionManager from './admin/Competitions/CompetitionManager'
import { MediaManager } from './admin/Media/MediaManager'
import { supabase } from '../lib/supabaseClient'
import { ClubsManager } from './admin/Clubs/ClubsManager'
import { TeamsManager } from './admin/Teams/TeamsManager'
import ClubSeasonsManager from './admin/Seasons/ClubSeasonsManager'
import { SquadManager } from './admin/Squad/SquadManager'
import { TrialCentreManager } from './admin/TrialCentre/TrialCentreManager'
import { FixturesManager } from './admin/Fixtures/FixturesManager'
import { ClubMatchCentre } from './admin/MatchCentre/ClubMatchCentre'
import { VenuesManager } from './admin/Venues/VenuesManager'
import { ResultsManager } from './admin/Results/ResultsManager'
import type { DbTeam } from './admin/Teams/teamTypes'
import { GoalsManager } from './admin/Goals/GoalsManager'
import { GroupsManager } from './admin/Groups/GroupsManager'
import { SponsorsManager } from './admin/Sponsors/SponsorsManager'
import { ArticlesManager } from './admin/Articles/ArticlesManager'
import { EnquiriesManager } from './admin/Enquiries/EnquiriesManager'
import { TournamentGenerator } from './admin/TournamentGenerator/TournamentGenerator'
import { UserManagement } from './admin/Users/UserManagement'
import OrganisationManager from './admin/Organisations/OrganisationManager'
import { ClubProfileWebsiteManager } from './admin/ClubProfile/ClubProfileWebsiteManager'
import { AdminHeader } from './admin/AdminHeader'
import { AdminNotificationBell, useAdminNotifications, type AdminNotification } from './admin/AdminNotifications'
import { CompetitionTeamsManager } from './admin/CompetitionTeams/CompetitionTeamsManager'
import { CompetitionRulesManager } from './admin/CompetitionRules/CompetitionRulesManager'
import { CompetitionRulesGate } from './admin/CompetitionRules/CompetitionRulesGate'
import { SupportCentre } from './admin/PlatformOperations/SupportCentre'
import { CustomerCommunications } from './admin/PlatformOperations/CustomerCommunications'
import { PlatformOperationsDashboard } from './admin/PlatformOperations/PlatformOperationsDashboard'
import { ClubFinanceDashboard } from './admin/ClubFinance/ClubFinanceDashboard'
import { CommunicationsManager } from './admin/Communications/CommunicationsManager'
import { ClubWhatsAppSetup } from './admin/Communications/WhatsAppConnectionPanel'
import { TournamentCommunications } from './admin/Communications/TournamentCommunications'
import { TournamentHQBrand } from './common/TournamentHQBrand'
import '../styles/adminTournamentHQTheme.css'
import '../styles/adminAppearance.css'

import {
    getOrganisationPublicSiteUrl,
} from '../config/organisationContent'

import {
    canAccessModule,
    formatAdminRole,
    type AdminModule,
    type AdminProfile,
    type SubscriptionPlan,
    type SubscriptionStatus,
} from '../services/accessControl'

import { useOrganisation } from '../context/OrganisationContext'
import { useCompetition } from '../contexts/CompetitionContext'
import {
    captureProductionIssue,
    installProductionTelemetry,
} from '../services/productionTelemetry'

type NavigationSectionId =
    | 'overview'
    | 'communications'
    | 'competition'
    | 'tools'
    | 'operations'
    | 'finance'
    | 'content'
    | 'platform'
    | 'administration'

type NavigationItem = {
    module: AdminModule
    icon: LucideIcon
    featured?: boolean
}

type NavigationSection = {
    id: NavigationSectionId
    title: string
    icon: LucideIcon
    items: readonly NavigationItem[]
}

const navigationSections: readonly NavigationSection[] = [
    {
        id: 'overview',
        title: 'Overview',
        icon: LayoutDashboard,
        items: [
            {
                module: 'Dashboard',
                icon: LayoutDashboard,
            },
        ],
    },
    {
        id: 'communications',
        title: 'Communications',
        icon: MessagesSquare,
        items: [
            {
                module: 'Communications',
                icon: MessagesSquare,
                featured: true,
            },
            {
                module: 'Customer Communications',
                icon: Mail,
            },
            { module: 'Customer Support Centre', icon: MessagesSquare },
        ],
    },
    {
        id: 'competition',
        title: 'Competition Setup',
        icon: Trophy,
        items: [
            {
                module: 'Organisations',
                icon: Building2,
            },
            {
                module: 'Club Profile & Website',
                icon: Palette,
            },
            {
                module: 'Competitions',
                icon: Trophy,
            },
            {
                module: 'Tournament Rules',
                icon: ScrollText,
                featured: true,
            },
            {
                module: 'Seasons',
                icon: CalendarDays,
            },
            {
                module: 'Squad',
                icon: Users,
            },
            {
                module: 'Registrations',
                icon: ClipboardList,
            },
            {
                module: 'Trial Centre',
                icon: UserPlus,
                featured: true,
            },
            {
                module: 'Clubs',
                icon: Shield,
            },
            {
                module: 'Teams',
                icon: Users,
            },
            {
                module: 'Competition Teams',
                icon: Flag,
            },
            {
                module: 'Groups',
                icon: Layers3,
            },
            {
                module: 'Venues',
                icon: MapPin,
            },
            {
                module: 'Sports Officials',
                icon: Gavel,
            },
        ],
    },
    {
        id: 'tools',
        title: 'Tournament Tools',
        icon: Sparkles,
        items: [
            {
                module: 'AI Tournament Director',
                icon: Bot,
                featured: true,
            },
            {
                module: 'Auto Fixture Generator',
                icon: CalendarDays,
            },
        ],
    },
    {
        id: 'operations',
        title: 'Match Operations',
        icon: CalendarDays,
        items: [
            {
                module: 'Calendar',
                icon: CalendarDays,
            },
            {
                module: 'Fixtures',
                icon: CalendarDays,
            },
            {
                module: 'Match Centre',
                icon: ClipboardList,
                featured: true,
            },
            {
                module: 'Results',
                icon: BarChart3,
            },
            {
                module: 'Goals',
                icon: Target,
            },
        ],
    },
    {
        id: 'finance',
        title: 'Finance',
        icon: Banknote,
        items: [
            {
                module: 'Club Finance',
                icon: Banknote,
                featured: true,
            },
        ],
    },
    {
        id: 'content',
        title: 'Content & Commercial',
        icon: Newspaper,
        items: [
            {
                module: 'Sponsors',
                icon: Handshake,
            },
            {
                module: 'Articles',
                icon: Newspaper,
            },
            {
                module: 'Media',
                icon: Image,
            },
            {
                module: 'Enquiries',
                icon: Mail,
            },
        ],
    },
    {
        id: 'platform',
        title: 'TournamentHQ Platform',
        icon: Activity,
        items: [
            {
                module: 'Platform Operations',
                icon: Activity,
            },
        ],
    },
    {
        id: 'administration',
        title: 'Administration',
        icon: CircleUserRound,
        items: [
            {
                module: 'User Access',
                icon: CircleUserRound,
            },
            { module: 'WhatsApp Setup', icon: MessagesSquare },
        ],
    },
]

const adminTabs: readonly AdminModule[] =
    navigationSections.flatMap((section) =>
        section.items.map((item) => item.module)
    )

const defaultExpandedSections: Record<
    NavigationSectionId,
    boolean
> = {
    overview: true,
    communications: true,
    competition: true,
    tools: true,
    operations: true,
    finance: true,
    content: false,
    platform: true,
    administration: true,
}

type AdminPortalProps = {
    profile: AdminProfile
    onLogout: () => void
}

type OrganisationDashboardStats = {
    clubs: number
    teams: number
    venues: number
    sponsors: number
    articles: number
    media: number
}

type CompetitionDashboardStats = {
    competitionTeams: number
    groups: number
    fixtures: number
    results: number
    goals: number
}

const emptyOrganisationStats: OrganisationDashboardStats = {
    clubs: 0,
    teams: 0,
    venues: 0,
    sponsors: 0,
    articles: 0,
    media: 0,
}

const emptyCompetitionStats: CompetitionDashboardStats = {
    competitionTeams: 0,
    groups: 0,
    fixtures: 0,
    results: 0,
    goals: 0,
}

type BillingPortalResponse = {
    url?: unknown
    error?: unknown
}

type BillingInterval =
    | 'monthly'
    | 'annual'

type BillingSummary = {
    hasBillingCustomer: boolean
    billingInterval: BillingInterval | null
    stripeStatus: string | null
    currentPeriodStart: string | null
    currentPeriodEnd: string | null
    cancelAtPeriodEnd: boolean
}

type BillingSummaryResponse = {
    billing?: unknown
    error?: unknown
}

function isRecord(
    value: unknown,
): value is Record<string, unknown> {
    return (
        typeof value === 'object' &&
        value !== null
    )
}

function parseBillingSummary(
    value: unknown,
): BillingSummary | null {
    if (value === null || value === undefined) {
        return null
    }

    if (!isRecord(value)) {
        throw new Error(
            'TournamentHQ returned an invalid billing summary.',
        )
    }

    const billingInterval =
        value.billingInterval

    if (
        billingInterval !== null &&
        billingInterval !== 'monthly' &&
        billingInterval !== 'annual'
    ) {
        throw new Error(
            'TournamentHQ returned an invalid billing interval.',
        )
    }

    const stripeStatus =
        value.stripeStatus
    const currentPeriodStart =
        value.currentPeriodStart
    const currentPeriodEnd =
        value.currentPeriodEnd

    if (
        typeof value.hasBillingCustomer !== 'boolean' ||
        typeof value.cancelAtPeriodEnd !== 'boolean' ||
        (
            stripeStatus !== null &&
            typeof stripeStatus !== 'string'
        ) ||
        (
            currentPeriodStart !== null &&
            typeof currentPeriodStart !== 'string'
        ) ||
        (
            currentPeriodEnd !== null &&
            typeof currentPeriodEnd !== 'string'
        )
    ) {
        throw new Error(
            'TournamentHQ returned incomplete billing information.',
        )
    }

    return {
        hasBillingCustomer:
            value.hasBillingCustomer,
        billingInterval,
        stripeStatus,
        currentPeriodStart,
        currentPeriodEnd,
        cancelAtPeriodEnd:
            value.cancelAtPeriodEnd,
    }
}

function formatBillingDate(
    value: string | null,
): string | null {
    if (!value) {
        return null
    }

    const date = new Date(value)

    if (Number.isNaN(date.getTime())) {
        return null
    }

    return new Intl.DateTimeFormat(
        'en-GB',
        {
            day: 'numeric',
            month: 'long',
            year: 'numeric',
        },
    ).format(date)
}

function formatBillingInterval(
    interval: BillingInterval | null,
): string | null {
    if (interval === 'monthly') {
        return 'Monthly billing'
    }

    if (interval === 'annual') {
        return 'Annual billing'
    }

    return null
}

function formatSubscriptionPlan(
    plan: SubscriptionPlan,
): string {
    return plan
        .split('_')
        .map(
            (word) =>
                word.charAt(0).toUpperCase() +
                word.slice(1),
        )
        .join(' ')
}

function formatSubscriptionStatus(
    status: SubscriptionStatus,
): string {
    if (status === 'past_due') {
        return 'Past Due'
    }

    return status
        .split('_')
        .map(
            (word) =>
                word.charAt(0).toUpperCase() +
                word.slice(1),
        )
        .join(' ')
}

function getSubscriptionStatusClasses(
    status: SubscriptionStatus,
): string {
    if (status === 'active') {
        return 'border-lime-400/40 bg-lime-400/10 text-lime-300'
    }

    if (
        status === 'past_due' ||
        status === 'suspended'
    ) {
        return 'border-amber-400/40 bg-amber-400/10 text-amber-200'
    }

    if (status === 'cancelled') {
        return 'border-rose-400/40 bg-rose-400/10 text-rose-200'
    }

    return 'border-sky-400/40 bg-sky-400/10 text-sky-200'
}

function getSubscriptionSummary(
    plan: SubscriptionPlan,
    status: SubscriptionStatus,
    billing: BillingSummary | null,
    trialEnd: string | null,
): string {
    const periodEnd =
        formatBillingDate(
            billing?.currentPeriodEnd ?? null,
        )
    const formattedTrialEnd =
        formatBillingDate(trialEnd)
    const planLabel =
        formatSubscriptionPlan(plan)

    if (status === 'trial') {
        return formattedTrialEnd
            ? `Your ${planLabel} 14-day free trial is active until ${formattedTrialEnd}. Your saved payment method will be charged when the trial ends unless you cancel before then.`
            : `Your ${planLabel} 14-day free trial is active. Your saved payment method will be charged automatically when the trial ends unless you cancel before then.`
    }

    if (
        status === 'active' &&
        billing?.cancelAtPeriodEnd
    ) {
        return periodEnd
            ? `Cancellation scheduled. ${planLabel} access remains available until ${periodEnd}.`
            : `Cancellation scheduled. ${planLabel} access remains available until the end of the current paid billing period.`
    }

    if (status === 'past_due') {
        return `Your ${planLabel} payment requires attention. Open billing to review the payment method and outstanding invoice.`
    }

    if (status === 'suspended') {
        return 'Subscription setup or payment recovery is incomplete. Your TournamentHQ data remains intact, but operational modules stay locked until billing is resolved.'
    }

    if (status === 'cancelled') {
        return `Your ${planLabel} subscription has ended. Your TournamentHQ data remains intact, but paid workspace features are locked until you restart a subscription.`
    }

    if (plan === 'professional') {
        if (periodEnd) {
            return `Your Professional subscription is active. The current billing period runs until ${periodEnd}.`
        }

        return 'Your Professional subscription is active with the paid TournamentHQ feature set and account limits.'
    }

    if (plan === 'enterprise') {
        return 'Your Enterprise workspace is active with organisation-specific limits and commercial terms.'
    }

    if (periodEnd) {
        return `Your Starter subscription is active. The current billing period runs until ${periodEnd}.`
    }

    return 'Your Starter subscription is active with the TournamentHQ Starter feature set and account limits.'
}

export function AdminPortal(props: AdminPortalProps) {
    const { currentMembership, currentOrganisation, currentRole } = useOrganisation()
    if (currentRole === 'delegated_admin') {
        if (!currentMembership || currentOrganisation?.organisation_type !== 'competition_organiser') {
            return <p>Access denied for the selected organisation.</p>
        }
        const profile = { ...props.profile, role: currentRole, currentMembership, currentOrganisation }
        return (
            <section id="admin" className="mx-auto max-w-[1600px] px-4 py-8">
                <AdminHeader profile={profile} onLogout={props.onLogout} />
                <DelegatedDashboard key={currentOrganisation.id} organisationId={currentOrganisation.id} />
            </section>
        )
    }
    return <OperationalAdminPortal {...props} />
}

function DelegatedDashboard({ organisationId }: { organisationId: string }) {
    const [assignments, setAssignments] = useState<{ club_id: string; participant_name: string }[]>()
    const [failed, setFailed] = useState(false)

    useEffect(() => {
        let cancelled = false
        async function loadAssignments() {
            const { data, error } = await supabase.rpc('list_my_delegated_assignments', {
                p_organisation: organisationId,
            })
            if (cancelled) return
            if (error) setFailed(true)
            else setAssignments(data ?? [])
        }
        void loadAssignments()
        return () => { cancelled = true }
    }, [organisationId])

    return (
        <section className="adminWorkspaceHeader">
            <h2>My assignments</h2>
            {failed ? <p role="alert">Could not load your assignments.</p>
                : !assignments ? <p role="status">Loading assignments…</p>
                : assignments.length === 0 ? <p>You have no active assignments.</p>
                : <ul>{assignments.map(row => <li key={row.club_id}>{row.participant_name}</li>)}</ul>}
        </section>
    )
}

function OperationalAdminPortal({
                                profile,
                                onLogout,
                            }: AdminPortalProps) {
    const {
        currentOrganisation,
        currentMembership,
        currentRole, organisationAccess, switchOrganisation,
    } = useOrganisation()

    const {
        currentCompetition,
        currentCompetitionId,
    } = useCompetition()

    const [activeTab, setActiveTab] =
        useState<AdminModule>('Dashboard')

    const [
        articleCreateRequestKey,
        setArticleCreateRequestKey,
    ] = useState(0)

    const [
        expandedSections,
        setExpandedSections,
    ] = useState(defaultExpandedSections)

    const [dbTeams, setDbTeams] =
        useState<DbTeam[]>([])

    const [
        organisationStats,
        setOrganisationStats,
    ] = useState<OrganisationDashboardStats>(
        emptyOrganisationStats
    )

    const [
        competitionStats,
        setCompetitionStats,
    ] = useState<CompetitionDashboardStats>(
        emptyCompetitionStats
    )

    const [enquiryCount, setEnquiryCount] =
        useState(0)

    const [
        organisationStatsLoading,
        setOrganisationStatsLoading,
    ] = useState(false)

    const [
        competitionStatsLoading,
        setCompetitionStatsLoading,
    ] = useState(false)

    const [
        billingPortalLoading,
        setBillingPortalLoading,
    ] = useState(false)

    const [
        billingPortalError,
        setBillingPortalError,
    ] = useState('')

    const [
        billingSummary,
        setBillingSummary,
    ] = useState<BillingSummary | null>(null)

    const [
        billingSummaryLoading,
        setBillingSummaryLoading,
    ] = useState(false)

    const [
        billingSummaryError,
        setBillingSummaryError,
    ] = useState('')

    const effectiveProfile =
        useMemo<AdminProfile>(
            () => ({
                ...profile,
                role:
                    currentRole ??
                    profile.role,
                currentOrganisation:
                    currentOrganisation ??
                    profile.currentOrganisation,
                currentMembership:
                    currentMembership ??
                    profile.currentMembership,
            }),
            [
                currentOrganisation,
                currentMembership,
                currentRole,
                profile,
            ]
        )

    const activeRole =
        effectiveProfile.role

    const organisationType =
        effectiveProfile.currentOrganisation.organisation_type

    const isClub =
        organisationType === 'club'

    const subscriptionPlan =
        effectiveProfile.currentOrganisation.subscription_plan

    const [squadTarget, setSquadTarget] = useState<{ organisationId: string; seasonId: string; teamId: string } | null>(null)
    const [platformWorkspace, setPlatformWorkspace] = useState(() => {
        if (!profile.isPlatformAdmin) return false
        const preference = sessionStorage.getItem('thq-admin-workspace')
        // Preserve a selected club on first visit after the workspace upgrade.
        return preference ? preference === 'platform' : profile.currentOrganisation.organisation_type !== 'club'
    })
    const platformWorkspaceActive = platformWorkspace && effectiveProfile.isPlatformAdmin
    const workspaceMembership = organisationAccess.find(access => access.organisation.id === currentOrganisation?.id)?.membership
    const canUseModule = useCallback(
        (module: AdminModule) => {
            if (module === 'Customer Support Centre') return platformWorkspaceActive
            if (platformWorkspaceActive) return ['Dashboard', 'Organisations', 'Platform Operations', 'Customer Communications'].includes(module)
            if (module === 'Platform Operations' || module === 'Customer Communications') return false
            // A platform operator must never borrow another member’s club role.
            if (module === 'Club Finance' && (!workspaceMembership?.active || workspaceMembership.user_id !== effectiveProfile.id)) return false
            if (!workspaceMembership) return module === 'Dashboard'
            if (module === 'Registrations') {
                const pilotOrganisation = import.meta.env.VITE_ACADEMY_REGISTRATION_ORGANISATION_ID
                return import.meta.env.VITE_PARENT_REGISTRATION_PREVIEW === 'true' &&
                    (!pilotOrganisation || pilotOrganisation === currentOrganisation?.id) &&
                    organisationType === 'club' && workspaceMembership.active && workspaceMembership.role === 'super_admin'
            }
            if (module === 'WhatsApp Setup') return organisationType === 'club' && workspaceMembership.active && workspaceMembership.role === 'super_admin' && canAccessModule('super_admin', 'Communications', false, organisationType, subscriptionPlan)
            return canAccessModule(
                workspaceMembership.role,
                module,
                false,
                organisationType,
                subscriptionPlan,
            )
        },
        [
            workspaceMembership, platformWorkspaceActive, currentOrganisation?.id, effectiveProfile.id,
            organisationType,
            subscriptionPlan,
        ],
    )

    const subscriptionStatus =
        effectiveProfile.currentOrganisation.subscription_status

    const subscriptionAccessLocked =
        !effectiveProfile.isPlatformAdmin &&
        (
            subscriptionStatus === 'suspended' ||
            subscriptionStatus === 'cancelled' ||
            Boolean(subscriptionStatus === 'trial' && effectiveProfile.currentOrganisation.pilot_expires_at && new Date(effectiveProfile.currentOrganisation.pilot_expires_at).getTime() <= Date.now())
        )

    const canViewBillingDetails =
        effectiveProfile.isPlatformAdmin ||
        activeRole === 'super_admin'

    const canManageBilling =
        canViewBillingDetails &&
        billingSummary?.hasBillingCustomer === true

    const trialEndLabel =
        formatBillingDate(
            effectiveProfile.currentOrganisation.trial_end,
        )

    const billingPeriodEnd =
        formatBillingDate(
            billingSummary?.currentPeriodEnd ?? null,
        )

    const billingIntervalLabel =
        formatBillingInterval(
            billingSummary?.billingInterval ?? null,
        )

    const publicSiteUrl =
        getOrganisationPublicSiteUrl(
            window.location.origin,
            effectiveProfile.currentOrganisation.slug,
        )

    const visibleTabs = useMemo(
        () =>
            adminTabs.filter((tab) => {
                if (
                    subscriptionAccessLocked && !platformWorkspaceActive &&
                    tab !== 'Dashboard' && tab !== 'Customer Support Centre'
                ) {
                    return false
                }

                return canUseModule(
                    tab,
                )
            }),
        [
            canUseModule,
            subscriptionAccessLocked, platformWorkspaceActive,
        ]
    )

    const reviewOrganisation = visibleTabs.includes('Registrations') ? effectiveProfile.currentOrganisation.id : undefined
    const pendingRegistrations = usePendingRegistrations(reviewOrganisation)
    const registrationReturnScroll = useRef(0)
    const [registrationCommunication, setRegistrationCommunication] = useState<RegistrationCommunication>()
    const registrationDraft = registrationCommunication?.organisationId === currentOrganisation?.id ? registrationCommunication : undefined
    const openRegistrationReview = () => setActiveTab('Registrations')

    const platformNotificationAccess = platformWorkspaceActive
    const clubNotificationId = !platformWorkspaceActive && isClub && visibleTabs.includes('Communications') &&
        ['super_admin', 'competition_manager'].includes(workspaceMembership?.role ?? '')
        ? effectiveProfile.currentOrganisation.id : null
    const notificationAccess = platformNotificationAccess || Boolean(clubNotificationId)
    const notifications = useAdminNotifications(effectiveProfile.id, notificationAccess, clubNotificationId, platformNotificationAccess)
    const [notificationTarget, setNotificationTarget] = useState<AdminNotification | null>(null)

    const visibleNavigationSections =
        useMemo(
            () =>
                navigationSections
                    .map((section) => ({
                        ...section,
                        title:
                            platformWorkspaceActive && section.id === 'competition' ? 'Organisation Management'
                                : isClub && section.id === 'competition' ? 'Club Setup'
                                : isClub && section.id === 'administration' ? 'Club Administration'
                                : section.title,
                        icon:
                            isClub && section.id === 'competition'
                                ? Shield
                                : section.icon,
                        items: section.items.filter(
                            (item) => {
                                if (
                                    !platformWorkspaceActive && isClub &&
                                    item.module ===
                                    'Organisations'
                                ) {
                                    return false
                                }

                                if (
                                    !isClub &&
                                    item.module ===
                                    'Club Profile & Website'
                                ) {
                                    return false
                                }

                                if (
                                    isClub &&
                                    item.module === 'Venues'
                                ) {
                                    return false
                                }

                                return visibleTabs.includes(
                                    item.module
                                )
                            }
                        ),
                    }))
                    .filter(
                        (section) =>
                            section.items.length > 0
                    ),
            [
                isClub,
                platformWorkspaceActive,
                visibleTabs,
            ]
        )

    useEffect(() => {
        if (
            !visibleTabs.includes(
                activeTab
            )
        ) {
            setActiveTab('Dashboard')
        }
    }, [
        activeTab,
        visibleTabs,
    ])

    useEffect(() => {
        const activeSection =
            navigationSections.find(
                (section) =>
                    section.items.some(
                        (item) =>
                            item.module ===
                            activeTab
                    )
            )

        if (!activeSection) {
            return
        }

        setExpandedSections(
            (current) => ({
                ...current,
                [activeSection.id]: true,
            })
        )
    }, [activeTab])

    useEffect(() => {
        setActiveTab('Dashboard')
        setRegistrationCommunication(undefined)
        setDbTeams([])
        setOrganisationStats(
            emptyOrganisationStats
        )
        setCompetitionStats(
            emptyCompetitionStats
        )
        setEnquiryCount(0)
        setArticleCreateRequestKey(0)
        setBillingPortalError('')
        setBillingPortalLoading(false)
        setBillingSummary(null)
        setBillingSummaryError('')
        setBillingSummaryLoading(false)
    }, [currentOrganisation?.id])

    useEffect(() => {
        setCompetitionStats(
            emptyCompetitionStats
        )
    }, [currentCompetitionId])

    useEffect(
        () => installProductionTelemetry({
            organisationId:
                currentOrganisation?.id ?? null,
            component: 'AdminPortal',
        }),
        [currentOrganisation?.id],
    )

    const loadTeams =
        useCallback(async () => {
            if (
                !currentOrganisation ||
                !canUseModule(
                    'Teams',
                )
            ) {
                setDbTeams([])
                return
            }

            const { data, error } =
                await supabase
                    .from('teams')
                    .select('*')
                    .eq(
                        'organisation_id',
                        currentOrganisation.id
                    )
                    .order('created_at', {
                        ascending: false,
                    })

            if (error) {
                console.error(
                    'Failed to load teams:',
                    error
                )
                void captureProductionIssue(
                    'Failed to load teams',
                    error,
                    { module: 'Teams' },
                )
                setDbTeams([])
                return
            }

            setDbTeams(
                (data ?? []) as DbTeam[]
            )
        }, [
            canUseModule,
            currentOrganisation,
        ])

    const loadOrganisationStats =
        useCallback(async () => {
            if (!currentOrganisation?.id) {
                setOrganisationStats(
                    emptyOrganisationStats
                )
                return
            }

            setOrganisationStatsLoading(true)

            const organisationId =
                currentOrganisation.id

            try {
                const [
                    clubsResponse,
                    teamsResponse,
                    venuesResponse,
                    sponsorsResponse,
                    articlesResponse,
                    mediaResponse,
                ] = await Promise.all([
                    supabase
                        .from('clubs')
                        .select('id', {
                            count: 'exact',
                            head: true,
                        })
                        .eq(
                            'organisation_id',
                            organisationId
                        ),
                    supabase
                        .from('teams')
                        .select('id', {
                            count: 'exact',
                            head: true,
                        })
                        .eq(
                            'organisation_id',
                            organisationId
                        ),
                    supabase
                        .from('venues')
                        .select('id', {
                            count: 'exact',
                            head: true,
                        })
                        .eq(
                            'organisation_id',
                            organisationId
                        ),
                    supabase
                        .from('sponsors')
                        .select('id', {
                            count: 'exact',
                            head: true,
                        })
                        .eq(
                            'organisation_id',
                            organisationId
                        ),
                    supabase
                        .from('articles')
                        .select('id', {
                            count: 'exact',
                            head: true,
                        })
                        .eq(
                            'organisation_id',
                            organisationId
                        ),
                    supabase
                        .from('media')
                        .select('id', {
                            count: 'exact',
                            head: true,
                        })
                        .eq(
                            'organisation_id',
                            organisationId
                        ),
                ])

                const responses = [
                    {
                        name: 'clubs',
                        response: clubsResponse,
                    },
                    {
                        name: 'teams',
                        response: teamsResponse,
                    },
                    {
                        name: 'venues',
                        response: venuesResponse,
                    },
                    {
                        name: 'sponsors',
                        response: sponsorsResponse,
                    },
                    {
                        name: 'articles',
                        response: articlesResponse,
                    },
                    {
                        name: 'media',
                        response: mediaResponse,
                    },
                ]

                responses.forEach(
                    ({
                         name,
                         response,
                     }) => {
                        if (response.error) {
                            console.error(
                                `Failed to load ${name} count:`,
                                response.error
                            )
                            void captureProductionIssue(
                                `Failed to load ${name} count`,
                                response.error,
                                {
                                    module: 'Dashboard',
                                    resource: name,
                                },
                            )
                        }
                    }
                )

                setOrganisationStats({
                    clubs:
                        clubsResponse.error
                            ? 0
                            : clubsResponse.count ??
                            0,
                    teams:
                        teamsResponse.error
                            ? 0
                            : teamsResponse.count ??
                            0,
                    venues:
                        venuesResponse.error
                            ? 0
                            : venuesResponse.count ??
                            0,
                    sponsors:
                        sponsorsResponse.error
                            ? 0
                            : sponsorsResponse.count ??
                            0,
                    articles:
                        articlesResponse.error
                            ? 0
                            : articlesResponse.count ??
                            0,
                    media:
                        mediaResponse.error
                            ? 0
                            : mediaResponse.count ??
                            0,
                })
            } finally {
                setOrganisationStatsLoading(false)
            }
        }, [currentOrganisation?.id])

    const loadCompetitionStats =
        useCallback(async () => {
            if (
                isClub ||
                !currentCompetitionId
            ) {
                setCompetitionStats(
                    emptyCompetitionStats
                )
                return
            }

            setCompetitionStatsLoading(true)

            try {
                const [
                    competitionTeamsResponse,
                    groupsResponse,
                    fixturesResponse,
                ] = await Promise.all([
                    supabase
                        .from('competition_teams')
                        .select('id', {
                            count: 'exact',
                            head: true,
                        })
                        .eq(
                            'competition_id',
                            currentCompetitionId
                        ),
                    supabase
                        .from('groups')
                        .select('id', {
                            count: 'exact',
                            head: true,
                        })
                        .eq(
                            'competition_id',
                            currentCompetitionId
                        ),
                    supabase
                        .from('fixtures')
                        .select('id', {
                            count: 'exact',
                        })
                        .eq(
                            'competition_id',
                            currentCompetitionId
                        ),
                ])

                if (
                    competitionTeamsResponse.error
                ) {
                    console.error(
                        'Failed to load competition teams count:',
                        competitionTeamsResponse.error
                    )
                    void captureProductionIssue(
                        'Failed to load competition teams count',
                        competitionTeamsResponse.error,
                        { module: 'Competition Teams' },
                    )
                }

                if (groupsResponse.error) {
                    console.error(
                        'Failed to load groups count:',
                        groupsResponse.error
                    )
                    void captureProductionIssue(
                        'Failed to load groups count',
                        groupsResponse.error,
                        { module: 'Groups' },
                    )
                }

                if (fixturesResponse.error) {
                    console.error(
                        'Failed to load fixtures count:',
                        fixturesResponse.error
                    )
                    void captureProductionIssue(
                        'Failed to load fixtures count',
                        fixturesResponse.error,
                        { module: 'Fixtures' },
                    )
                }

                const fixtureIds =
                    fixturesResponse.error
                        ? []
                        : (
                            fixturesResponse.data ??
                            []
                        ).map(
                            (fixture) =>
                                fixture.id
                        )

                let resultsCount = 0
                let goalsCount = 0

                if (fixtureIds.length > 0) {
                    const [
                        resultsResponse,
                        goalsResponse,
                    ] = await Promise.all([
                        supabase
                            .from('results')
                            .select('id', {
                                count: 'exact',
                                head: true,
                            })
                            .in(
                                'fixture_id',
                                fixtureIds
                            ),
                        supabase
                            .from('goals')
                            .select('id', {
                                count: 'exact',
                                head: true,
                            })
                            .in(
                                'fixture_id',
                                fixtureIds
                            ),
                    ])

                    if (
                        resultsResponse.error
                    ) {
                        console.error(
                            'Failed to load results count:',
                            resultsResponse.error
                        )
                        void captureProductionIssue(
                            'Failed to load results count',
                            resultsResponse.error,
                            { module: 'Results' },
                        )
                    } else {
                        resultsCount =
                            resultsResponse.count ??
                            0
                    }

                    if (goalsResponse.error) {
                        console.error(
                            'Failed to load goals count:',
                            goalsResponse.error
                        )
                        void captureProductionIssue(
                            'Failed to load goals count',
                            goalsResponse.error,
                            { module: 'Goals' },
                        )
                    } else {
                        goalsCount =
                            goalsResponse.count ??
                            0
                    }
                }

                setCompetitionStats({
                    competitionTeams:
                        competitionTeamsResponse.error
                            ? 0
                            : competitionTeamsResponse.count ??
                            0,
                    groups:
                        groupsResponse.error
                            ? 0
                            : groupsResponse.count ??
                            0,
                    fixtures:
                        fixturesResponse.error
                            ? 0
                            : fixturesResponse.count ??
                            0,
                    results: resultsCount,
                    goals: goalsCount,
                })
            } finally {
                setCompetitionStatsLoading(false)
            }
        }, [
            currentCompetitionId,
            isClub,
        ])

    const loadEnquiryCount =
        useCallback(async () => {
            if (
                !currentOrganisation?.id ||
                !canUseModule(
                    'Enquiries',
                )
            ) {
                setEnquiryCount(0)
                return
            }

            const {
                count,
                error,
            } = await supabase
                .from('sponsor_enquiries')
                .select('id', {
                    count: 'exact',
                    head: true,
                })
                .eq(
                    'organisation_id',
                    currentOrganisation.id
                )
                .eq('status', 'new')

            if (error) {
                console.error(
                    'Failed to load enquiry count:',
                    error
                )
                void captureProductionIssue(
                    'Failed to load enquiry count',
                    error,
                    { module: 'Enquiries' },
                )
                setEnquiryCount(0)
                return
            }

            setEnquiryCount(count ?? 0)
        }, [
            canUseModule,
            currentOrganisation?.id,
        ])

    const loadBillingSummary =
        useCallback(async () => {
            if (
                !currentOrganisation?.id ||
                !canViewBillingDetails
            ) {
                setBillingSummary(null)
                setBillingSummaryError('')
                setBillingSummaryLoading(false)
                return
            }

            setBillingSummaryLoading(true)
            setBillingSummaryError('')

            try {
                const {
                    data,
                    error,
                } = await supabase.functions.invoke<BillingSummaryResponse>(
                    'get-billing-summary',
                    {
                        body: {
                            organisationId:
                                currentOrganisation.id,
                        },
                    },
                )

                if (error) {
                    throw error
                }

                if (
                    data &&
                    typeof data.error === 'string' &&
                    data.error.trim()
                ) {
                    throw new Error(
                        data.error.trim(),
                    )
                }

                setBillingSummary(
                    parseBillingSummary(
                        data?.billing,
                    ),
                )
            } catch (error) {
                console.error(
                    'Failed to load billing summary:',
                    error,
                )
                void captureProductionIssue(
                    'Failed to load billing summary',
                    error,
                    { module: 'Billing' },
                )

                setBillingSummary(null)
                setBillingSummaryError(
                    error instanceof Error
                        ? error.message
                        : 'TournamentHQ could not load the billing summary.',
                )
            } finally {
                setBillingSummaryLoading(false)
            }
        }, [
            canViewBillingDetails,
            currentOrganisation?.id,
        ])

    useEffect(() => {
        if (!currentOrganisation?.id) {
            return
        }

        void Promise.all([
            loadTeams(),
            loadOrganisationStats(),
            loadEnquiryCount(),
            loadBillingSummary(),
        ])
    }, [
        currentOrganisation?.id,
        loadTeams,
        loadOrganisationStats,
        loadEnquiryCount,
        loadBillingSummary,
    ])

    useEffect(() => {
        void loadCompetitionStats()
    }, [loadCompetitionStats])

    const organisationStatItems =
        useMemo(() => {
            const items: Array<{
                label: string
                value: number
                module: AdminModule
            }> = []

            if (
                canUseModule(
                    'Clubs',
                )
            ) {
                items.push({
                    label: 'Clubs',
                    value:
                    organisationStats.clubs,
                    module: 'Clubs',
                })
            }

            if (
                canUseModule(
                    'Teams',
                )
            ) {
                items.push({
                    label: 'Teams',
                    value:
                    organisationStats.teams,
                    module: 'Teams',
                })
            }

            if (
                !isClub &&
                canUseModule(
                    'Venues',
                )
            ) {
                items.push({
                    label: 'Venues',
                    value:
                    organisationStats.venues,
                    module: 'Venues',
                })
            }

            if (
                canUseModule(
                    'Sponsors',
                )
            ) {
                items.push({
                    label: 'Sponsors',
                    value:
                    organisationStats.sponsors,
                    module: 'Sponsors',
                })
            }

            if (
                canUseModule(
                    'Articles',
                )
            ) {
                items.push({
                    label: 'Articles',
                    value:
                    organisationStats.articles,
                    module: 'Articles',
                })
            }

            if (
                canUseModule(
                    'Media',
                )
            ) {
                items.push({
                    label: 'Media',
                    value:
                    organisationStats.media,
                    module: 'Media',
                })
            }

            if (
                canUseModule(
                    'Enquiries',
                )
            ) {
                items.push({
                    label: 'New Enquiries',
                    value: enquiryCount,
                    module: 'Enquiries',
                })
            }

            return items
        }, [
            canUseModule,
            enquiryCount,
            isClub,
            organisationStats,
        ])

    const competitionStatItems =
        useMemo(() => {
            if (isClub) {
                return []
            }

            const items: Array<{
                label: string
                value: number
                module: AdminModule
            }> = []

            if (
                canUseModule(
                    'Competition Teams',
                )
            ) {
                items.push({
                    label:
                        'Competition Teams',
                    value:
                    competitionStats.competitionTeams,
                    module: 'Competition Teams',
                })
            }

            if (
                canUseModule(
                    'Groups',
                )
            ) {
                items.push({
                    label: 'Groups',
                    value:
                    competitionStats.groups,
                    module: 'Groups',
                })
            }

            if (
                canUseModule(
                    'Fixtures',
                )
            ) {
                items.push({
                    label: 'Fixtures',
                    value:
                    competitionStats.fixtures,
                    module: 'Fixtures',
                })
            }

            if (
                canUseModule(
                    'Results',
                )
            ) {
                items.push({
                    label: 'Results',
                    value:
                    competitionStats.results,
                    module: 'Results',
                })
            }

            if (
                canUseModule(
                    'Goals',
                )
            ) {
                items.push({
                    label: 'Goals',
                    value:
                    competitionStats.goals,
                    module: 'Goals',
                })
            }

            return items
        }, [
            canUseModule,
            competitionStats,
            isClub,
        ])

    function getStatisticIcon(
        label: string
    ): LucideIcon {
        const normalisedLabel =
            label.toLowerCase()

        if (
            normalisedLabel.includes(
                'club'
            )
        ) {
            return Shield
        }

        if (
            normalisedLabel.includes(
                'team'
            ) ||
            normalisedLabel.includes(
                'participant'
            )
        ) {
            return Users
        }

        if (
            normalisedLabel.includes(
                'venue'
            )
        ) {
            return MapPin
        }

        if (
            normalisedLabel.includes(
                'sponsor'
            )
        ) {
            return Handshake
        }

        if (
            normalisedLabel.includes(
                'article'
            )
        ) {
            return Newspaper
        }

        if (
            normalisedLabel.includes(
                'media'
            )
        ) {
            return Image
        }

        if (
            normalisedLabel.includes(
                'enquir'
            )
        ) {
            return Mail
        }

        if (
            normalisedLabel.includes(
                'group'
            )
        ) {
            return Layers3
        }

        if (
            normalisedLabel.includes(
                'fixture'
            )
        ) {
            return CalendarDays
        }

        if (
            normalisedLabel.includes(
                'result'
            ) ||
            normalisedLabel.includes(
                'competition'
            )
        ) {
            return Trophy
        }

        if (
            normalisedLabel.includes(
                'goal'
            )
        ) {
            return Target
        }

        return Trophy
    }

    function renderStatGrid(
        items: Array<{
            label: string
            value: number
            module: AdminModule
        }>
    ) {
        if (!items.length) {
            return (
                <div className="rounded-2xl border border-dashed border-[color:var(--thq-admin-border)] bg-[var(--thq-admin-surface)] px-6 py-10 text-center">
                    <Trophy className="mx-auto h-9 w-9 text-[var(--thq-admin-accent)] opacity-70" />

                    <h4 className="mt-4 text-base font-semibold text-[var(--thq-admin-text)]">
                        No statistics available
                    </h4>

                    <p className="mt-2 text-sm text-[var(--thq-admin-muted)]">
                        No statistics are available for your current access
                        level.
                    </p>
                </div>
            )
        }

        return (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
                {items.map((stat) => {
                    const StatisticIcon =
                        getStatisticIcon(stat.label)

                    return (
                        <button
                            key={stat.label}
                            type="button"
                            onClick={() =>
                                setActiveTab(
                                    stat.module
                                )
                            }
                            aria-label={`Open ${stat.module}`}
                            className="group rounded-2xl border border-[color:var(--thq-admin-border)] bg-[var(--thq-admin-surface)] p-5 text-left text-[var(--thq-admin-text)] shadow-sm outline-none transition duration-200 hover:-translate-y-0.5 hover:brightness-105 hover:shadow-xl focus-visible:ring-2 focus-visible:ring-[var(--thq-admin-accent)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--thq-admin-background)]"
                        >
                            <div className="flex items-start justify-between gap-4">
                                <div
                                    className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border"
                                    style={{
                                        backgroundColor:
                                            'color-mix(in srgb, var(--thq-admin-accent) 12%, transparent)',
                                        borderColor:
                                            'color-mix(in srgb, var(--thq-admin-accent) 28%, transparent)',
                                    }}
                                >
                                    <StatisticIcon className="h-6 w-6 text-[var(--thq-admin-accent)]" />
                                </div>

                                <strong className="text-3xl font-black leading-none text-[var(--thq-admin-text)]">
                                    {stat.value}
                                </strong>
                            </div>

                            <span className="mt-6 block text-base font-black text-[var(--thq-admin-text)]">
                                {stat.label}
                            </span>

                            <span className="sr-only">
                                Open {stat.module}
                            </span>
                        </button>
                    )
                })}
            </div>
        )
    }

    async function openBillingPortal() {
        if (
            billingPortalLoading ||
            !canManageBilling
        ) {
            return
        }

        setBillingPortalLoading(true)
        setBillingPortalError('')

        try {
            const {
                data,
                error,
            } = await supabase.functions.invoke<BillingPortalResponse>(
                'create-billing-portal-session',
                {
                    body: {
                        organisationId:
                            currentOrganisation.id,
                    },
                },
            )

            if (error) {
                throw error
            }

            if (
                !data ||
                typeof data.url !== 'string' ||
                !data.url.trim()
            ) {
                const message =
                    data &&
                    typeof data.error === 'string'
                        ? data.error
                        : 'TournamentHQ could not open the billing portal.'

                throw new Error(message)
            }

            window.location.assign(
                data.url.trim(),
            )
        } catch (error) {
            console.error(
                'Failed to open billing portal:',
                error,
            )
            void captureProductionIssue(
                'Failed to open billing portal',
                error,
                { module: 'Billing' },
            )

            setBillingPortalError(
                error instanceof Error
                    ? error.message
                    : 'TournamentHQ could not open the billing portal.',
            )
        } finally {
            setBillingPortalLoading(false)
        }
    }

    function toggleSection(
        sectionId: NavigationSectionId
    ) {
        setExpandedSections(
            (current) => ({
                ...current,
                [sectionId]:
                    !current[sectionId],
            })
        )
    }

    function renderActiveModule() {
        if (
            subscriptionAccessLocked &&
            activeTab !== 'Dashboard'
        ) {
            return (
                <div className="teamsEmptyState">
                    <h3>Subscription required</h3>
                    <p>
                        This workspace is currently locked. Complete or restart your TournamentHQ subscription to access operational modules.
                    </p>
                    <a
                        href="/onboarding"
                        className="mt-4 inline-flex min-h-11 items-center justify-center rounded-xl bg-[var(--thq-admin-accent)] px-5 py-3 text-sm font-black text-[var(--thq-admin-on-accent)] no-underline"
                    >
                        Continue to subscription
                    </a>
                </div>
            )
        }

        if (
            !canUseModule(
                activeTab,
            )
        ) {
            return (
                <div className="teamsEmptyState">
                    <h3>Access denied</h3>

                    <p>
                        Your account does not have
                        permission to access this
                        module for the selected
                        organisation.
                    </p>
                </div>
            )
        }

        switch (activeTab) {
            case 'Dashboard':
                if (platformWorkspaceActive) return <PlatformOperationsDashboard />
                return (
                    <div>
                        {Boolean(pendingRegistrations) && <section aria-label="Registration notifications" className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/20 p-4">
                            <span>{pendingRegistrations} {pendingRegistrations === 1 ? 'application needs' : 'applications need'} review</span>
                            <button type="button" className="btn secondary" onClick={openRegistrationReview}>Review applications</button>
                        </section>}
                        {isClub && !subscriptionAccessLocked && canUseModule('Calendar') && <NextSessionCard onOpen={() => setActiveTab('Calendar')} />}
                        {isClub && visibleTabs.includes('User Access') && (
                            <button type="button" onClick={() => setActiveTab('User Access')}
                                className="mb-4 inline-flex items-center gap-2 rounded-lg border border-lime-400/35 px-4 py-2 text-sm font-semibold text-lime-200 hover:bg-lime-400/10">
                                <CircleUserRound className="h-4 w-4" /> Manage club users
                            </button>
                        )}

                        <div className="adminWorkspaceHeader">
                            <div>
                                <h3>
                                    Dashboard Overview
                                </h3>

                                <p className="muted">
                                    Overview for{' '}
                                    <strong>
                                        {
                                            currentOrganisation.name
                                        }
                                    </strong>
                                    .
                                </p>
                            </div>

                            {!subscriptionAccessLocked && canUseModule(
                                'Articles',
                            ) && (
                                <button
                                    type="button"
                                    onClick={() => {
                                        setArticleCreateRequestKey(
                                            (current) =>
                                                current + 1
                                        )
                                        setActiveTab('Articles')
                                    }}
                                    className="inline-flex items-center justify-center rounded-xl bg-[var(--thq-admin-accent)] px-5 py-3 text-sm font-black text-[var(--thq-admin-on-accent)] transition hover:brightness-110 focus:outline-none focus:ring-2 focus:ring-[var(--thq-admin-accent)] focus:ring-offset-2 focus:ring-offset-[var(--thq-admin-background)]"
                                >
                                    + Add Article
                                </button>
                            )}
                        </div>

                        {canViewBillingDetails ? (
                            <section className="mb-6 rounded-2xl border border-[color:var(--thq-admin-border)] bg-[var(--thq-admin-surface)] p-5 shadow-sm">
                            <div className="flex flex-col gap-5 xl:flex-row xl:items-center xl:justify-between">
                                <div className="min-w-0">
                                    <div className="flex flex-wrap items-center gap-2">
                                        <span className="inline-flex items-center gap-2 rounded-full border border-[color:var(--thq-admin-border)] bg-black/20 px-3 py-1.5 text-xs font-black uppercase tracking-[0.12em] text-[var(--thq-admin-text)]">
                                            <BadgeCheck className="h-4 w-4 text-[var(--thq-admin-accent)]" />
                                            {formatSubscriptionPlan(
                                                subscriptionPlan,
                                            )}
                                        </span>

                                        <span
                                            className={`inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-black uppercase tracking-[0.12em] ${getSubscriptionStatusClasses(
                                                subscriptionStatus,
                                            )}`}
                                        >
                                            {subscriptionStatus ===
                                            'active' ? (
                                                <BadgeCheck className="h-4 w-4" />
                                            ) : (
                                                <CircleAlert className="h-4 w-4" />
                                            )}
                                            {formatSubscriptionStatus(
                                                subscriptionStatus,
                                            )}
                                        </span>

                                        {billingSummary?.cancelAtPeriodEnd && (
                                            <span className="inline-flex items-center gap-2 rounded-full border border-amber-400/40 bg-amber-400/10 px-3 py-1.5 text-xs font-black uppercase tracking-[0.12em] text-amber-200">
                                                <CircleAlert className="h-4 w-4" />
                                                Cancellation scheduled
                                            </span>
                                        )}
                                    </div>

                                    <h4 className="mt-4 text-lg font-black text-[var(--thq-admin-text)]">
                                        Subscription & Billing
                                    </h4>

                                    <p className="mt-2 max-w-3xl text-sm leading-6 text-[var(--thq-admin-muted)]">
                                        {effectiveProfile.currentOrganisation.pilot_campaign && subscriptionStatus === 'trial' ? 'Bexley Borough free season pass: full Professional club functionality for three teams through 30 June 2027. No automatic renewal or charge.' : getSubscriptionSummary(
                                            subscriptionPlan,
                                            subscriptionStatus,
                                            billingSummary,
                                            effectiveProfile.currentOrganisation.trial_end,
                                        )}
                                    </p>

                                    {subscriptionStatus === 'past_due' && (
                                        <div
                                            role="alert"
                                            className="mt-4 flex items-start gap-3 rounded-xl border border-amber-400/35 bg-amber-400/10 px-4 py-3 text-sm text-amber-100"
                                        >
                                            <CircleAlert className="mt-0.5 h-5 w-5 shrink-0 text-amber-300" />
                                            <div>
                                                <strong className="block font-black text-amber-100">
                                                    Payment needs attention
                                                </strong>
                                                <p className="mt-1 leading-6 text-amber-100/80">
                                                    Your {formatSubscriptionPlan(subscriptionPlan)} access remains available while payment recovery is in progress. Open Manage Billing to update the payment method, complete any required authentication or pay the outstanding invoice.
                                                </p>
                                            </div>
                                        </div>
                                    )}

                                    {subscriptionStatus === 'suspended' && (
                                        <div
                                            role="alert"
                                            className="mt-4 flex items-start gap-3 rounded-xl border border-rose-400/35 bg-rose-400/10 px-4 py-3 text-sm text-rose-100"
                                        >
                                            <CircleAlert className="mt-0.5 h-5 w-5 shrink-0 text-rose-300" />
                                            <div>
                                                <strong className="block font-black text-rose-100">
                                                    Subscription requires action
                                                </strong>
                                                <p className="mt-1 leading-6 text-rose-100/80">
                                                    Subscription setup or payment recovery has not completed. Your TournamentHQ data remains intact, but operational modules are locked until billing is resolved.
                                                </p>
                                            </div>
                                        </div>
                                    )}

                                    {(billingSummaryLoading ||
                                        billingIntervalLabel ||
                                        billingPeriodEnd) && (
                                        <p className="mt-3 text-xs font-semibold text-[var(--thq-admin-muted)]">
                                            {billingSummaryLoading
                                                ? 'Loading billing cycle…'
                                                : [
                                                      billingIntervalLabel,
                                                      subscriptionStatus === 'trial' && trialEndLabel
                                                          ? `Trial ends ${trialEndLabel}`
                                                          : billingSummary?.cancelAtPeriodEnd
                                                            ? billingPeriodEnd
                                                                ? `Access until ${billingPeriodEnd}`
                                                                : 'Ends after current billing period'
                                                            : billingPeriodEnd
                                                              ? `Renews ${billingPeriodEnd}`
                                                              : null,
                                                  ]
                                                      .filter(
                                                          (
                                                              value,
                                                          ): value is string =>
                                                              Boolean(
                                                                  value,
                                                              ),
                                                      )
                                                      .join(
                                                          ' · ',
                                                      )}
                                        </p>
                                    )}

                                    <p className="mt-2 text-xs font-semibold text-[var(--thq-admin-muted)]">
                                        Account limits: {effectiveProfile.currentOrganisation.max_users}{' '}
                                        administrator accounts
                                        {!isClub && (
                                            <>
                                                {' '}·{' '}
                                                {effectiveProfile.currentOrganisation.max_competitions}{' '}
                                                competitions
                                            </>
                                        )}
                                    </p>
                                </div>

                                {(canManageBilling || subscriptionAccessLocked) && (
                                    <div className="flex shrink-0 flex-wrap items-center gap-3">
                                        {subscriptionAccessLocked && (
                                            <a
                                                href="/onboarding"
                                                className="inline-flex min-h-11 items-center justify-center rounded-xl bg-[var(--thq-admin-accent)] px-5 py-3 text-sm font-black text-[var(--thq-admin-on-accent)] no-underline transition hover:brightness-110"
                                            >
                                                {subscriptionStatus === 'cancelled' ||
            Boolean(subscriptionStatus === 'trial' && effectiveProfile.currentOrganisation.pilot_expires_at && new Date(effectiveProfile.currentOrganisation.pilot_expires_at).getTime() <= Date.now())
                                                    ? 'Restart Subscription'
                                                    : 'Complete Subscription'}
                                            </a>
                                        )}

                                        {canManageBilling && (
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    void openBillingPortal()
                                                }}
                                                disabled={billingPortalLoading}
                                                className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-[color:var(--thq-admin-border)] bg-black/20 px-5 py-3 text-sm font-black text-[var(--thq-admin-text)] transition hover:border-[var(--thq-admin-accent)] hover:bg-white/5 disabled:cursor-not-allowed disabled:opacity-60 focus:outline-none focus:ring-2 focus:ring-[var(--thq-admin-accent)] focus:ring-offset-2 focus:ring-offset-[var(--thq-admin-background)]"
                                            >
                                                <CreditCard className="h-4 w-4 text-[var(--thq-admin-accent)]" />
                                                {billingPortalLoading
                                                    ? 'Opening Billing…'
                                                    : 'Manage Billing'}
                                            </button>
                                        )}
                                    </div>
                                )}
                            </div>

                            {billingPortalError && (
                                <div
                                    role="alert"
                                    className="mt-4 flex items-start gap-3 rounded-xl border border-rose-400/30 bg-rose-400/10 px-4 py-3 text-sm text-rose-100"
                                >
                                    <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" />
                                    <span>{billingPortalError}</span>
                                </div>
                            )}

                            {billingSummaryError && (
                                <div
                                    role="alert"
                                    className="mt-4 flex items-start gap-3 rounded-xl border border-amber-400/30 bg-amber-400/10 px-4 py-3 text-sm text-amber-100"
                                >
                                    <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" />
                                    <span>
                                        Billing details are temporarily unavailable. Your workspace access is unaffected.
                                    </span>
                                </div>
                            )}
                            </section>
                        ) : subscriptionAccessLocked ? (
                            <section className="mb-6 rounded-2xl border border-amber-400/30 bg-amber-400/10 p-5 shadow-sm">
                                <div className="flex items-start gap-3">
                                    <CircleAlert className="mt-0.5 h-5 w-5 shrink-0 text-amber-300" />
                                    <div>
                                        <h4 className="text-base font-black text-amber-100">
                                            Workspace access is limited
                                        </h4>
                                        <p className="mt-2 text-sm leading-6 text-amber-100/80">
                                            Contact your organisation administrator for assistance with workspace access.
                                        </p>
                                    </div>
                                </div>
                            </section>
                        ) : null}

                        {(effectiveProfile.isPlatformAdmin || currentRole === 'super_admin' || currentRole === 'competition_manager') && <SiteVisitorStats organisationId={currentOrganisation.id} />}
                        <section>
                            <h4>
                                {isClub
                                    ? 'Club Statistics'
                                    : 'Organisation Statistics'}
                            </h4>

                            {organisationStatsLoading && (
                                <p className="muted">
                                    Loading organisation statistics...
                                </p>
                            )}

                            {renderStatGrid(
                                organisationStatItems
                            )}
                        </section>

                        {!isClub && (
                            <section className="adminChecklist">
                                <h4>
                                    Competition Statistics
                                </h4>

                                {currentCompetition ? (
                                    <>
                                        <p>
                                            Selected competition:{' '}
                                            <strong>
                                                {
                                                    currentCompetition.name
                                                }
                                            </strong>
                                        </p>

                                        {competitionStatsLoading && (
                                            <p className="muted">
                                                Loading competition statistics...
                                            </p>
                                        )}

                                        {renderStatGrid(
                                            competitionStatItems
                                        )}
                                    </>
                                ) : (
                                    <div className="teamsEmptyState">
                                        <h3>
                                            No competition selected
                                        </h3>

                                        <p>
                                            Select or create a
                                            competition to view
                                            competition-specific
                                            statistics.
                                        </p>
                                    </div>
                                )}
                            </section>
                        )}

                        <div className="adminChecklist">
                            <h4>Your Access</h4>

                            <p>
                                Signed in as{' '}
                                <strong>
                                    {formatAdminRole(
                                        activeRole,
                                        platformWorkspaceActive,
                                        isClub ? 'club' : 'competition_organiser',
                                    )}
                                </strong>{' '}
                                for{' '}
                                <strong>
                                    {
                                        currentOrganisation.name
                                    }
                                </strong>
                                .
                            </p>

                            <ul>
                                {visibleTabs
                                    .filter(
                                        (tab) =>
                                            tab !==
                                            'Dashboard'
                                    )
                                    .map(
                                        (tab) => (
                                            <li
                                                key={
                                                    tab
                                                }
                                            >
                                                {tab}
                                            </li>
                                        )
                                    )}
                            </ul>
                        </div>
                    </div>
                )

            case 'Organisations':
                return (
                    <OrganisationManager />
                )

            case 'Club Profile & Website':
                return (
                    <ClubProfileWebsiteManager />
                )

            case 'Competitions':
                return (
                    <CompetitionManager />
                )

            case 'Tournament Rules':
                return (
                    <CompetitionRulesManager />
                )

            case 'Calendar':
                return <ClubCalendarManager />

            case 'Seasons':
                return <ClubSeasonsManager />

            case 'Registrations':
                return null

            case 'Squad':
                return <SquadManager key={currentOrganisation.id} reviewOrganisation={reviewOrganisation} onReviewApplications={(seasonId, teamId) => {
                    setSquadTarget({ organisationId: currentOrganisation.id, seasonId, teamId })
                    openRegistrationReview()
                }} initialSelection={squadTarget?.organisationId === currentOrganisation.id ? squadTarget : undefined} />

            case 'Clubs':
                return <ClubsManager />

            case 'Teams':
                return (
                    <TeamsManager
                        teams={dbTeams}
                        onManageSquad={isClub && visibleTabs.includes('Squad') ? (seasonId, teamId) => {
                            setSquadTarget({ organisationId: currentOrganisation.id, seasonId, teamId })
                            setActiveTab('Squad')
                        } : undefined}
                        onTeamCreated={
                            async () => {
                                await loadTeams()
                                await loadOrganisationStats()
                            }
                        }
                    />
                )

            case 'Competition Teams':
                return (
                    <CompetitionTeamsManager />
                )

            case 'Groups':
                return <GroupsManager />

            case 'AI Tournament Director':
                return (
                    <AITournamentDirector />
                )

            case 'Auto Fixture Generator':
                return (
                    <TournamentGenerator />
                )

            case 'Venues':
                return isClub
                    ? null
                    : <VenuesManager />
            case 'Sports Officials':
                return <OfficialsPage />

            case 'Fixtures':
                return <FixturesManager />

            case 'Trial Centre':
                return <TrialCentreManager />

            case 'Match Centre':
                return isClub && currentOrganisation.id === ACADEMY_PILOT_ORG
                    ? <ClubMatchWorkspace key={currentOrganisation.id} org={currentOrganisation.id}><ClubMatchCentre /></ClubMatchWorkspace>
                    : <ClubMatchCentre />

            case 'Results':
                if (isClub && currentOrganisation.id === ACADEMY_PILOT_ORG && workspaceMembership?.role === 'match_official') {
                    return <ClubMatchWorkspace key={currentOrganisation.id} org={currentOrganisation.id}><ResultsManager /></ClubMatchWorkspace>
                }
                return <ResultsManager />

            case 'Goals':
                return <GoalsManager />

            case 'Club Finance':
                return <ClubFinanceDashboard />

            case 'Communications':
                return currentOrganisation?.organisation_type === 'club' ? <CommunicationsManager key={currentOrganisation.id}
                    registrationDraft={registrationDraft} onRegistrationReturn={() => {
                        const scroll=registrationReturnScroll.current
                        setActiveTab('Registrations')
                        setRegistrationCommunication(undefined)
                        requestAnimationFrame(()=>window.scrollTo(0,scroll))
                    }}
                    notificationRevision={notifications.revision} onWhatsAppSetup={visibleTabs.includes('WhatsApp Setup') ? () => {
                        setNotificationTarget(null)
                        setActiveTab('WhatsApp Setup')
                    } : undefined} sourceKey={notificationTarget?.kind === 'communications.club.whatsapp.received' && notificationTarget.organisation_id === currentOrganisation.id ? notificationTarget.source_key : undefined} /> : <TournamentCommunications />
            case 'WhatsApp Setup':
                return currentOrganisation?.organisation_type === 'club' ? <ClubWhatsAppSetup key={currentOrganisation.id}
                    organisationId={currentOrganisation.id} organisationName={currentOrganisation.name} notificationRevision={notifications.revision}
                    templateTarget={notificationTarget?.kind.startsWith('communications.club.template.') && notificationTarget.organisation_id === currentOrganisation.id ? notificationTarget.target_id ?? undefined : undefined} /> : null

            case 'Sponsors':
                return <SponsorsManager />

            case 'Articles':
                return (
                    <ArticlesManager
                        onArticlesChanged={
                            loadOrganisationStats
                        }
                        createRequestKey={
                            articleCreateRequestKey
                        }
                    />
                )

            case 'Media':
                return <MediaManager />

            case 'Enquiries':
                return (
                    <EnquiriesManager />
                )

            case 'Customer Support Centre':
                return platformWorkspaceActive ? <SupportCentre key="platform"
                    organisationId={null}
                    notificationRevision={notifications.revision}
                    targetId={notificationTarget?.kind === 'support.case.updated' ? notificationTarget.target_id : null} /> : null
            case 'Customer Communications':
                return <CustomerCommunications notificationTarget={notificationTarget} notificationRevision={notifications.revision} />
            case 'Platform Operations':
                return (
                    <><BexleyPilotManager /><PlatformOperationsDashboard /></>
                )

            case 'User Access':
                return (
                    <UserManagement
                        key={
                            currentOrganisation.id
                        }
                        currentProfile={
                            effectiveProfile
                        }
                    />
                )
        }
    }

    if (!currentOrganisation) {
        return (
            <section className="min-h-screen bg-slate-950 px-4 py-10 font-sans text-white sm:px-6 lg:px-8">
                <div className="mx-auto max-w-[1600px]">
                    <div className="rounded-3xl border border-slate-800 bg-slate-900 px-6 py-12 text-center">
                        <div className="mx-auto h-9 w-9 animate-spin rounded-full border-4 border-slate-700 border-t-slate-300" />

                        <p className="mt-4 text-sm font-semibold text-slate-300">
                            Loading organisation...
                        </p>
                    </div>
                </div>
            </section>
        )
    }

    return (
        <section
            id="admin"
            className="min-h-screen bg-[var(--thq-admin-background)] px-4 py-8 font-sans text-[var(--thq-admin-text)] sm:px-6 lg:px-8"
        >
            <div className="mx-auto w-full max-w-[1600px]">
                <AdminHeader profile={effectiveProfile} onLogout={onLogout}
                    compact={platformWorkspaceActive || activeTab === 'Customer Support Centre'}
                    notifications={notificationAccess && <AdminNotificationBell feed={notifications} userId={effectiveProfile.id} open={row => {
                        if (row.kind === 'support.case.updated' && row.scope === 'platform' && platformWorkspaceActive) {
                            setNotificationTarget({ ...row })
                            setActiveTab('Customer Support Centre')
                        } else if (row.kind === 'communications.email.received' || row.kind === 'communications.whatsapp.received') {
                            setNotificationTarget({ ...row })
                            setActiveTab('Customer Communications')
                        } else if ((row.kind === 'communications.club.whatsapp.received' || row.kind.startsWith('communications.club.template.')) && row.organisation_id === clubNotificationId) {
                            setNotificationTarget({ ...row })
                            setActiveTab(row.kind.startsWith('communications.club.template.') && visibleTabs.includes('WhatsApp Setup') ? 'WhatsApp Setup' : 'Communications')
                        }
                    }} />} />
                {effectiveProfile.isPlatformAdmin && <label className="my-3 flex flex-wrap items-center gap-3">Active workspace
                    <select className="min-w-0 max-w-full rounded border border-lime-900 bg-[#152016] p-2" value={platformWorkspaceActive ? 'platform' : currentOrganisation?.id}
                        onChange={event => {
                            const target = event.target.value
                            sessionStorage.setItem('thq-admin-workspace', target === 'platform' ? 'platform' : 'organisation')
                            setNotificationTarget(null); setActiveTab('Dashboard'); setPlatformWorkspace(target === 'platform')
                            if (target !== 'platform') switchOrganisation(target)
                        }}>
                        <option value="platform">TournamentHQ Platform</option>
                        {organisationAccess.map(access => <option key={access.organisation.id} value={access.organisation.id}>{access.organisation.name}{access.organisation.organisation_type === 'club' ? ' (Club Management)' : ' (Tournament Administration)'}</option>)}
                    </select>
                </label>}

                {!platformWorkspaceActive && activeTab !== 'Customer Support Centre' && <div className="mt-4 flex flex-col gap-4 rounded-2xl border border-[color:var(--thq-admin-border)] bg-[var(--thq-admin-surface)] px-4 py-4 sm:px-5 lg:flex-row lg:items-center lg:justify-between">
                    <div className="min-w-0">
                        <p className="text-xs font-bold uppercase tracking-[0.16em] text-[var(--thq-admin-accent)]">
                            Public Website
                        </p>

                        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
                            <strong className="truncate text-sm text-white sm:text-base">
                                {currentOrganisation.name}
                            </strong>

                            {currentCompetition && (
                                <>
                                    <span
                                        className="hidden text-slate-600 sm:inline"
                                        aria-hidden="true"
                                    >
                                        •
                                    </span>

                                    <span className="truncate text-sm text-slate-400">
                                        {currentCompetition.name}
                                    </span>
                                </>
                            )}
                        </div>
                    </div>

                    <a
                        href={publicSiteUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-[var(--thq-admin-accent)] px-5 py-3 text-sm font-black text-[var(--thq-admin-on-accent)] transition hover:brightness-110 focus:outline-none focus:ring-2 focus:ring-[var(--thq-admin-accent)] focus:ring-offset-2 focus:ring-offset-[var(--thq-admin-background)]"
                        aria-label="Open the public website in a new tab"
                    >
                        <ExternalLink className="h-4 w-4" />
                        View Public Site
                    </a>
                </div>}

                <p className="mt-4 max-w-3xl text-sm leading-6 text-[var(--thq-admin-muted)] sm:text-base">
                    Your portal access is limited
                    to the modules required for
                    your assigned operational role.
                </p>

                <div className="mt-8 grid grid-cols-1 items-start gap-6 lg:grid-cols-[280px_minmax(0,1fr)] xl:grid-cols-[300px_minmax(0,1fr)]">
                    <aside className="w-full overflow-hidden rounded-3xl border border-[color:var(--thq-admin-border)] bg-[var(--thq-admin-surface)] shadow-2xl shadow-black/20">
                        <div className="border-b border-[color:var(--thq-admin-border)] px-5 py-5">
                            <TournamentHQBrand
                                variant="compact"
                                size="sm"
                                className="max-w-[170px]"
                            />

                            <strong className="mt-3 block text-lg leading-6 text-white">
                                {platformWorkspaceActive ? 'Platform Administration' : isClub
                                    ? 'Club Administration'
                                    : 'Competition Administration'}
                            </strong>

                            <span className="mt-2 block text-sm text-slate-400">
                                {formatAdminRole(
                                    activeRole,
                                    platformWorkspaceActive,
                                    isClub ? 'club' : 'competition_organiser',
                                )}
                            </span>

                            {canViewBillingDetails && (
                                <div className="mt-3 flex flex-wrap gap-2">
                                    <span className="inline-flex items-center rounded-full border border-[color:var(--thq-admin-border)] bg-black/20 px-2.5 py-1 text-[10px] font-black uppercase tracking-[0.12em] text-[var(--thq-admin-text)]">
                                        {formatSubscriptionPlan(
                                            subscriptionPlan,
                                        )}
                                    </span>

                                    <span
                                        className={`inline-flex items-center rounded-full border px-2.5 py-1 text-[10px] font-black uppercase tracking-[0.12em] ${getSubscriptionStatusClasses(
                                            subscriptionStatus,
                                        )}`}
                                    >
                                        {formatSubscriptionStatus(
                                            subscriptionStatus,
                                        )}
                                    </span>
                                </div>
                            )}
                        </div>

                        <nav
                            aria-label="Administration modules"
                            className="space-y-2 px-3 py-4"
                        >
                            {visibleNavigationSections.map(
                                (section) => {
                                    const SectionIcon =
                                        section.icon

                                    const isExpanded =
                                        expandedSections[
                                            section.id
                                            ]

                                    return (
                                        <section
                                            key={
                                                section.id
                                            }
                                            className="overflow-hidden rounded-2xl border border-lime-900/40 bg-black/10"
                                        >
                                            <button
                                                type="button"
                                                className="flex w-full items-center justify-between gap-3 px-3 py-3 text-left text-xs font-bold uppercase tracking-[0.12em] text-slate-400 transition hover:bg-lime-400/5 hover:text-lime-300"
                                                aria-expanded={
                                                    isExpanded
                                                }
                                                onClick={() =>
                                                    toggleSection(
                                                        section.id
                                                    )
                                                }
                                            >
                                                <span className="flex min-w-0 items-center gap-2.5">
                                                    <SectionIcon className="h-4 w-4 shrink-0 text-lime-400" />

                                                    <span className="truncate">
                                                        {
                                                            section.title
                                                        }
                                                    </span>
                                                </span>

                                                <ChevronDown
                                                    className={`h-4 w-4 shrink-0 transition-transform duration-200 ${
                                                        isExpanded
                                                            ? 'rotate-180'
                                                            : ''
                                                    }`}
                                                />
                                            </button>

                                            {isExpanded && (
                                                <div className="space-y-1 border-t border-lime-900/30 p-2">
                                                    {section.items.map(
                                                        (
                                                            item
                                                        ) => {
                                                            const ItemIcon =
                                                                item.icon

                                                            const isActive =
                                                                activeTab ===
                                                                item.module

                                                            const isFeatured =
                                                                item.featured

                                                            return (
                                                                <button
                                                                    key={
                                                                        item.module
                                                                    }
                                                                    type="button"
                                                                    className={`flex min-h-11 w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm font-semibold transition ${
                                                                        isActive
                                                                            ? 'bg-[var(--thq-admin-accent)] text-[var(--thq-admin-on-accent)] shadow-lg shadow-black/20'
                                                                            : isFeatured
                                                                                ? 'border border-[color:var(--thq-admin-border)] bg-[color:var(--thq-admin-border)] text-[var(--thq-admin-text)] hover:brightness-110'
                                                                                : 'text-slate-300 hover:bg-white/5 hover:text-white'
                                                                    }`}
                                                                    onClick={() =>
                                                                        setActiveTab(
                                                                            item.module
                                                                        )
                                                                    }
                                                                >
                                                                    <ItemIcon
                                                                        className={`h-4.5 w-4.5 shrink-0 ${
                                                                            isActive
                                                                                ? 'text-[var(--thq-admin-on-accent)]'
                                                                                : isFeatured
                                                                                    ? 'text-[var(--thq-admin-accent)]'
                                                                                    : 'text-slate-500'
                                                                        }`}
                                                                    />

                                                                    <span className="min-w-0 flex-1">
                                                                        {item.module === 'Communications'
                                                                            ? isClub ? 'Communications Centre' : 'Tournament Communications'
                                                                            : item.module === 'Customer Communications'
                                                                                ? 'Platform Communications'
                                                                                : item.module}
                                                                    </span>

                                                                    {item.module === 'Registrations' && Boolean(pendingRegistrations) &&
                                                                        <span className="ml-auto rounded-full bg-lime-300 px-2 text-xs text-black" aria-label={pendingRegistrations + ' pending applications'}>{pendingRegistrations}</span>}
                                                                    {item.module === 'Customer Communications' && notifications.platformUnread > 0 &&
                                                                        <span className="rounded-full bg-lime-300 px-2 text-xs font-bold text-black"
                                                                            aria-label={notifications.platformUnread + ' unread notifications'}>{notifications.platformUnread}</span>}
                                                                    {item.module === 'Communications' && isClub && notifications.clubUnread > 0 &&
                                                                        <span className="rounded-full bg-lime-300 px-2 text-xs font-bold text-black"
                                                                            aria-label={notifications.clubUnread + ' unread club notifications'}>{notifications.clubUnread}</span>}
                                                                    {item.module ===
                                                                        'Enquiries' &&
                                                                        enquiryCount >
                                                                        0 && (
                                                                            <span
                                                                                className={`inline-flex min-w-6 items-center justify-center rounded-full px-2 py-0.5 text-xs font-bold ${
                                                                                    isActive
                                                                                        ? 'bg-black/15 text-[var(--thq-admin-on-accent)]'
                                                                                        : 'bg-[var(--thq-admin-accent)] text-[var(--thq-admin-on-accent)]'
                                                                                }`}
                                                                            >
                                                                                {
                                                                                    enquiryCount
                                                                                }
                                                                            </span>
                                                                        )}
                                                                </button>
                                                            )
                                                        }
                                                    )}
                                                </div>
                                            )}
                                        </section>
                                    )
                                }
                            )}
                        </nav>
                    </aside>

                    <main className={['Customer Communications', 'Customer Support Centre'].includes(activeTab) ? 'order-first min-w-0 lg:order-none' : 'min-w-0'}>
                        {['Customer Communications', 'Customer Support Centre'].includes(activeTab) ? renderActiveModule() : (
                            <CompetitionRulesGate profile={effectiveProfile}>
                                {currentOrganisation && visibleTabs.includes('Registrations') &&
                                    (activeTab==='Registrations' || Boolean(registrationDraft)) &&
                                    <div key={currentOrganisation.id} hidden={activeTab!=='Registrations'}>
                                        <ClubRegistrations organisationId={currentOrganisation.id} registrationDraft={registrationDraft}
                                            onCompose={visibleTabs.includes('Communications') ? draft => {
                                                registrationReturnScroll.current=window.scrollY
                                                setRegistrationCommunication(draft)
                                                setActiveTab('Communications')
                                            } : undefined} />
                                    </div>}
                                {renderActiveModule()}
                            </CompetitionRulesGate>
                        )}
                    </main>
                </div>
            </div>
        </section>
    )
}