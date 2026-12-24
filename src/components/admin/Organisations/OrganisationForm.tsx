import { currencyOptions, formatCurrency } from '../../../../supabase/functions/_shared/currency'
import {
    useEffect,
    useMemo,
    useRef,
    useState,
    type ChangeEvent,
    type FormEvent,
} from 'react'

import {
    ArrowLeft,
    Building2,
    Check,
    ImagePlus,
    ChevronDown,
    Palette,
    RotateCcw,
    Save,
    ShieldCheck,
    Trash2,
    UserRound,
} from 'lucide-react'

import { supabase } from '../../../lib/supabaseClient'

import type {
    Organisation,
    OrganisationFormData,
} from './organisationTypes'

import {
    defaultOrganisation,
} from './organisationTypes'

import {
    getPlanLimits,
    getPlanModuleDefinitions,
    getPlanModules,
    normaliseSubscriptionPlan,
} from '../../../config/planEntitlements'

const clubCurrencySuggestions = {
    GB: 'GBP', GH: 'GHS', NG: 'NGN', IE: 'EUR', FR: 'EUR', DE: 'EUR',
    US: 'USD', CA: 'CAD', AU: 'AUD', NZ: 'NZD', JP: 'JPY', BH: 'BHD',
    KE: 'KES', ZA: 'ZAR', IN: 'INR', SG: 'SGD', AE: 'AED',
}
const clubCountryNames = new Intl.DisplayNames(['en'], { type: 'region' })

type OrganisationFormProps = {
    organisation?: Organisation
    saving: boolean
    onSave: (
        organisation: OrganisationFormData,
        provisionalId?: string
    ) => Promise<void>
    onCancel: () => void
    showSubscriptionControls?: boolean
    initialOrganisationType?: OrganisationFormData['organisation_type']
    fixedOrganisationType?: OrganisationFormData['organisation_type']
    initialSubscriptionPlan?: OrganisationFormData['subscription_plan']
}

type FormErrors = Partial<
    Record<
        | 'name'
        | 'slug'
        | 'owner_name'
        | 'owner_email'
        | 'primary_colour'
        | 'secondary_colour'
        | 'accent_colour'
        | 'background_colour'
        | 'surface_colour'
        | 'text_colour'
        | 'logo_url'
        | 'submit',
        string
    >
>

type ColourField = {
    field:
        | 'primary_colour'
        | 'secondary_colour'
        | 'accent_colour'
        | 'background_colour'
        | 'surface_colour'
        | 'text_colour'
    label: string
}

type PalettePreset = {
    id: string
    name: string
    description: string
    colours: Pick<
        OrganisationFormData,
        | 'primary_colour'
        | 'secondary_colour'
        | 'accent_colour'
        | 'background_colour'
        | 'surface_colour'
        | 'text_colour'
    >
}

const palettePresets: readonly PalettePreset[] = [
    {
        id: 'tournamenthq',
        name: 'TournamentHQ Green',
        description: 'The established dark TournamentHQ interface.',
        colours: {
            primary_colour: '#0F766E',
            secondary_colour: '#0F172A',
            accent_colour: '#84CC16',
            background_colour: '#071006',
            surface_colour: '#10190F',
            text_colour: '#FFFFFF',
        },
    },
    {
        id: 'clean-white',
        name: 'Clean White',
        description: 'A bright, modern workspace with professional blue actions.',
        colours: {
            primary_colour: '#FFFFFF',
            secondary_colour: '#0F172A',
            accent_colour: '#2563EB',
            background_colour: '#F8FAFC',
            surface_colour: '#FFFFFF',
            text_colour: '#0F172A',
        },
    },
    {
        id: 'professional-blue',
        name: 'Professional Blue',
        description: 'A dependable enterprise palette for leagues and governing bodies.',
        colours: {
            primary_colour: '#1D4ED8',
            secondary_colour: '#0F172A',
            accent_colour: '#38BDF8',
            background_colour: '#08111F',
            surface_colour: '#101C2E',
            text_colour: '#F8FAFC',
        },
    },
    {
        id: 'royal-purple',
        name: 'Royal Purple',
        description: 'A premium palette for tournaments and showcase events.',
        colours: {
            primary_colour: '#6D28D9',
            secondary_colour: '#1E1B4B',
            accent_colour: '#C4B5FD',
            background_colour: '#120C22',
            surface_colour: '#21143B',
            text_colour: '#FAF5FF',
        },
    },
    {
        id: 'modern-teal',
        name: 'Modern Teal',
        description: 'A fresh, contemporary identity with strong accessibility.',
        colours: {
            primary_colour: '#0F766E',
            secondary_colour: '#134E4A',
            accent_colour: '#2DD4BF',
            background_colour: '#071A18',
            surface_colour: '#0E2925',
            text_colour: '#F0FDFA',
        },
    },
    {
        id: 'premium-black',
        name: 'Premium Black',
        description: 'A restrained black-and-gold presentation.',
        colours: {
            primary_colour: '#111827',
            secondary_colour: '#000000',
            accent_colour: '#F59E0B',
            background_colour: '#030712',
            surface_colour: '#111827',
            text_colour: '#F9FAFB',
        },
    },
]

const colourFields: ColourField[] = [
    {
        field: 'primary_colour',
        label: 'Primary',
    },
    {
        field: 'secondary_colour',
        label: 'Secondary',
    },
    {
        field: 'accent_colour',
        label: 'Accent',
    },
    {
        field: 'background_colour',
        label: 'Background',
    },
    {
        field: 'surface_colour',
        label: 'Surface',
    },
    {
        field: 'text_colour',
        label: 'Text',
    },
]

const allowedImageTypes = [
    'image/png',
    'image/jpeg',
    'image/webp',
    'image/svg+xml',
]

const maximumImageSize =
    5 * 1024 * 1024

const inputClassName =
    'mt-2 w-full rounded-xl border border-lime-900/50 bg-black/20 px-4 py-3 text-white outline-none transition placeholder:text-slate-600 focus:border-lime-500/70 focus:ring-2 focus:ring-lime-500/10 disabled:cursor-not-allowed disabled:opacity-60'

const selectClassName =
    'mt-2 w-full rounded-xl border border-lime-900/50 bg-[#10190d] px-4 py-3 text-white outline-none transition focus:border-lime-500/70 focus:ring-2 focus:ring-lime-500/10 disabled:cursor-not-allowed disabled:opacity-60'

const labelClassName =
    'text-sm font-semibold text-slate-300'

function safeTrim(value: unknown): string {
    return typeof value === 'string'
        ? value.trim()
        : ''
}

function createSlug(value: unknown) {
    return safeTrim(value)
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
}

function isValidEmail(value: unknown) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(
        safeTrim(value)
    )
}

function isValidHexColour(value: unknown) {
    return /^#[0-9a-fA-F]{6}$/.test(
        safeTrim(value)
    )
}

function hexToRgb(value: unknown): [number, number, number] | null {
    if (!isValidHexColour(value)) {
        return null
    }

    return [
        Number.parseInt(safeTrim(value).slice(1, 3), 16),
        Number.parseInt(safeTrim(value).slice(3, 5), 16),
        Number.parseInt(safeTrim(value).slice(5, 7), 16),
    ]
}

function getRelativeLuminance(value: unknown): number {
    const rgb = hexToRgb(value)

    if (!rgb) {
        return 0
    }

    const channels = rgb.map((channel) => {
        const normalised = channel / 255
        return normalised <= 0.03928
            ? normalised / 12.92
            : ((normalised + 0.055) / 1.055) ** 2.4
    })

    return (
        0.2126 * channels[0] +
        0.7152 * channels[1] +
        0.0722 * channels[2]
    )
}

function getContrastRatio(foreground: unknown, background: unknown): number {
    const first = getRelativeLuminance(foreground)
    const second = getRelativeLuminance(background)
    const lighter = Math.max(first, second)
    const darker = Math.min(first, second)

    return (lighter + 0.05) / (darker + 0.05)
}

function mapOrganisationToForm(
    organisation: Organisation
): OrganisationFormData {
    return {
        ...defaultOrganisation,
        ...organisation,
        organisation_type:
            organisation.organisation_type ??
            defaultOrganisation.organisation_type,
        logo_url:
            organisation.logo_url ?? '',
        primary_colour:
            organisation.primary_colour ??
            defaultOrganisation.primary_colour,
        secondary_colour:
            organisation.secondary_colour ??
            defaultOrganisation.secondary_colour,
        accent_colour:
            organisation.accent_colour ??
            defaultOrganisation.accent_colour,
        background_colour:
            organisation.background_colour ??
            defaultOrganisation.background_colour,
        surface_colour:
            organisation.surface_colour ??
            defaultOrganisation.surface_colour,
        text_colour:
            organisation.text_colour ??
            defaultOrganisation.text_colour,
        trial_end:
            organisation.trial_end ?? '',
        owner_name:
            organisation.owner_name ?? '',
        owner_email:
            organisation.owner_email ?? '',
        owner_phone:
            organisation.owner_phone ?? '',
        enabled_modules:
            organisation.enabled_modules ??
            defaultOrganisation.enabled_modules,
    }
}

function FieldError({
                        message,
                    }: {
    message?: string
}) {
    if (!message) {
        return null
    }

    return (
        <p className="mt-2 text-xs font-semibold text-red-300">
            {message}
        </p>
    )
}

type EntityCopy = {
    lower: string
    title: string
    administrationLabel: string
    createTitle: string
    editTitle: string
    introDescription: string
    detailsTitle: string
    detailsDescription: string
    nameLabel: string
    slugLabel: string
    statusLabel: string
    logoTitle: string
    logoDescription: string
    livePreviewTitle: string
    submitCreateTitle: string
    submitSaveTitle: string
    createButtonLabel: string
    creatingButtonLabel: string
    updateButtonLabel: string
    updatingButtonLabel: string
    nameRequiredMessage: string
    slugRequiredMessage: string
    saveErrorMessage: string
}

function getEntityCopy(
    organisationType: OrganisationFormData['organisation_type'],
    onboardingWorkspace: boolean,
): EntityCopy {
    if (organisationType === 'club') {
        return {
            lower: 'club',
            title: 'Club',
            administrationLabel: onboardingWorkspace
                ? 'Club setup'
                : 'Club administration',
            createTitle: onboardingWorkspace
                ? 'Create your club'
                : 'Add club',
            editTitle: 'Edit club',
            introDescription: onboardingWorkspace
                ? 'Add the basic club details. Teams, squads, fixtures, finance and communications can be added later from the Club Portal.'
                : 'Complete the club, administrator and branding details for your TournamentHQ workspace.',
            detailsTitle: 'Club details',
            detailsDescription:
                'Club identity, public URL and public-site availability.',
            nameLabel: 'Club name',
            slugLabel: 'Club URL slug',
            statusLabel: 'Club status',
            logoTitle: 'Club logo',
            logoDescription: 'Upload the club crest or brand mark.',
            livePreviewTitle: 'Club portal',
            submitCreateTitle: 'Create this club',
            submitSaveTitle: 'Save club changes',
            createButtonLabel: 'Create club',
            creatingButtonLabel: 'Creating club...',
            updateButtonLabel: 'Update club',
            updatingButtonLabel: 'Updating club...',
            nameRequiredMessage: 'Enter the club name.',
            slugRequiredMessage: 'Enter the club URL slug.',
            saveErrorMessage: 'Unable to save club.',
        }
    }

    if (onboardingWorkspace) {
        return {
            lower: 'organiser account',
            title: 'Organiser account',
            administrationLabel: 'Competition organiser setup',
            createTitle: 'Create organiser account',
            editTitle: 'Edit organiser account',
            introDescription:
                'Add the basic organiser details. Competitions, teams, fixtures, results and public pages can be created later from the dashboard.',
            detailsTitle: 'Organiser account details',
            detailsDescription:
                'Your organiser identity, public URL and public-site availability.',
            nameLabel: 'Organiser account name',
            slugLabel: 'Public URL slug',
            statusLabel: 'Account status',
            logoTitle: 'Account logo',
            logoDescription: 'Upload a logo or brand mark for your competitions.',
            livePreviewTitle: 'Competition portal',
            submitCreateTitle: 'Create this organiser account',
            submitSaveTitle: 'Save organiser account changes',
            createButtonLabel: 'Create account',
            creatingButtonLabel: 'Creating account...',
            updateButtonLabel: 'Update account',
            updatingButtonLabel: 'Updating account...',
            nameRequiredMessage: 'Enter the organiser account name.',
            slugRequiredMessage: 'Enter the public URL slug.',
            saveErrorMessage: 'Unable to save organiser account.',
        }
    }

    return {
        lower: 'organisation',
        title: 'Organisation',
        administrationLabel: 'Organisation administration',
        createTitle: 'Add organisation',
        editTitle: 'Edit organisation',
        introDescription:
            'Complete the organisation, administrator, subscription and branding details in one place.',
        detailsTitle: 'Organisation details',
        detailsDescription:
            'Workspace identity, status and public-site availability.',
        nameLabel: 'Organisation name',
        slugLabel: 'Organisation slug',
        statusLabel: 'Organisation status',
        logoTitle: 'Organisation logo',
        logoDescription: 'Upload the customer brand mark.',
        livePreviewTitle: 'Organisation portal',
        submitCreateTitle: 'Create this organisation',
        submitSaveTitle: 'Save organisation changes',
        createButtonLabel: 'Create organisation',
        creatingButtonLabel: 'Creating organisation...',
        updateButtonLabel: 'Update organisation',
        updatingButtonLabel: 'Updating organisation...',
        nameRequiredMessage: 'Enter the organisation name.',
        slugRequiredMessage: 'Enter the organisation slug.',
        saveErrorMessage: 'Unable to save organisation.',
    }
}

function SectionHeading({
                            icon: Icon,
                            title,
                            description,
                        }: {
    icon: typeof Building2
    title: string
    description: string
}) {
    return (
        <div className="mb-5 flex items-start gap-3">
            <div className="rounded-xl bg-lime-400/10 p-2.5">
                <Icon className="h-5 w-5 text-lime-400" />
            </div>

            <div>
                <h3 className="m-0 text-lg font-bold normal-case text-white">
                    {title}
                </h3>

                <p className="mt-1 text-sm leading-6 text-slate-400">
                    {description}
                </p>
            </div>
        </div>
    )
}

export function OrganisationForm({
    organisation,
    saving,
    onSave,
    onCancel,
    showSubscriptionControls = true,
    initialOrganisationType,
    fixedOrganisationType,
    initialSubscriptionPlan,
}: OrganisationFormProps) {
    const logoInputRef =
        useRef<HTMLInputElement | null>(null)

    const [form, setForm] =
        useState<OrganisationFormData>(
            defaultOrganisation
        )

    const [clubCountry, setClubCountry] = useState('')
    const [errors, setErrors] =
        useState<FormErrors>({})

    const [uploadingLogo, setUploadingLogo] =
        useState(false)

    const [showAdvancedColours, setShowAdvancedColours] =
        useState(false)

    const provisionalId = useMemo(
        () =>
            organisation?.id ??
            crypto.randomUUID(),
        [organisation?.id]
    )

    useEffect(() => {
        if (organisation) {
            const mapped = mapOrganisationToForm(
                organisation,
            )
            const resolvedOrganisationType =
                fixedOrganisationType ??
                organisation.organisation_type
            const resolvedPlan =
                normaliseSubscriptionPlan(
                    mapped.subscription_plan,
                )
            const planModules =
                getPlanModules(
                    resolvedPlan,
                    resolvedOrganisationType,
                )

            setForm({
                ...mapped,
                organisation_type:
                    resolvedOrganisationType,
                subscription_plan:
                    resolvedPlan,
                enabled_modules:
                    mapped.enabled_modules.length > 0
                        ? mapped.enabled_modules.filter(
                              (module) =>
                                  planModules.includes(
                                      module,
                                  ),
                          )
                        : planModules,
            })
        } else {
            const resolvedOrganisationType =
                fixedOrganisationType ??
                initialOrganisationType ??
                defaultOrganisation.organisation_type
            const resolvedPlan =
                normaliseSubscriptionPlan(
                    initialSubscriptionPlan ??
                        defaultOrganisation.subscription_plan,
                )
            const planLimits =
                getPlanLimits(resolvedPlan)

            setForm({
                ...defaultOrganisation,
                organisation_type:
                    resolvedOrganisationType,
                subscription_plan:
                    resolvedPlan,
                max_users:
                    planLimits.maxUsers,
                max_competitions:
                    planLimits.maxCompetitions,
                enabled_modules:
                    getPlanModules(
                        resolvedPlan,
                        resolvedOrganisationType,
                    ),
            })
        }

        setErrors({})
    }, [
        organisation,
        initialOrganisationType,
        fixedOrganisationType,
        initialSubscriptionPlan,
    ])

    const isClubForm =
        form.organisation_type === 'club'

    const isOnboardingWorkspaceForm =
        showSubscriptionControls === false &&
        Boolean(fixedOrganisationType)

    const entityCopy = getEntityCopy(
        form.organisation_type,
        isOnboardingWorkspaceForm,
    )

    const planModuleDefinitions = useMemo(
        () =>
            getPlanModuleDefinitions(
                form.subscription_plan,
                form.organisation_type,
            ),
        [
            form.subscription_plan,
            form.organisation_type,
        ],
    )

    const selectedPlanModules = useMemo(
        () =>
            getPlanModules(
                form.subscription_plan,
                form.organisation_type,
            ),
        [
            form.subscription_plan,
            form.organisation_type,
        ],
    )

    function updateField<
        K extends keyof OrganisationFormData,
    >(
        field: K,
        value: OrganisationFormData[K]
    ) {
        setForm((previous) => ({
            ...previous,
            [field]: value,
        }))

        setErrors((previous) => ({
            ...previous,
            [field]: undefined,
            submit: undefined,
        }))
    }

    function applyOrganisationType(
        organisationType: OrganisationFormData['organisation_type'],
    ) {
        setForm((previous) => ({
            ...previous,
            organisation_type:
                organisationType,
            enabled_modules:
                getPlanModules(
                    previous.subscription_plan,
                    organisationType,
                ),
        }))

        setErrors((previous) => ({
            ...previous,
            submit: undefined,
        }))
    }

    function applySubscriptionPlan(
        plan: OrganisationFormData['subscription_plan'],
    ) {
        const resolvedPlan =
            normaliseSubscriptionPlan(plan)
        const planLimits =
            getPlanLimits(resolvedPlan)

        setForm((previous) => ({
            ...previous,
            subscription_plan:
                resolvedPlan,
            max_users:
                planLimits.maxUsers,
            max_competitions:
                planLimits.maxCompetitions,
            enabled_modules:
                getPlanModules(
                    resolvedPlan,
                    previous.organisation_type,
                ),
        }))

        setErrors((previous) => ({
            ...previous,
            submit: undefined,
        }))
    }

    async function handleLogoChange(
        event: ChangeEvent<HTMLInputElement>
    ) {
        const file =
            event.target.files?.[0]

        if (!file) {
            return
        }

        setErrors((previous) => ({
            ...previous,
            logo_url: undefined,
        }))

        if (
            !allowedImageTypes.includes(
                file.type
            )
        ) {
            setErrors((previous) => ({
                ...previous,
                logo_url:
                    'Select a PNG, JPG, WebP or SVG image.',
            }))

            event.target.value = ''
            return
        }

        if (
            file.size >
            maximumImageSize
        ) {
            setErrors((previous) => ({
                ...previous,
                logo_url:
                    'The logo must be smaller than 5 MB.',
            }))

            event.target.value = ''
            return
        }

        setUploadingLogo(true)

        try {
            const extension =
                file.name
                    .split('.')
                    .pop()
                    ?.toLowerCase() ||
                'png'

            const filePath = [
                organisation?.id ??
                provisionalId,
                'organisation-branding',
                `${crypto.randomUUID()}.${extension}`,
            ].join('/')

            const {
                error: uploadError,
            } = await supabase.storage
                .from(
                    'organisation-assets'
                )
                .upload(filePath, file, {
                    cacheControl: '3600',
                    contentType:
                    file.type,
                    upsert: false,
                })

            if (uploadError) {
                throw uploadError
            }

            const {
                data: publicUrlData,
            } = supabase.storage
                .from(
                    'organisation-assets'
                )
                .getPublicUrl(filePath)

            if (
                !publicUrlData.publicUrl
            ) {
                throw new Error(
                    'Supabase did not return a logo URL.'
                )
            }

            updateField(
                'logo_url',
                publicUrlData.publicUrl
            )
        } catch (error) {
            setErrors((previous) => ({
                ...previous,
                logo_url:
                    error instanceof Error
                        ? error.message
                        : 'The logo could not be uploaded.',
            }))
        } finally {
            setUploadingLogo(false)
            event.target.value = ''
        }
    }

    function validateForm() {
        const nextErrors: FormErrors =
            {}

        if (!safeTrim(form.name)) {
            nextErrors.name =
                entityCopy.nameRequiredMessage
        }

        if (!safeTrim(form.slug)) {
            nextErrors.slug =
                entityCopy.slugRequiredMessage
        } else if (
            !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(
                safeTrim(form.slug)
            )
        ) {
            nextErrors.slug =
                'Use lowercase letters, numbers and hyphens only.'
        }

        if (!safeTrim(form.owner_name)) {
            nextErrors.owner_name =
                'Enter the administrator name.'
        }

        if (!safeTrim(form.owner_email)) {
            nextErrors.owner_email =
                'Enter the administrator email.'
        } else if (
            !isValidEmail(
                form.owner_email
            )
        ) {
            nextErrors.owner_email =
                'Enter a valid email address.'
        }

        colourFields.forEach(
            ({ field }) => {
                if (
                    !isValidHexColour(
                        form[field]
                    )
                ) {
                    nextErrors[field] =
                        'Use a six-digit hex colour.'
                }
            }
        )

        setErrors(nextErrors)

        return (
            Object.keys(nextErrors)
                .length === 0
        )
    }

    async function handleSubmit(
        event: FormEvent<HTMLFormElement>
    ) {
        event.preventDefault()

        if (!validateForm()) {
            return
        }

        try {
            await onSave(
                {
                    ...form,
                    organisation_type:
                        fixedOrganisationType ??
                        form.organisation_type,
                    name:
                        safeTrim(form.name),
                    slug: createSlug(
                        form.slug
                    ),
                    logo_url:
                        safeTrim(form.logo_url),
                    owner_name:
                        safeTrim(form.owner_name),
                    owner_email:
                        safeTrim(form.owner_email)
                            .toLowerCase(),
                    owner_phone:
                        safeTrim(form.owner_phone),
                    enabled_modules:
                        isOnboardingWorkspaceForm
                            ? selectedPlanModules
                            : form.enabled_modules.filter(
                                  (module) =>
                                      selectedPlanModules.includes(
                                          module,
                                      ),
                              ),
                },
                organisation
                    ? undefined
                    : provisionalId
            )
        } catch (error) {
            setErrors({
                submit:
                    error instanceof Error
                        ? error.message
                        : entityCopy.saveErrorMessage,
            })
        }
    }

    function toggleModule(
        module: string,
    ) {
        if (
            !selectedPlanModules.includes(module) ||
            module === 'Dashboard'
        ) {
            return
        }

        const enabled =
            form.enabled_modules.includes(
                module,
            )

        updateField(
            'enabled_modules',
            enabled
                ? form.enabled_modules.filter(
                      (item) =>
                          item !== module,
                  )
                : [
                      ...form.enabled_modules,
                      module,
                  ],
        )
    }

    function applyPalettePreset(
        preset: PalettePreset,
    ) {
        setForm((previous) => ({
            ...previous,
            ...preset.colours,
        }))

        setErrors((previous) => ({
            ...previous,
            primary_colour: undefined,
            secondary_colour: undefined,
            accent_colour: undefined,
            background_colour: undefined,
            surface_colour: undefined,
            text_colour: undefined,
            submit: undefined,
        }))
    }

    const textContrast = getContrastRatio(
        form.text_colour,
        form.background_colour,
    )

    const surfaceContrast = getContrastRatio(
        form.text_colour,
        form.surface_colour,
    )

    const paletteIsReadable =
        textContrast >= 4.5 &&
        surfaceContrast >= 4.5

    const controlsDisabled =
        saving || uploadingLogo

    return (
        <form
            onSubmit={handleSubmit}
            className="space-y-6"
            noValidate
        >
            <section className="overflow-hidden rounded-3xl border border-lime-900/50 bg-gradient-to-br from-[#1b2a15] via-[#14200f] to-[#0d140a] p-6 lg:p-8">
                <div className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
                    <div className="flex items-start gap-4">
                        <div className="rounded-2xl bg-lime-400/10 p-3">
                            <Building2 className="h-9 w-9 text-lime-400" />
                        </div>

                        <div>
                            <p className="text-sm font-semibold uppercase tracking-[0.18em] text-lime-400">
                                {entityCopy.administrationLabel}
                            </p>

                            <h2 className="mt-2 text-3xl font-bold normal-case text-white">
                                {organisation
                                    ? entityCopy.editTitle
                                    : entityCopy.createTitle}
                            </h2>

                            <p className="mt-3 max-w-3xl leading-7 text-slate-300">
                                {entityCopy.introDescription}
                            </p>
                        </div>
                    </div>

                    <button
                        type="button"
                        disabled={
                            controlsDisabled
                        }
                        onClick={onCancel}
                        className="inline-flex items-center justify-center gap-2 rounded-xl border border-lime-900/60 bg-black/20 px-5 py-3 text-sm font-bold text-slate-200 transition hover:border-lime-500/50 hover:text-white disabled:cursor-not-allowed disabled:opacity-60"
                    >
                        <ArrowLeft className="h-4 w-4" />
                        {!organisation && fixedOrganisationType
                            ? 'Back'
                            : 'Back to organisations'}
                    </button>
                </div>
            </section>

            <div className="grid gap-6 xl:grid-cols-12">
                <section className="rounded-3xl border border-lime-900/50 bg-[#10190f] p-6 xl:col-span-7">
                    <SectionHeading
                        icon={Building2}
                        title={
                            entityCopy.detailsTitle
                        }
                        description={
                            entityCopy.detailsDescription
                        }
                    />

                    <div className="grid gap-5 md:grid-cols-2">
                        <label>
                            <span className={labelClassName}>
                                {entityCopy.nameLabel}
                                <span className="ml-1 text-red-400">
                                    *
                                </span>
                            </span>

                            <input
                                type="text"
                                value={form.name}
                                disabled={
                                    controlsDisabled
                                }
                                onChange={(event) => {
                                    const value =
                                        event.target.value

                                    updateField(
                                        'name',
                                        value
                                    )

                                    if (!organisation) {
                                        updateField(
                                            'slug',
                                            createSlug(
                                                value
                                            )
                                        )
                                    }
                                }}
                                className={inputClassName}
                            />

                            <FieldError
                                message={
                                    errors.name
                                }
                            />
                        </label>

                        <label>
                            <span className={labelClassName}>
                                {entityCopy.slugLabel}
                                <span className="ml-1 text-red-400">
                                    *
                                </span>
                            </span>

                            <input
                                type="text"
                                value={form.slug}
                                disabled={
                                    controlsDisabled
                                }
                                onChange={(event) =>
                                    updateField(
                                        'slug',
                                        createSlug(
                                            event.target.value
                                        )
                                    )
                                }
                                className={inputClassName}
                            />

                            <FieldError
                                message={
                                    errors.slug
                                }
                            />
                        </label>

                        {!organisation && (fixedOrganisationType ?? form.organisation_type) === 'club' && <fieldset className="space-y-3">
                            <legend className={labelClassName}>Club Finance settings</legend>
                            <label className="block">Club country
                                <select value={clubCountry} className={selectClassName} disabled={controlsDisabled}
                                    onChange={event => {
                                        const country = event.target.value
                                        setClubCountry(country)
                                        updateField('currency', clubCurrencySuggestions[country as keyof typeof clubCurrencySuggestions] ?? '')
                                    }}>
                                    <option value="">Select club country</option>
                                    {Object.keys(clubCurrencySuggestions).map(country =>
                                        <option key={country} value={country}>{clubCountryNames.of(country)}</option>)}
                                    <option value="other">Other country</option>
                                </select>
                            </label>
                            <label className="block">Operating currency
                                <select required value={form.currency ?? ''} className={selectClassName} disabled={controlsDisabled}
                                    onChange={event => updateField('currency', event.target.value)}>
                                    <option value="">Confirm an operating currency</option>
                                    {currencyOptions.map(({code,name}) => <option key={code} value={code}>{code} — {name}</option>)}
                                </select>
                            </label>
                            {form.currency && <p>Illustrative signing-on fee {formatCurrency(50, form.currency)}</p>}
                        </fieldset>}
                        <label>
                            <span className={labelClassName}>
                                {entityCopy.statusLabel}
                            </span>

                            <select
                                value={form.status}
                                disabled={
                                    controlsDisabled
                                }
                                onChange={(event) =>
                                    updateField(
                                        'status',
                                        event.target.value as OrganisationFormData['status']
                                    )
                                }
                                className={selectClassName}
                            >
                                <option value="active">
                                    Active
                                </option>

                                <option value="inactive">
                                    Inactive
                                </option>

                                <option value="suspended">
                                    Suspended
                                </option>
                            </select>
                        </label>

                        {!fixedOrganisationType && (
                            <label>
                                <span className={labelClassName}>
                                    Organisation type
                                </span>

                                <select
                                    value={form.organisation_type}
                                    disabled={controlsDisabled}
                                    onChange={(event) =>
                                        applyOrganisationType(
                                            event.target.value as OrganisationFormData['organisation_type'],
                                        )
                                    }
                                    className={selectClassName}
                                >
                                    <option value="competition_organiser">
                                        Competition organiser
                                    </option>
                                    <option value="club">
                                        Club / team
                                    </option>
                                </select>

                                <span className="mt-2 block text-xs leading-5 text-slate-400">
                                    {form.organisation_type === 'club'
                                        ? 'Manage your own seasons, fixtures, results, squad, officials, statistics and media without running a league.'
                                        : 'Manage leagues, tournaments, competitions, participating clubs, fixtures, results and competition operations.'}
                                </span>
                            </label>
                        )}

                        <label className="flex min-h-[76px] items-center gap-3 rounded-xl border border-lime-900/50 bg-black/20 px-4 py-3">
                            <input
                                type="checkbox"
                                checked={
                                    form.public_site_enabled
                                }
                                disabled={
                                    controlsDisabled
                                }
                                onChange={(event) =>
                                    updateField(
                                        'public_site_enabled',
                                        event.target.checked
                                    )
                                }
                                className="h-5 w-5 rounded border-lime-900 bg-[#10190d] text-lime-500 focus:ring-lime-500"
                            />

                            <span>
                                <span className="block text-sm font-semibold text-white">
                                    Enable public site
                                </span>

                                <span className="mt-1 block text-xs leading-5 text-slate-400">
                                    {form.organisation_type === 'club'
                                        ? 'Publish club fixtures, results, statistics, news and media publicly.'
                                        : 'Publish competitions, fixtures and results publicly.'}
                                </span>
                            </span>
                        </label>
                    </div>
                </section>

                <section className="rounded-3xl border border-lime-900/50 bg-[#10190f] p-6 xl:col-span-5">
                    <SectionHeading
                        icon={UserRound}
                        title="Administrator"
                        description="Primary owner and customer contact."
                    />

                    <div className="grid gap-5">
                        <label>
                            <span className={labelClassName}>
                                Administrator name
                                <span className="ml-1 text-red-400">
                                    *
                                </span>
                            </span>

                            <input
                                type="text"
                                value={
                                    form.owner_name
                                }
                                disabled={
                                    controlsDisabled
                                }
                                onChange={(event) =>
                                    updateField(
                                        'owner_name',
                                        event.target.value
                                    )
                                }
                                className={inputClassName}
                            />

                            <FieldError
                                message={
                                    errors.owner_name
                                }
                            />
                        </label>

                        <div className="grid gap-5 sm:grid-cols-2">
                            <label>
                                <span className={labelClassName}>
                                    Email
                                    <span className="ml-1 text-red-400">
                                        *
                                    </span>
                                </span>

                                <input
                                    type="email"
                                    value={
                                        form.owner_email
                                    }
                                    disabled={
                                        controlsDisabled
                                    }
                                    onChange={(event) =>
                                        updateField(
                                            'owner_email',
                                            event.target.value
                                        )
                                    }
                                    className={inputClassName}
                                />

                                <FieldError
                                    message={
                                        errors.owner_email
                                    }
                                />
                            </label>

                            <label>
                                <span className={labelClassName}>
                                    Phone
                                </span>

                                <input
                                    type="tel"
                                    value={
                                        form.owner_phone
                                    }
                                    disabled={
                                        controlsDisabled
                                    }
                                    onChange={(event) =>
                                        updateField(
                                            'owner_phone',
                                            event.target.value
                                        )
                                    }
                                    className={inputClassName}
                                />
                            </label>
                        </div>
                    </div>
                </section>

                <section className="rounded-3xl border border-lime-900/50 bg-[#10190f] p-6 xl:col-span-4">
                    <SectionHeading
                        icon={ImagePlus}
                        title={entityCopy.logoTitle}
                        description={entityCopy.logoDescription}
                    />

                    <div className="flex items-center gap-4">
                        <div className="flex h-28 w-28 shrink-0 items-center justify-center overflow-hidden rounded-2xl border border-lime-900/50 bg-black/20 p-3">
                            {form.logo_url ? (
                                <img
                                    src={
                                        form.logo_url
                                    }
                                    alt=""
                                    className="h-full w-full object-contain"
                                />
                            ) : (
                                <Building2 className="h-10 w-10 text-lime-400/60" />
                            )}
                        </div>

                        <div className="min-w-0 flex-1 space-y-3">
                            <button
                                type="button"
                                disabled={
                                    controlsDisabled
                                }
                                onClick={() =>
                                    logoInputRef.current?.click()
                                }
                                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-lime-400 px-4 py-3 text-sm font-black text-[#071006] transition hover:bg-lime-300 disabled:cursor-not-allowed disabled:opacity-60"
                            >
                                <ImagePlus className="h-4 w-4" />

                                {uploadingLogo
                                    ? 'Uploading...'
                                    : form.logo_url
                                        ? 'Replace logo'
                                        : 'Upload logo'}
                            </button>

                            {form.logo_url && (
                                <button
                                    type="button"
                                    disabled={
                                        controlsDisabled
                                    }
                                    onClick={() =>
                                        updateField(
                                            'logo_url',
                                            ''
                                        )
                                    }
                                    className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-red-800/50 bg-red-500/10 px-4 py-3 text-sm font-bold text-red-200 transition hover:bg-red-500/15 disabled:cursor-not-allowed disabled:opacity-60"
                                >
                                    <Trash2 className="h-4 w-4" />
                                    Remove logo
                                </button>
                            )}
                        </div>
                    </div>

                    <input
                        ref={logoInputRef}
                        type="file"
                        hidden
                        accept=".png,.jpg,.jpeg,.webp,.svg,image/png,image/jpeg,image/webp,image/svg+xml"
                        disabled={
                            controlsDisabled
                        }
                        onChange={
                            handleLogoChange
                        }
                    />

                    <FieldError
                        message={
                            errors.logo_url
                        }
                    />
                </section>

                {showSubscriptionControls && (
                    <section className="rounded-3xl border border-lime-900/50 bg-[#10190f] p-6 xl:col-span-4">
                        <SectionHeading
                            icon={ShieldCheck}
                            title="Subscription"
                            description="Plan, state and account limits."
                        />

                        <div className="grid gap-4 sm:grid-cols-2">
                            <label>
                                <span className={labelClassName}>
                                    Plan
                                </span>

                                <select
                                    value={
                                        form.subscription_plan
                                    }
                                    disabled={
                                        controlsDisabled
                                    }
                                    onChange={(event) =>
                                        applySubscriptionPlan(
                                            event.target.value as OrganisationFormData['subscription_plan'],
                                        )
                                    }
                                    className={selectClassName}
                                >
                                    <option value="starter">
                                        Starter
                                    </option>

                                    <option value="professional">
                                        Professional
                                    </option>

                                    <option value="enterprise">
                                        Enterprise
                                    </option>
                                </select>
                            </label>

                            <label>
                                <span className={labelClassName}>
                                    Status
                                </span>

                                <select
                                    value={
                                        form.subscription_status
                                    }
                                    disabled={
                                        controlsDisabled
                                    }
                                    onChange={(event) =>
                                        updateField(
                                            'subscription_status',
                                            event.target.value as OrganisationFormData['subscription_status']
                                        )
                                    }
                                    className={selectClassName}
                                >
                                    <option value="trial">
                                        Trial
                                    </option>

                                    <option value="active">
                                        Active
                                    </option>

                                    <option value="past_due">
                                        Past due
                                    </option>

                                    <option value="suspended">
                                        Suspended
                                    </option>

                                    <option value="cancelled">
                                        Cancelled
                                    </option>
                                </select>
                            </label>

                            <label>
                                <span className={labelClassName}>
                                    Maximum users
                                </span>

                                <input
                                    type="number"
                                    min={1}
                                    value={
                                        form.max_users
                                    }
                                    disabled={
                                        controlsDisabled
                                    }
                                    onChange={(event) =>
                                        updateField(
                                            'max_users',
                                            Number(
                                                event.target.value
                                            )
                                        )
                                    }
                                    className={inputClassName}
                                />
                            </label>

                            <label>
                                <span className={labelClassName}>
                                    Maximum competitions
                                </span>

                                <input
                                    type="number"
                                    min={1}
                                    value={
                                        form.max_competitions
                                    }
                                    disabled={
                                        controlsDisabled
                                    }
                                    onChange={(event) =>
                                        updateField(
                                            'max_competitions',
                                            Number(
                                                event.target.value
                                            )
                                        )
                                    }
                                    className={inputClassName}
                                />
                            </label>
                        </div>
                    </section>
                )}
                {!isOnboardingWorkspaceForm && (
                    <section className="rounded-3xl border border-lime-900/50 bg-[#10190f] p-6 xl:col-span-4">
                        <SectionHeading
                            icon={Check}
                            title="Plan modules"
                            description={
                                isClubForm
                                    ? 'Modules available to this club under the selected plan.'
                                    : 'Modules available to this organiser account under the selected plan.'
                            }
                        />

                        <div className="mb-4 rounded-2xl border border-sky-500/20 bg-sky-500/[0.06] px-4 py-3 text-xs font-semibold leading-5 text-sky-100">
                            Changing the plan updates this module set automatically. Use the toggles only for deliberate support exceptions within the selected plan.
                        </div>

                        <div className="grid grid-cols-2 gap-2">
                            {planModuleDefinitions.map(
                                (definition) => {
                                    const enabled =
                                        form.enabled_modules.includes(
                                            definition.key,
                                        )
                                    const locked =
                                        definition.key ===
                                        'Dashboard'

                                    return (
                                        <button
                                            key={definition.key}
                                            type="button"
                                            disabled={
                                                controlsDisabled ||
                                                locked
                                            }
                                            title={
                                                definition.description
                                            }
                                            onClick={() =>
                                                toggleModule(
                                                    definition.key,
                                                )
                                            }
                                            className={[
                                                'flex min-h-11 items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left text-xs font-semibold transition',
                                                enabled
                                                    ? 'border-lime-700/50 bg-lime-500/10 text-lime-200'
                                                    : 'border-lime-900/40 bg-black/20 text-slate-400 hover:border-lime-700/50',
                                                locked
                                                    ? 'cursor-not-allowed opacity-80'
                                                    : '',
                                            ]
                                                .filter(Boolean)
                                                .join(' ')}
                                        >
                                            <span className="truncate">
                                                {definition.label}
                                            </span>

                                            <span
                                                className={[
                                                    'flex h-5 w-5 shrink-0 items-center justify-center rounded-full border',
                                                    enabled
                                                        ? 'border-lime-400 bg-lime-400 text-[#071006]'
                                                        : 'border-slate-600 text-transparent',
                                                ].join(' ')}
                                            >
                                                <Check className="h-3.5 w-3.5" />
                                            </span>
                                        </button>
                                    )
                                },
                            )}
                        </div>
                    </section>
                )}

                <section className="rounded-3xl border border-lime-900/50 bg-[#10190f] p-6 xl:col-span-12">
                    <SectionHeading
                        icon={Palette}
                        title="Brand palette"
                        description="Choose a professionally balanced palette, preview it immediately and customise individual colours only when required."
                    />

                    <div className="grid gap-6 xl:grid-cols-[minmax(0,1.25fr)_minmax(320px,0.75fr)]">
                        <div className="space-y-5">
                            <div>
                                <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
                                    <div>
                                        <h4 className="m-0 text-base font-bold text-white">
                                            Recommended palettes
                                        </h4>

                                        <p className="mt-1 text-sm leading-6 text-slate-400">
                                            Select a complete palette rather than trying to coordinate six colours independently.
                                        </p>
                                    </div>

                                    <button
                                        type="button"
                                        disabled={controlsDisabled}
                                        onClick={() =>
                                            applyPalettePreset(
                                                palettePresets[0],
                                            )
                                        }
                                        className="inline-flex items-center justify-center gap-2 rounded-xl border border-lime-900/60 bg-black/20 px-4 py-2.5 text-sm font-bold text-slate-200 transition hover:border-lime-500/50 hover:text-white disabled:cursor-not-allowed disabled:opacity-60"
                                    >
                                        <RotateCcw className="h-4 w-4" />
                                        Reset default
                                    </button>
                                </div>

                                <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                                    {palettePresets.map((preset) => {
                                        const selected =
                                            colourFields.every(
                                                ({ field }) =>
                                                    form[field].toUpperCase() ===
                                                    preset.colours[field].toUpperCase(),
                                            )

                                        return (
                                            <button
                                                key={preset.id}
                                                type="button"
                                                disabled={controlsDisabled}
                                                onClick={() =>
                                                    applyPalettePreset(
                                                        preset,
                                                    )
                                                }
                                                className={[
                                                    'rounded-2xl border p-4 text-left transition disabled:cursor-not-allowed disabled:opacity-60',
                                                    selected
                                                        ? 'border-lime-400 bg-lime-500/10 ring-2 ring-lime-400/20'
                                                        : 'border-lime-900/40 bg-black/20 hover:border-lime-700/60',
                                                ].join(' ')}
                                            >
                                                <div className="flex items-center gap-1.5">
                                                    {colourFields.map(
                                                        ({ field }) => (
                                                            <span
                                                                key={field}
                                                                aria-hidden="true"
                                                                className="h-7 flex-1 rounded-md border border-white/10"
                                                                style={{
                                                                    backgroundColor:
                                                                        preset.colours[field],
                                                                }}
                                                            />
                                                        ),
                                                    )}
                                                </div>

                                                <div className="mt-3 flex items-center justify-between gap-3">
                                                    <strong className="text-sm text-white">
                                                        {preset.name}
                                                    </strong>

                                                    {selected && (
                                                        <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-lime-400 text-[#071006]">
                                                            <Check className="h-4 w-4" />
                                                        </span>
                                                    )}
                                                </div>

                                                <p className="mt-2 text-xs leading-5 text-slate-400">
                                                    {preset.description}
                                                </p>
                                            </button>
                                        )
                                    })}
                                </div>
                            </div>

                            <div className="overflow-hidden rounded-2xl border border-lime-900/40 bg-black/20">
                                <button
                                    type="button"
                                    disabled={controlsDisabled}
                                    onClick={() =>
                                        setShowAdvancedColours(
                                            (current) => !current,
                                        )
                                    }
                                    className="flex w-full items-center justify-between gap-4 px-5 py-4 text-left transition hover:bg-white/5 disabled:cursor-not-allowed disabled:opacity-60"
                                    aria-expanded={showAdvancedColours}
                                >
                                    <span>
                                        <span className="block text-sm font-bold text-white">
                                            Advanced colour controls
                                        </span>

                                        <span className="mt-1 block text-xs leading-5 text-slate-400">
                                            Fine-tune individual colours using a picker or a six-digit hex value.
                                        </span>
                                    </span>

                                    <ChevronDown
                                        className={[
                                            'h-5 w-5 shrink-0 text-lime-400 transition-transform',
                                            showAdvancedColours
                                                ? 'rotate-180'
                                                : '',
                                        ].join(' ')}
                                    />
                                </button>

                                {showAdvancedColours && (
                                    <div className="grid gap-4 border-t border-lime-900/40 p-5 sm:grid-cols-2 lg:grid-cols-3">
                                        {colourFields.map(
                                            ({ field, label }) => (
                                                <label
                                                    key={field}
                                                    className="rounded-2xl border border-lime-900/40 bg-[#10190d] p-4"
                                                >
                                                    <span className={labelClassName}>
                                                        {label}
                                                    </span>

                                                    <div className="mt-3 flex items-center gap-3">
                                                        <input
                                                            type="color"
                                                            value={form[field]}
                                                            disabled={controlsDisabled}
                                                            onChange={(event) =>
                                                                updateField(
                                                                    field,
                                                                    event.target.value.toUpperCase(),
                                                                )
                                                            }
                                                            className="h-11 w-14 shrink-0 cursor-pointer rounded-lg border border-lime-900/50 bg-[#10190d] p-1"
                                                        />

                                                        <input
                                                            type="text"
                                                            value={form[field]}
                                                            disabled={controlsDisabled}
                                                            onChange={(event) =>
                                                                updateField(
                                                                    field,
                                                                    event.target.value.toUpperCase(),
                                                                )
                                                            }
                                                            className="min-w-0 flex-1 rounded-lg border border-lime-900/50 bg-black/20 px-3 py-2 font-mono text-xs uppercase text-white outline-none focus:border-lime-500/70"
                                                        />
                                                    </div>

                                                    <FieldError
                                                        message={errors[field]}
                                                    />
                                                </label>
                                            ),
                                        )}
                                    </div>
                                )}
                            </div>
                        </div>

                        <aside className="space-y-4">
                            <div className="rounded-2xl border border-lime-900/40 bg-black/20 p-4">
                                <div className="flex items-center justify-between gap-3">
                                    <div>
                                        <p className="text-xs font-bold uppercase tracking-[0.14em] text-lime-400">
                                            Live preview
                                        </p>

                                        <h4 className="mt-1 text-base font-bold text-white">
                                            {entityCopy.livePreviewTitle}
                                        </h4>
                                    </div>

                                    <span
                                        className={[
                                            'rounded-full border px-3 py-1 text-xs font-bold',
                                            paletteIsReadable
                                                ? 'border-lime-700/50 bg-lime-500/10 text-lime-300'
                                                : 'border-amber-700/50 bg-amber-500/10 text-amber-200',
                                        ].join(' ')}
                                    >
                                        {paletteIsReadable
                                            ? 'Readable'
                                            : 'Low contrast'}
                                    </span>
                                </div>

                                <div
                                    className="mt-4 overflow-hidden rounded-2xl border shadow-xl"
                                    style={{
                                        backgroundColor:
                                        form.background_colour,
                                        borderColor:
                                        form.accent_colour,
                                        color:
                                        form.text_colour,
                                    }}
                                >
                                    <div
                                        className="flex items-center justify-between border-b px-4 py-3"
                                        style={{
                                            backgroundColor:
                                            form.surface_colour,
                                            borderColor:
                                            form.accent_colour,
                                        }}
                                    >
                                        <div className="flex items-center gap-3">
                                            <div
                                                className="h-9 w-9 rounded-xl"
                                                style={{
                                                    backgroundColor:
                                                    form.primary_colour,
                                                }}
                                            />

                                            <div>
                                                <strong className="block text-sm">
                                                    {form.name ||
                                                        `Your ${entityCopy.lower}`}
                                                </strong>

                                                <span className="text-xs opacity-70">
                                                    {isClubForm
                                                        ? 'Club Administration'
                                                        : 'Competition Administration'}
                                                </span>
                                            </div>
                                        </div>

                                        <button
                                            type="button"
                                            tabIndex={-1}
                                            className="rounded-lg px-3 py-2 text-xs font-black"
                                            style={{
                                                backgroundColor:
                                                form.accent_colour,
                                                color:
                                                    getContrastRatio(
                                                        '#071006',
                                                        form.accent_colour,
                                                    ) >= 4.5
                                                        ? '#071006'
                                                        : '#FFFFFF',
                                            }}
                                        >
                                            View site
                                        </button>
                                    </div>

                                    <div className="grid grid-cols-[94px_1fr] gap-3 p-3">
                                        <div
                                            className="space-y-2 rounded-xl p-2"
                                            style={{
                                                backgroundColor:
                                                form.surface_colour,
                                            }}
                                        >
                                            {['Dashboard', 'Teams', 'Fixtures'].map(
                                                (item, index) => (
                                                    <div
                                                        key={item}
                                                        className="rounded-lg px-2 py-2 text-[10px] font-bold"
                                                        style={{
                                                            backgroundColor:
                                                                index === 0
                                                                    ? form.accent_colour
                                                                    : 'transparent',
                                                            color:
                                                                index === 0
                                                                    ? getContrastRatio(
                                                                        '#071006',
                                                                        form.accent_colour,
                                                                    ) >= 4.5
                                                                        ? '#071006'
                                                                        : '#FFFFFF'
                                                                    : form.text_colour,
                                                            opacity:
                                                                index === 0
                                                                    ? 1
                                                                    : 0.72,
                                                        }}
                                                    >
                                                        {item}
                                                    </div>
                                                ),
                                            )}
                                        </div>

                                        <div className="space-y-3">
                                            <div
                                                className="h-11 rounded-xl"
                                                style={{
                                                    backgroundColor:
                                                    form.surface_colour,
                                                }}
                                            />

                                            <div className="grid grid-cols-2 gap-3">
                                                {[1, 2].map((item) => (
                                                    <div
                                                        key={item}
                                                        className="h-20 rounded-xl border"
                                                        style={{
                                                            backgroundColor:
                                                            form.surface_colour,
                                                            borderColor:
                                                            form.primary_colour,
                                                        }}
                                                    />
                                                ))}
                                            </div>
                                        </div>
                                    </div>
                                </div>
                            </div>

                            <div
                                className={[
                                    'rounded-2xl border px-4 py-3 text-sm leading-6',
                                    paletteIsReadable
                                        ? 'border-lime-800/50 bg-lime-500/10 text-lime-200'
                                        : 'border-amber-700/50 bg-amber-500/10 text-amber-100',
                                ].join(' ')}
                            >
                                {paletteIsReadable
                                    ? 'The selected text, background and surface colours meet the recommended contrast threshold.'
                                    : 'Increase the contrast between the text colour and the background or surface colour before saving.'}
                            </div>
                        </aside>
                    </div>
                </section>
            </div>

            {errors.submit && (
                <div
                    role="alert"
                    className="rounded-2xl border border-red-800/50 bg-red-500/10 px-5 py-4 text-sm font-semibold text-red-200"
                >
                    {errors.submit}
                </div>
            )}

            <section className="flex flex-col gap-4 rounded-3xl border border-lime-800/50 bg-gradient-to-r from-[#15250f] to-[#0d170b] p-6 sm:flex-row sm:items-center sm:justify-between">
                <div>
                    <h3 className="m-0 text-lg font-bold normal-case text-white">
                        {organisation
                            ? entityCopy.submitSaveTitle
                            : entityCopy.submitCreateTitle}
                    </h3>

                    <p className="mt-1 text-sm text-slate-400">
                        {isOnboardingWorkspaceForm
                            ? 'You can update these details later from your dashboard.'
                            : 'All details above will be validated before saving.'}
                    </p>
                </div>

                <div className="flex flex-col-reverse gap-3 sm:flex-row">
                    <button
                        type="button"
                        disabled={
                            controlsDisabled
                        }
                        onClick={onCancel}
                        className="inline-flex min-h-12 items-center justify-center rounded-xl border border-lime-900/60 bg-black/20 px-6 py-3 text-sm font-bold text-slate-200 transition hover:border-lime-500/50 hover:text-white disabled:cursor-not-allowed disabled:opacity-60"
                    >
                        Cancel
                    </button>

                    <button
                        type="submit"
                        disabled={
                            controlsDisabled
                        }
                        className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-lime-400 px-7 py-3 text-sm font-black text-[#071006] transition hover:bg-lime-300 disabled:cursor-not-allowed disabled:opacity-60"
                    >
                        <Save className="h-5 w-5" />

                        {saving
                            ? organisation
                                ? entityCopy.updatingButtonLabel
                                : entityCopy.creatingButtonLabel
                            : organisation
                                ? entityCopy.updateButtonLabel
                                : entityCopy.createButtonLabel}
                    </button>
                </div>
            </section>
        </form>
    )
}