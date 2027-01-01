import { preferenceFailure, verifiedPilotRetry } from '../_shared/whatsapp/verifiedPilotRetry.ts'
import { retrieveArchivedSentEmail } from '../_shared/archivedSentEmail.ts'
import { publicClubEmailLogo } from '../_shared/clubEmail.ts'
import { dispatchRegistrationOutcome, outcomeTemplate, type OutcomeChannel, type RegistrationOutcomeJob, outcomeContent } from '../_shared/registrationOutcomes.ts'
import { reminderTemplateParameters, workerSecretMatches } from '../_shared/calendarReminders.ts'
import { registrationCorrectionMessage, registrationCorrectionTemplate, registrationInvitationTemplate } from '../_shared/registrationInvitation.ts'
import { parsePhoneNumberFromString } from 'npm:libphonenumber-js@1.13.19/max'
import { hasInternationalTelephoneShape } from '../_shared/internationalTelephone.ts'
import { parseTelephoneNumber } from '../_shared/telephoneNumber.ts'
import { parseReplyAttachment, uploadReplyAttachment } from '../_shared/whatsapp/replyAttachment.ts'
import { assessCustomerBilling } from '../_shared/whatsapp/billingConfirmation.ts'
// @ts-ignore
import { createClient } from 'npm:@supabase/supabase-js@^2'
// @ts-ignore
import { type SupabaseClient } from 'npm:@supabase/supabase-js@^2'
// @ts-ignore
import {type User} from 'npm:@supabase/supabase-js@^2'

import {
    getProviderStatuses,
    channelDryRunEnabled,
    getSelectedProvider,
    sendWithProvider,
    type ProviderChannel,
    type ProviderName,
// @ts-ignore -- Deno requires explicit .ts paths; the React IDE configuration does not allow them.
} from '../_shared/communicationsProviders.ts'

// @ts-ignore -- Deno requires explicit .ts paths.
import { eligibleControlledTemplate, listSendableWorkspaceTemplates, manageWorkspaceTemplates, verifyWorkspaceTemplateAccess, WorkspaceTemplateError, workspaceTemplateActions, type WorkspaceTemplateAction } from '../_shared/workspaceWhatsAppTemplates.ts'
import { loadWhatsAppConnection, decryptToken, metaRequest, connectionReady, whatsAppReadinessDetail, metaConfigured, metaMessagingConfigured, provisionWhatsAppConnection, metaEnvironment, metaVersion, sendMetaWhatsApp, connectWhatsApp, checkClubWhatsAppReadiness, buildWhatsAppTemplate, renderWhatsAppTemplate, sendClubWhatsApp, type WhatsAppConnection, type WhatsAppTemplate, type WhatsAppSelection } from '../_shared/clubWhatsApp.ts'
import { listManagedWhatsAppTemplates, managedTemplateRequiresWorkflow, managedWhatsAppBinding, resolveManagedWhatsAppSend } from '../_shared/managedWhatsAppOutbound.ts'
import { calendarSessionNotification, privatePaymentRequestNotification } from '../_shared/whatsapp/masterCatalogue.ts'
import { clubFixtureWhatsAppBody, clubFixtureWhatsAppDetails, clubFixtureWhatsAppParameters } from '../_shared/whatsapp/clubFixture.ts'
import { createFinanceWhatsAppReview, verifyFinanceWhatsAppReview } from '../_shared/financeWhatsAppReview.ts'

// Minimal module-local typing for editors using the React TypeScript project.
// Runtime remains Deno; deno check verifies the full function and its imports.
declare const Deno: {
    env: { get(name: string): string | undefined }
    serve(handler: (request: Request) => Response | Promise<Response>): unknown
}

// @ts-ignore -- Deno requires explicit .ts paths.
import { requireCompetition, tournamentDirectory, tournamentFixtures, resolveTournamentRecipients, TournamentCommunicationError } from '../_shared/tournamentCommunications.ts'

type CommunicationAction =
    | 'tournament_directory'
    | 'tournament_fixtures'
    | 'tournament_contact'
    | 'tournament_external_save'
    | 'tournament_external_delete'
    | 'provider_status'
    | 'club_email_settings'
    | 'club_email_request_reply'
    | 'club_email_confirm_reply'
    | 'list_templates'
    | 'recipient_directory'
    | 'history'
    | 'sent_email_detail'
    | 'send'
    | 'whatsapp_status'
    | 'whatsapp_begin'
    | 'whatsapp_connect'
    | 'whatsapp_refresh_token'
    | 'whatsapp_disconnect'
    | 'whatsapp_templates'
    | 'whatsapp_customer_readiness'
    | 'whatsapp_club_inbox'
    | 'whatsapp_club_media'
    | 'whatsapp_club_reply'
    | 'whatsapp_confirm_customer_billing'
    | WorkspaceTemplateAction
    | 'whatsapp_controlled_test_status'
    | 'whatsapp_controlled_test_send'
    | 'whatsapp_controlled_test_activate'

type MessageClass = 'service' | 'marketing'

type JsonRecord = Record<string, unknown>

type CommunicationSettingsRow = {
    organisation_id: string
    email_enabled: boolean
    sms_enabled: boolean
    whatsapp_enabled: boolean
    default_channels: string[]
    default_country_code: string
    sender_name: string | null
    reply_to_email: string | null
}

type TemplateRow = {
    id: string
    organisation_id: string | null
    code: string
    name: string
    category: string
    message_class: MessageClass
    subject_template: string | null
    body_template: string
    variables: unknown
    provider_template_refs: unknown
    system_defined: boolean
    active: boolean
}

type RecipientInput = {
    officialUserId?: string | null
    tournamentContactId?: string | null
    recipientName: string
    email: string | null
    phone: string | null
    whatsappPhone: string | null
    playerId: string | null
    teamId: string | null
    contactId: string | null
    variables: Record<string, string>
}

type AccessContext = {
    admin: SupabaseClient
    accessToken: string
    user: User
    organisationId: string
    organisationName: string
    organisationType: string
    competitionId?: string
    canSendGeneral: boolean
    canSendFinance: boolean
    isPlatformAdmin: boolean
}

class CommunicationsError extends Error {
    readonly status: number

    constructor(status: number, message: string) {
        super(message)
        this.name = 'CommunicationsError'
        this.status = status
    }
}

const corsHeaders: Record<string, string> = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers':
        'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

function jsonResponse(body: unknown, status = 200): Response {
    return new Response(
        JSON.stringify(body),
        {
            status,
            headers: {
                ...corsHeaders,
                'Content-Type': 'application/json',
            },
        },
    )
}

function requiredEnvironment(name: string): string {
    const value = Deno.env.get(name)?.trim()
    if (!value) {
        throw new CommunicationsError(
            500,
            `Missing required environment variable: ${name}`,
        )
    }
    return value
}

function adminClient(): SupabaseClient {
    return createClient(
        requiredEnvironment('SUPABASE_URL'),
        requiredEnvironment('SUPABASE_SERVICE_ROLE_KEY'),
        {
            auth: {
                persistSession: false,
                autoRefreshToken: false,
            },
        },
    )
}

function bearerToken(request: Request): string {
    const authorization =
        request.headers.get('Authorization')

    if (
        !authorization ||
        !authorization.startsWith('Bearer ')
    ) {
        throw new CommunicationsError(
            401,
            'Authentication is required.',
        )
    }

    const token = authorization.slice(7).trim()
    if (!token) {
        throw new CommunicationsError(
            401,
            'Authentication is required.',
        )
    }

    return token
}

function isRecord(value: unknown): value is JsonRecord {
    return (
        typeof value === 'object' &&
        value !== null &&
        !Array.isArray(value)
    )
}

async function requestBody(
    request: Request,
): Promise<JsonRecord> {
    try {
        const value = await request.json() as unknown
        if (!isRecord(value)) {
            throw new CommunicationsError(
                400,
                'A JSON object is required.',
            )
        }
        return value
    } catch (error) {
        if (error instanceof CommunicationsError || error instanceof TournamentCommunicationError) {
            throw error
        }
        throw new CommunicationsError(
            400,
            'A valid JSON request body is required.',
        )
    }
}

function stringValue(
    record: JsonRecord,
    key: string,
): string | null {
    const value = record[key]
    if (value === null || value === undefined || value === '') {
        return null
    }
    if (typeof value !== 'string') {
        throw new CommunicationsError(
            400,
            `${key} must be a string.`,
        )
    }
    return value.trim() || null
}

function requiredString(
    record: JsonRecord,
    key: string,
): string {
    const value = stringValue(record, key)
    if (!value) {
        throw new CommunicationsError(
            400,
            `${key} is required.`,
        )
    }
    return value
}

function numberValue(
    record: JsonRecord,
    key: string,
    fallback: number,
): number {
    const value = record[key]
    if (value === null || value === undefined) {
        return fallback
    }
    if (
        typeof value !== 'number' ||
        !Number.isFinite(value)
    ) {
        throw new CommunicationsError(
            400,
            `${key} must be a number.`,
        )
    }
    return value
}

function actionValue(value: string): CommunicationAction {
    if (
        ['tournament_directory', 'tournament_fixtures', 'tournament_contact', 'tournament_external_save', 'tournament_external_delete'].includes(value) ||
        value === 'provider_status' ||
        value === 'club_email_settings' || value === 'club_email_request_reply' || value === 'club_email_confirm_reply' ||
        value === 'list_templates' ||
        value === 'recipient_directory' ||
        value === 'history' || value === 'sent_email_detail' ||
        value === 'send' ||
        [...workspaceTemplateActions, 'whatsapp_controlled_test_status', 'whatsapp_controlled_test_send', 'whatsapp_controlled_test_activate', 'whatsapp_status', 'whatsapp_begin', 'whatsapp_connect', 'whatsapp_refresh_token', 'whatsapp_disconnect', 'whatsapp_templates', 'whatsapp_customer_readiness', 'whatsapp_confirm_customer_billing', 'whatsapp_club_inbox', 'whatsapp_club_media', 'whatsapp_club_reply'].includes(value)
    ) {
        return value as CommunicationAction
    }

    throw new CommunicationsError(
        400,
        'A valid communications action is required.',
    )
}

function channelValue(value: unknown): ProviderChannel {
    if (
        value === 'email' ||
        value === 'sms' ||
        value === 'whatsapp'
    ) {
        return value
    }

    throw new CommunicationsError(
        400,
        'A communication channel is invalid.',
    )
}

function channelsValue(value: unknown): ProviderChannel[] {
    if (!Array.isArray(value)) {
        throw new CommunicationsError(
            400,
            'channels must be an array.',
        )
    }

    const channels = Array.from(
        new Set(value.map(channelValue)),
    )

    if (channels.length === 0) {
        throw new CommunicationsError(
            400,
            'Select at least one communication channel.',
        )
    }

    return channels
}


function routingModeValue(
    value: unknown,
    hasExplicitChannels: boolean,
): 'auto' | 'explicit' {
    if (value === undefined || value === null || value === '') {
        return hasExplicitChannels ? 'explicit' : 'auto'
    }
    if (value === 'auto' || value === 'explicit') {
        return value
    }
    throw new CommunicationsError(
        400,
        'routingMode must be auto or explicit.',
    )
}

function preferredChannelOrder(
    settings: CommunicationSettingsRow,
): ProviderChannel[] {
    const configuredOrder = settings.default_channels
        .filter((channel): channel is ProviderChannel =>
            channel === 'email' ||
            channel === 'sms' ||
            channel === 'whatsapp',
        )

    return Array.from(new Set<ProviderChannel>([
        ...configuredOrder,
        'whatsapp',
        'email',
        'sms',
    ]))
}

function liveProviderAvailable(
    channel: ProviderChannel,
    connection: WhatsAppConnection | null,
): boolean {
    if (channel === 'whatsapp') return connectionReady(connection)
    const provider = getSelectedProvider(channel)
    if (provider === 'mock' || provider === 'unconfigured') {
        return false
    }

    const status = getProviderStatuses().find(
        (item) => item.channel === channel,
    )

    return status?.configured === true
}

function targetForChannel(
    channel: ProviderChannel,
    recipient: RecipientInput,
    phone: string | null,
    whatsappPhone: string | null,
): string | null {
    if (channel === 'email') {
        return recipient.email
    }
    if (channel === 'sms') {
        return phone
    }
    return whatsappPhone
}

function messageClassValue(
    value: unknown,
): MessageClass {
    if (value === undefined || value === null) {
        return 'service'
    }
    if (value === 'service' || value === 'marketing') {
        return value
    }
    throw new CommunicationsError(
        400,
        'messageClass must be service or marketing.',
    )
}

function scalarVariable(value: unknown): string {
    if (value === null || value === undefined) return ''
    if (
        typeof value === 'string' ||
        typeof value === 'number' ||
        typeof value === 'boolean'
    ) {
        return String(value)
    }
    return ''
}

function variablesValue(
    value: unknown,
): Record<string, string> {
    if (value === undefined || value === null) {
        return {}
    }
    if (!isRecord(value)) {
        throw new CommunicationsError(
            400,
            'recipient variables must be an object.',
        )
    }

    return Object.fromEntries(
        Object.entries(value).map(([key, item]) => [
            key,
            scalarVariable(item),
        ]),
    )
}

function recipientValue(value: unknown): RecipientInput {
    if (!isRecord(value)) {
        throw new CommunicationsError(
            400,
            'Each recipient must be an object.',
        )
    }

    return {
        officialUserId: stringValue(value, 'officialUserId'),
        recipientName:
            requiredString(value, 'recipientName'),
        email:
            stringValue(value, 'email')?.toLowerCase() ?? null,
        phone:
            stringValue(value, 'phone'),
        whatsappPhone:
            stringValue(value, 'whatsappPhone'),
        playerId:
            stringValue(value, 'playerId'),
        teamId:
            stringValue(value, 'teamId'),
        contactId:
            stringValue(value, 'contactId'),
        variables:
            variablesValue(value.variables),
    }
}

function recipientsValue(value: unknown): RecipientInput[] {
    if (!Array.isArray(value)) {
        throw new CommunicationsError(
            400,
            'recipients must be an array.',
        )
    }

    if (value.length === 0) {
        throw new CommunicationsError(
            400,
            'Add at least one recipient.',
        )
    }

    if (value.length > 50) {
        throw new CommunicationsError(
            400,
            'A single send can contain a maximum of 50 recipients.',
        )
    }

    return value.map(recipientValue)
}

function isUuid(value: string | null): boolean {
    if (!value) return false
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
}

async function requireAccess(
    request: Request,
    organisationId: string,
): Promise<AccessContext> {
    const admin = adminClient()
    const token = bearerToken(request)

    const {
        data: userData,
        error: userError,
    } = await admin.auth.getUser(token)

    if (userError || !userData.user) {
        throw new CommunicationsError(
            401,
            'Your TournamentHQ session could not be verified.',
        )
    }

    const user = userData.user

    const {
        data: organisation,
        error: organisationError,
    } = await admin
        .from('organisations')
        .select('id,name,status,organisation_type')
        .eq('id', organisationId)
        .maybeSingle()

    if (organisationError) {
        throw new CommunicationsError(
            500,
            organisationError.message,
        )
    }

    if (!organisation) {
        throw new CommunicationsError(
            404,
            'The selected organisation does not exist.',
        )
    }

    if (organisation.status !== 'active') {
        throw new CommunicationsError(
            403,
            'Communications is available only for active organisations.',
        )
    }

    const {
        data: platformAdmin,
        error: platformAdminError,
    } = await admin
        .from('platform_admins')
        .select('active')
        .eq('user_id', user.id)
        .eq('active', true)
        .maybeSingle()

    if (platformAdminError) {
        throw new CommunicationsError(
            500,
            platformAdminError.message,
        )
    }

    const {
        data: membership,
        error: membershipError,
    } = await admin
        .from('organisation_memberships')
        .select('role,active')
        .eq('organisation_id', organisationId)
        .eq('user_id', user.id)
        .eq('active', true)
        .maybeSingle()

    if (membershipError) {
        throw new CommunicationsError(
            500,
            membershipError.message,
        )
    }

    if (!membership) {
        throw new CommunicationsError(403, 'Active organisation membership is required for customer communications.')
    }
    const { data: actor, error: actorError } = await admin.from('profiles')
        .select('active').eq('id', user.id).eq('active', true).maybeSingle()
    if (actorError) throw new CommunicationsError(500, 'Unable to verify communications access.')
    if (!actor) throw new CommunicationsError(403, 'Active profile is required for customer communications.')

    const canSendGeneral =
        membership.role === 'competition_manager' ||
        membership.role === 'super_admin'

    let canSendFinance = canSendGeneral

    if (
        !canSendFinance &&
        organisation.organisation_type === 'club'
    ) {
        const {
            data: financeRows,
            error: financeError,
        } = await admin
            .from('club_finance_access')
            .select('role,active')
            .eq('organisation_id', organisationId)
            .eq('user_id', user.id)
            .eq('active', true)

        if (financeError) {
            throw new CommunicationsError(
                500,
                financeError.message,
            )
        }

        canSendFinance = (financeRows ?? []).some(
            (row: { role: string }) =>
                row.role === 'treasurer' ||
                row.role === 'finance_admin',
        )
    }

    return {
        admin,
        accessToken: token,
        user,
        organisationId,
        organisationName: organisation.name,
        organisationType: organisation.organisation_type,
        canSendGeneral,
        canSendFinance,
        isPlatformAdmin: Boolean(platformAdmin),
    }
}

async function loadSettings(
    context: AccessContext,
): Promise<CommunicationSettingsRow> {
    const {
        data,
        error,
    } = await context.admin
        .from('communication_settings')
        .select('*')
        .eq('organisation_id', context.organisationId)
        .maybeSingle()

    if (error) {
        throw new CommunicationsError(
            500,
            error.message,
        )
    }

    return data as CommunicationSettingsRow | null ?? {
        organisation_id: context.organisationId,
        email_enabled: true,
        sms_enabled: true,
        whatsapp_enabled: true,
        default_channels: ['whatsapp', 'email', 'sms'],
        default_country_code: '44',
        sender_name: context.organisationName,
        reply_to_email: null,
    }
}

function jsonStringArray(value: unknown): string[] {
    if (!Array.isArray(value)) return []
    return value.filter(
        (item): item is string =>
            typeof item === 'string',
    )
}

function providerRefs(
    value: unknown,
): Record<string, Record<string, string>> {
    if (!isRecord(value)) return {}

    const result: Record<string, Record<string, string>> = {}
    for (const [provider, channels] of Object.entries(value)) {
        if (!isRecord(channels)) continue
        result[provider] = Object.fromEntries(
            Object.entries(channels)
                .filter((entry): entry is [string, string] =>
                    typeof entry[1] === 'string' &&
                    entry[1].trim().length > 0,
                )
                .map(([channel, ref]) => [
                    channel,
                    ref.trim(),
                ]),
        )
    }
    return result
}

function mapTemplate(row: TemplateRow): JsonRecord {
    return {
        id: row.id,
        organisationId: row.organisation_id,
        code: row.code,
        name: row.name,
        category: row.category,
        messageClass: row.message_class,
        subjectTemplate: row.subject_template,
        bodyTemplate: row.body_template,
        variables: jsonStringArray(row.variables),
        providerTemplateRefs:
            providerRefs(row.provider_template_refs),
        systemDefined: row.system_defined,
        active: row.active,
    }
}

async function effectiveTemplates(
    context: AccessContext,
): Promise<TemplateRow[]> {
    const {
        data,
        error,
    } = await context.admin
        .from('communication_templates')
        .select('*')
        .or(
            `organisation_id.is.null,organisation_id.eq.${context.organisationId}`,
        )
        .eq('active', true)
        .order('category')
        .order('name')

    if (error) {
        throw new CommunicationsError(
            500,
            error.message,
        )
    }

    const rows = (data ?? []) as TemplateRow[]
    const byCode = new Map<string, TemplateRow>()

    for (const row of rows) {
        const current = byCode.get(row.code)
        if (
            !current ||
            (
                current.organisation_id === null &&
                row.organisation_id === context.organisationId
            )
        ) {
            byCode.set(row.code, row)
        }
    }

    return [...byCode.values()].sort((left, right) =>
        `${left.category}:${left.name}`.localeCompare(
            `${right.category}:${right.name}`,
        ),
    )
}

function renderTemplate(
    template: string | null,
    variables: Record<string, string>,
): string | null {
    if (template === null) return null

    return template.replace(
        /{{\s*([a-zA-Z0-9_]+)\s*}}/g,
        (_match, key: string) =>
            variables[key] ?? '',
    )
}

function firstName(value: string): string {
    return value.trim().split(/\s+/)[0] ?? value.trim()
}

function normalisePhone(
    value: string | null,
    defaultCountryCode: string,
): string | null {
    if (!value) return null

    const stripped = value
        .trim()
        .replace(/^whatsapp:/i, '')
        .replace(/[()\s-]/g, '')

    let e164 = stripped

    if (e164.startsWith('00')) {
        e164 = `+${e164.slice(2)}`
    } else if (e164.startsWith('+')) {
        // already international
    } else if (e164.startsWith('0')) {
        e164 = `+${defaultCountryCode}${e164.slice(1)}`
    } else if (/^[0-9]+$/.test(e164)) {
        e164 = `+${defaultCountryCode}${e164}`
    }

    return hasInternationalTelephoneShape(e164)
        ? e164
        : null
}

function channelEnabled(
    settings: CommunicationSettingsRow,
    channel: ProviderChannel,
): boolean {
    if (channel === 'email') {
        return settings.email_enabled
    }
    if (channel === 'sms') {
        return settings.sms_enabled
    }
    return settings.whatsapp_enabled
}

function providerTemplateRef(
    template: TemplateRow | null,
    provider: ProviderName,
    channel: ProviderChannel,
): string | null {
    if (!template) return null

    return providerRefs(
        template.provider_template_refs,
    )[provider]?.[channel] ?? null
}

async function handleProviderStatus(
    context: AccessContext,
): Promise<Response> {
    const settings = await loadSettings(context)
    const connection = (context.organisationType === 'club' || Boolean(context.competitionId)) ? await loadWhatsAppConnection(context.admin, context.organisationId) : null
    const pilot = context.canSendGeneral && !context.competitionId && context.organisationType === 'club' &&
        channelEnabled(settings,'whatsapp') ? academyPilotScope(context.organisationId, context.user.id) : null
    if (pilot) await requireWhatsAppWorkspaceOwner(context)
    const sharedAvailable = context.canSendGeneral && context.organisationType === 'club' && !context.competitionId &&
        channelEnabled(settings,'whatsapp') && Boolean(await managedWhatsAppBinding(context.admin,context.organisationId,Boolean(pilot)))
    const statuses = getProviderStatuses().map((item) => item.channel === 'whatsapp' ? {
        ...item, provider: connection ? 'meta' as const : 'unconfigured' as const,
        dryRun: channelDryRunEnabled('whatsapp'),
        configured: connectionReady(connection), detail: whatsAppReadinessDetail(connection),
        connected: Boolean(connection),
        sharedAvailable,
        ...(pilot && sharedAvailable ? { academyPilot:pilot } : {}),
        activationRequired: Boolean(connection?.requires_customer_activation && !connection.customer_activated_at),
    } : item)
    const replyVerified = context.organisationType === 'club' && !context.competitionId
        ? Boolean(await clubReplyEmail(context)) : undefined
    return jsonResponse({
        providers: statuses.map((item) => ({
            ...(item.channel === 'email' ? { replyVerified } : {}),
            ...item,
            registrationInvitationsEnabled: Deno.env.get('THQ_REGISTRATION_COMMUNICATIONS_ENABLED') === 'true',
            registrationOutcomeDispatchEnabled: item.channel !== 'sms'
                && Deno.env.get('THQ_REGISTRATION_OUTCOMES_' + item.channel.toUpperCase() + '_ENABLED') === 'true'
                && !item.dryRun,
            organisationChannelEnabled: channelEnabled(settings, item.channel),
            configured:
                item.configured &&
                channelEnabled(settings, item.channel),
            detail: channelEnabled(settings, item.channel)
                ? item.detail
                : `${item.detail} This channel is disabled for the organisation.`,
        })),
    })
}

async function requireWhatsAppWorkspaceOwner(context: AccessContext) {
    const [profile, membership] = await Promise.all([
        context.admin.from('profiles').select('id').eq('id', context.user.id).eq('active', true).maybeSingle(),
        context.admin.from('organisation_memberships').select('role').eq('organisation_id', context.organisationId)
            .eq('user_id', context.user.id).eq('active', true).maybeSingle(),
    ])
    if (profile.error || membership.error) throw new CommunicationsError(503, 'Unable to verify customer account authority.')
    if (!profile.data || membership.data?.role !== 'super_admin') {
        throw new CommunicationsError(403, 'A workspace administrator must authorise the customer’s WhatsApp connection.')
    }
}

async function requireClubWhatsAppInboxAccess(context: AccessContext) {
    if (context.organisationType !== 'club' || context.competitionId || !context.canSendGeneral) {
        throw new CommunicationsError(403, 'Club inbox access denied.')
    }
    const [membership, profile] = await Promise.all([
        context.admin.from('organisation_memberships').select('role').eq('organisation_id', context.organisationId)
            .eq('user_id', context.user.id).eq('active', true).maybeSingle(),
        context.admin.from('profiles').select('id').eq('id', context.user.id).eq('active', true).maybeSingle(),
    ])
    if (membership.error || profile.error) throw new CommunicationsError(503, 'Unable to verify inbox access.')
    if (!profile.data || !['super_admin', 'competition_manager'].includes(membership.data?.role ?? '')) {
        throw new CommunicationsError(403, 'Club inbox access denied.')
    }
}

async function handleClubWhatsAppInbox(context: AccessContext, connection: WhatsAppConnection | null) {
    await requireClubWhatsAppInboxAccess(context)
    const bindings = await context.admin.from('managed_whatsapp_inbound_bindings').select('phone_number_id')
        .eq('organisation_id', context.organisationId)
    if (bindings.error && !['42P01', 'PGRST205'].includes(bindings.error.code)) {
        throw new CommunicationsError(503, 'Unable to verify WhatsApp inbox sender assignments.')
    }
    const senderIds = new Set((bindings.data ?? []).map(binding => binding.phone_number_id))
    if (connection?.organisation_id === context.organisationId) senderIds.add(connection.phone_number_id)
    if (!senderIds.size) {
        return jsonResponse({ connected: false, inbound: [], outbound: [] })
    }
    const [inbound, outbound] = await Promise.all([
        context.admin.from('organisation_whatsapp_replies').select('provider_message_id,sender_phone,body,created_at,media_type,provider_received_at')
            .eq('organisation_id', context.organisationId).in('phone_number_id', [...senderIds])
            .order('created_at', { ascending: false }).limit(100),
        context.admin.from('communication_deliveries')
            .select('id,status,queued_at,communication_recipients!inner(organisation_id,recipient_name,phone_e164,whatsapp_e164),communication_messages!inner(organisation_id,body_template)')
            .eq('organisation_id', context.organisationId).eq('channel', 'whatsapp').eq('provider', 'meta')
            .in('whatsapp_phone_number_id', [...senderIds])
            .eq('communication_recipients.organisation_id', context.organisationId)
            .eq('communication_messages.organisation_id', context.organisationId)
            .order('queued_at', { ascending: false }).limit(100),
    ])
    if (inbound.error || outbound.error) throw new CommunicationsError(503, 'Unable to load club WhatsApp conversations.')
    return jsonResponse({ connected: true, sharedInboundOnly: Boolean(bindings.data?.length),
        inbound: inbound.data ?? [], outbound: outbound.data ?? [] })
}

async function downloadClubWhatsAppMedia(context: AccessContext, connection: WhatsAppConnection | null, body: JsonRecord) {
    await requireClubWhatsAppInboxAccess(context)
    if (!connectionReady(connection) || connection!.organisation_id !== context.organisationId) {
        throw new CommunicationsError(404, 'This attachment is unavailable.')
    }
    const sender = connection!
    if (sender.waba_id === Deno.env.get('PLATFORM_CUSTOMER_META_WABA_ID')?.trim() || sender.waba_id === '1069738962552805' ||
        sender.phone_number_id === Deno.env.get('PLATFORM_CUSTOMER_META_PHONE_NUMBER_ID')?.trim() || sender.phone_number_id === '1338033572733418') {
        throw new CommunicationsError(404, 'This attachment is unavailable.')
    }
    const messageId = requiredString(body, 'messageId')
    if (messageId.length > 256) throw new CommunicationsError(400, 'Invalid message reference.')
    const row = await context.admin.from('organisation_whatsapp_replies').select('provider_media_id')
        .eq('organisation_id', context.organisationId).eq('phone_number_id', sender.phone_number_id)
        .eq('provider_message_id', messageId).maybeSingle()
    if (row.error) throw new CommunicationsError(503, 'Unable to check attachment access.')
    const mediaId = row.data?.provider_media_id
    if (typeof mediaId !== 'string' || !/^[0-9]{1,32}$/.test(mediaId)) {
        throw new CommunicationsError(404, 'This attachment is unavailable.')
    }
    const limit = 12 * 1024 * 1024
    try {
        const token = await decryptToken(sender)
        const metadata = await metaRequest(`${mediaId}?phone_number_id=${encodeURIComponent(sender.phone_number_id)}`, token)
        const size = Number(metadata.file_size)
        if (!Number.isSafeInteger(size) || size <= 0 || size > limit) {
            throw new CommunicationsError(413, 'This attachment exceeds the download limit or has an unknown size.')
        }
        const url = new URL(metadata.url)
        if (url.origin !== 'https://lookaside.fbsbx.com' || url.username || url.password || !url.pathname.startsWith('/whatsapp_business/')) {
            throw new CommunicationsError(502, 'The attachment provider returned an unexpected download address.')
        }
        const file = await fetch(url, { headers: { Authorization: `Bearer ${token}` },
            signal: AbortSignal.timeout(20000), redirect: 'error', cache: 'no-store' })
        if (!file.ok || !file.body) throw new CommunicationsError(502, 'The attachment is unavailable from WhatsApp.')
        const bytes = new Uint8Array(size)
        const reader = file.body.getReader()
        let offset = 0
        try {
            while (true) {
                const { done, value } = await reader.read()
                if (done) break
                if (offset + value.byteLength > size) throw new CommunicationsError(502, 'The attachment size did not match.')
                bytes.set(value, offset)
                offset += value.byteLength
            }
        } finally {
            await reader.cancel().catch(() => {})
            reader.releaseLock()
        }
        if (offset !== size) throw new CommunicationsError(502, 'The attachment download was incomplete.')
        const extensions = new Map([
            ['image/jpeg', 'jpg'], ['image/png', 'png'], ['application/pdf', 'pdf'],
            ['video/mp4', 'mp4'], ['video/3gpp', '3gp'], ['audio/ogg', 'ogg'], ['audio/mpeg', 'mp3'],
            ['audio/mp4', 'm4a'], ['audio/aac', 'aac'], ['audio/amr', 'amr'],
        ])
        const mime = typeof metadata.mime_type === 'string' ? metadata.mime_type.split(';')[0].trim().toLowerCase() : ''
        const extension = extensions.get(mime) ?? 'bin'
        return new Response(bytes, { headers: { ...corsHeaders, 'Content-Type': 'application/octet-stream',
            'Access-Control-Expose-Headers': 'Content-Disposition',
            'Content-Disposition': `attachment; filename="whatsapp-attachment.${extension}"`, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store' } })
    } catch (error) {
        if (error instanceof CommunicationsError) throw error
        throw new CommunicationsError(502, 'Unable to download this attachment from WhatsApp.')
    }
}

type ClubReply = { phone: string; messageId: string; contactId: string; text: string; attachment: ReturnType<typeof parseReplyAttachment> }

async function verifyClubReply(context: AccessContext, sender: WhatsAppConnection, reply: ClubReply) {
    const result = await context.admin.rpc('club_whatsapp_reply_eligible', {
        p_org: context.organisationId, p_phone_id: sender.phone_number_id, p_recipient: reply.phone,
        p_message_id: reply.messageId, p_contact_id: reply.contactId,
    })
    if (result.error) throw new CommunicationsError(503, 'Unable to verify the WhatsApp reply window.')
    if (result.data !== true) throw new CommunicationsError(409, 'Free-form reply unavailable. Check the contact permissions and the 24-hour window.')
}

async function handleClubWhatsAppReply(context: AccessContext, sender: WhatsAppConnection | null, body: JsonRecord) {
    await requireClubWhatsAppInboxAccess(context)
    if (!sender || !connectionReady(sender) || sender.organisation_id !== context.organisationId ||
        sender.waba_id === Deno.env.get('PLATFORM_CUSTOMER_META_WABA_ID')?.trim() || sender.waba_id === '1069738962552805' ||
        sender.phone_number_id === Deno.env.get('PLATFORM_CUSTOMER_META_PHONE_NUMBER_ID')?.trim() || sender.phone_number_id === '1338033572733418') {
        throw new CommunicationsError(409, 'Connect an eligible club WhatsApp account before replying.')
    }
    if (context.organisationId === Deno.env.get('THQ_WHATSAPP_TEST_ORGANISATION_ID')?.trim() ||
        (sender.requires_customer_activation && !sender.customer_activated_at) || channelDryRunEnabled('whatsapp')) {
        throw new CommunicationsError(409, 'This connection is restricted or awaiting activation.')
    }
    const text = stringValue(body, 'text')?.trim() ?? ''
    const attachment = parseReplyAttachment(body.attachment)
    if (body.attachment !== undefined && !attachment) throw new CommunicationsError(400, 'Attach a JPEG, PNG or PDF of at most 1 MB.')
    const messageId = requiredString(body, 'messageId')
    if ((!text && !attachment) || text.length > (attachment ? 1024 : 4096) || messageId.length > 256) throw new CommunicationsError(400, 'Enter a reply or add an attachment. Attachment captions can contain up to 1,024 characters.')
    const row = await context.admin.from('organisation_whatsapp_replies').select('sender_phone')
        .eq('organisation_id', context.organisationId).eq('phone_number_id', sender.phone_number_id)
        .eq('provider_message_id', messageId).maybeSingle()
    if (row.error) throw new CommunicationsError(503, 'Unable to verify the conversation.')
    const phone = row.data?.sender_phone
    if (typeof phone !== 'string' || !hasInternationalTelephoneShape(phone)) throw new CommunicationsError(404, 'Conversation unavailable.')
    const contacts = await context.admin.from('communication_contacts').select('id,display_name')
        .eq('organisation_id', context.organisationId).eq('active', true).eq('operational_whatsapp_enabled', true)
        .in('subject_type', ['team_secretary','club_contact','official','administrator'])
        .or(`whatsapp_e164.eq.${phone},phone_e164.eq.${phone}`).limit(2)
    if (contacts.error) throw new CommunicationsError(503, 'Unable to verify the club contact.')
    const contact = contacts.data?.length === 1 ? contacts.data[0] : null
    if (!contact) throw new CommunicationsError(409, 'Free-form replies require one eligible adult contact with recorded WhatsApp permission.')
    const reply = { phone, messageId, contactId: contact.id, text, attachment }
    await verifyClubReply(context, sender, reply)
    const proof = await checkClubWhatsAppReadiness(sender)
    if (proof.assignment !== 'found' || !proof.tasks.includes('MESSAGING') ||
        proof.accountHealth !== 'AVAILABLE' || proof.senderHealth !== 'AVAILABLE') {
        throw new CommunicationsError(409, 'Resolve Meta messaging restrictions before replying.')
    }
    return handleSend(context, { body: attachment ? [attachment.kind === 'image' ? '[Image]' : '[PDF]', text].join(' ').trim() : text,
        channels: ['whatsapp'], routingMode: 'explicit',
        sourceType: 'club_whatsapp_reply', whatsappConsentConfirmed: true,
        recipients: [{ recipientName: contact.display_name, contactId: contact.id, phone, whatsappPhone: phone }] }, false, reply)
}

async function handleWhatsAppAction(context: AccessContext, action: CommunicationAction, body: JsonRecord): Promise<Response> {
    // The sender belongs to the organisation; onboarding does not require a competition.
    const connection = await loadWhatsAppConnection(context.admin, context.organisationId)
    if (action === 'whatsapp_club_inbox') return handleClubWhatsAppInbox(context, connection)
    if (action === 'whatsapp_club_media') return downloadClubWhatsAppMedia(context, connection, body)
    if (action === 'whatsapp_club_reply') return handleClubWhatsAppReply(context, connection, body)
    if (workspaceTemplateActions.includes(action as WorkspaceTemplateAction)) {
        try {
            return jsonResponse(await manageWorkspaceTemplates(context.admin, context.organisationId, context.user.id,
                connection, action as WorkspaceTemplateAction, body))
        } catch (error) {
            if (error instanceof WorkspaceTemplateError) return jsonResponse({ error: error.message }, error.status)
            return jsonResponse({ error: 'WhatsApp template management is temporarily unavailable. Synchronise before retrying a submission.' }, 503)
        }
    }
    if (action === 'whatsapp_controlled_test_status' || action === 'whatsapp_controlled_test_send' || action === 'whatsapp_controlled_test_activate') {
        try { return await handleControlledWhatsAppTest(context, connection, action, body) }
        catch (error) {
            if (error instanceof WorkspaceTemplateError || error instanceof CommunicationsError) {
                return jsonResponse({ error: error.message }, error.status)
            }
            return jsonResponse({ error: 'Controlled test status is unavailable. Check history before retrying.' }, 503)
        }
    }
    if (action === 'whatsapp_status') return jsonResponse({
        setupAvailable: metaConfigured(), connected: Boolean(connection), ready: connectionReady(connection),
        canManage: context.canSendGeneral, canRefreshToken: context.isPlatformAdmin,
        sender: connection ? { displayPhoneNumber: connection.display_phone_number, verifiedName: connection.verified_name,
            onboardingMode: connection.onboarding_mode, tokenExpiresAt: connection.token_expires_at } : null,
    })
    if (action === 'whatsapp_templates') {
        if (body.whatsappSenderModel === 'managed_shared') {
            if (!context.canSendGeneral || context.organisationType !== 'club' || context.competitionId) {
                throw new CommunicationsError(403, 'Shared sender templates require authorised club staff.')
            }
            if (academyPilotScope(context.organisationId, context.user.id)) {
                await requireWhatsAppWorkspaceOwner(context)
                const route = await resolveManagedWhatsAppSend(context.admin,context.organisationId,'fixture_update','en',true)
                return jsonResponse({ templates: route ? [route.template] : [] })
            }
            return jsonResponse({ templates: await listManagedWhatsAppTemplates(context.admin,context.organisationId) })
        }
        if (!connectionReady(connection)) throw new CommunicationsError(400, 'Connect or reconnect the organisation WhatsApp account before selecting templates.')
        return jsonResponse({ templates: await listSendableWorkspaceTemplates(context.admin, connection!) })
    }
    if (!context.canSendGeneral) throw new CommunicationsError(403, 'Organisation administrator access is required to manage the WhatsApp connection.')
    if (action === 'whatsapp_customer_readiness' || action === 'whatsapp_confirm_customer_billing') {
        if (!connection) throw new CommunicationsError(409, 'Connect a customer-owned WhatsApp account first.')
        await requireWhatsAppWorkspaceOwner(context)
        const readiness = await checkClubWhatsAppReadiness(connection, true)
        if (context.organisationType !== 'club' || context.competitionId || !connection.updated_at) {
            if (action === 'whatsapp_confirm_customer_billing') throw new CommunicationsError(403, 'Only a club owner can confirm club billing.')
            return jsonResponse(readiness)
        }
        const billing = assessCustomerBilling(readiness)
        const audit = () => context.admin.from('platform_operations_events')
        const eventType = 'club_whatsapp_billing_customer_confirmed'
        const binding = { waba_id: connection.waba_id, phone_number_id: connection.phone_number_id,
            connection_updated_at: connection.updated_at }
        const { data: existing, error: lookupError } = await audit().select('occurred_at')
            .eq('organisation_id', context.organisationId).eq('event_type', eventType)
            .contains('details', binding).order('occurred_at', { ascending: false }).limit(1).maybeSingle()
        if (lookupError) throw new CommunicationsError(503, 'Unable to verify the billing confirmation record.')
        let confirmedAt = existing?.occurred_at ?? null
        if (action === 'whatsapp_confirm_customer_billing') {
            if (body.confirmed !== true) throw new CommunicationsError(400, 'Confirm that your club added its payment method in Meta.')
            if (!billing.canConfirm) throw new CommunicationsError(409, billing.paymentRestriction
                ? 'Meta still reports a payment restriction. Resolve it in Meta before confirming billing.'
                : 'Meta has not verified enough account evidence to record a billing confirmation. Recheck the account.')
            if (!confirmedAt) {
                const { data: record, error: auditError } = await audit().insert({
                    source: 'edge_function', category: 'billing', event_type: eventType,
                    organisation_id: context.organisationId, user_id: context.user.id,
                    message: 'Club administrator confirmed payment setup directly in Meta.',
                    details: { ...binding, verification: 'customer_confirmed', funding_lookup: 'unverified' },
                }).select('occurred_at').single()
                if (auditError || !record) throw new CommunicationsError(503, 'Unable to record the billing confirmation.')
                confirmedAt = record.occurred_at
            }
        }
        const permissionEvent = 'club_whatsapp_permissions_verified'
        const { data: prior, error: priorError } = await audit().select('occurred_at')
            .eq('organisation_id', context.organisationId).eq('event_type', permissionEvent)
            .contains('details', binding).order('occurred_at', { ascending: false }).limit(1).maybeSingle()
        if (priorError) throw new CommunicationsError(503, 'Unable to load the saved setup milestones.')
        let lastSuccessfulCheck = prior?.occurred_at ?? confirmedAt
        const permission = readiness.credential
        const verifiedNow = readiness.assignment === 'found' && readiness.tasks.includes('MESSAGING') &&
            permission.valid === true && permission.appMatches === true &&
            ['whatsapp_business_management', 'whatsapp_business_messaging'].every(scope => permission.grantedScopes.includes(scope)) &&
            permission.granularManagement !== 'not_matched' && permission.granularMessaging !== 'not_matched'
        if (verifiedNow && (!prior?.occurred_at || Date.now() - Date.parse(prior.occurred_at) > 15 * 60 * 1000)) {
            const { data: saved, error: saveError } = await audit().insert({
                source: 'edge_function', category: 'security', event_type: permissionEvent,
                organisation_id: context.organisationId, user_id: context.user.id,
                message: 'Customer WhatsApp token and effective messaging permissions verified.',
                details: binding,
            }).select('occurred_at').single()
            if (!saveError && saved) lastSuccessfulCheck = saved.occurred_at
        }
        return jsonResponse({ ...readiness, onboarding: { lastSuccessfulCheck, activatedAt: connection.customer_activated_at ?? null }, billingConfirmation: {
            confirmedAt, paymentRestriction: billing.paymentRestriction, canConfirm: billing.canConfirm && !confirmedAt,
        } })
    }
    if (action === 'whatsapp_refresh_token') {
        // Only verified platform admins may inject a developer/system-user token.
        // Club admins must use Meta Embedded Signup; never expose secrets in responses.
        if (!context.isPlatformAdmin) throw new CommunicationsError(403, 'Platform administrator access is required.')
        if (!metaMessagingConfigured()) throw new CommunicationsError(400, 'Meta sender settings are incomplete on the server.')
        if (!connection || connection.onboarding_mode !== 'platform') throw new CommunicationsError(400, 'A platform sender must already be connected.')
        const token = requiredString(body, 'accessToken')
        if (token.length > 8192) throw new CommunicationsError(400, 'Invalid access token.')
        await provisionWhatsAppConnection(context.admin, context.organisationId, context.user.id, {
            token, wabaId: connection.waba_id, phoneNumberId: connection.phone_number_id, onboardingMode: 'platform',
        })
        return jsonResponse({ updated: true })
    }
    if (action === 'whatsapp_disconnect') {
        if (!context.isPlatformAdmin || connection?.onboarding_mode === 'business_app') await requireWhatsAppWorkspaceOwner(context)
        // Leave WABA subscriptions intact: other club numbers may share the same account.
        const { error } = await context.admin.from('organisation_whatsapp_connections').delete().eq('organisation_id', context.organisationId)
        if (error) throw new CommunicationsError(500, 'Unable to disconnect WhatsApp.')
        await context.admin.from('whatsapp_onboarding_sessions').delete().eq('organisation_id', context.organisationId)
        return jsonResponse({ disconnected: true })
    }
    if (!metaConfigured()) throw new CommunicationsError(400, 'The platform WhatsApp connection setup is not yet configured.')
    if (action === 'whatsapp_begin') {
        await requireWhatsAppWorkspaceOwner(context)
        const mode = requiredString(body, 'onboardingMode')
        if (mode !== 'business_app' && mode !== 'platform') throw new CommunicationsError(400, 'Select a valid WhatsApp account type.')
        const configId = mode === 'business_app' ? Deno.env.get('THQ_META_COEXISTENCE_CONFIG_ID')?.trim() : metaEnvironment('THQ_META_SIGNUP_CONFIG_ID')
        if (!configId) throw new CommunicationsError(409, 'WhatsApp Business App Coexistence is not configured.')
        const { error: cleanupError } = await context.admin.from('whatsapp_onboarding_sessions').delete()
            .eq('organisation_id', context.organisationId).eq('user_id', context.user.id).lt('expires_at', new Date().toISOString())
        if (cleanupError) throw new CommunicationsError(500, 'Unable to start the WhatsApp connection.')
        const { data, error } = await context.admin.from('whatsapp_onboarding_sessions').insert({
            organisation_id: context.organisationId, user_id: context.user.id, onboarding_mode: mode,
            ...(mode === 'business_app' ? { expires_at: new Date(Date.now() + 30 * 60 * 1000).toISOString() } : {}),
        }).select('id,expires_at').single()
        if (error || !data) throw new CommunicationsError(500, 'Unable to start the WhatsApp connection.')
        return jsonResponse({ sessionId: data.id, expiresAt: data.expires_at, appId: metaEnvironment('THQ_META_APP_ID'),
            configId,
            graphVersion: metaVersion() })
    }
    await requireWhatsAppWorkspaceOwner(context)
    if (body.ownershipConfirmed !== true) throw new CommunicationsError(400, 'Confirm authority to connect this business number.')
    await connectWhatsApp(context.admin, context.organisationId, context.user.id, {
        code: requiredString(body, 'code'), wabaId: requiredString(body, 'wabaId'),
        phoneNumberId: stringValue(body, 'phoneNumberId') || undefined, sessionId: requiredString(body, 'sessionId'),
    })
    return jsonResponse({ connected: true })
}

async function handleTemplates(
    context: AccessContext,
): Promise<Response> {
    const templates = await effectiveTemplates(context)
    return jsonResponse({
        templates: templates.map(mapTemplate),
    })
}


type DirectoryContactRow = {
    id: string
    display_name: string
    relationship_label: string | null
    email: string | null
    phone_e164: string | null
    whatsapp_e164: string | null
    team_id: string | null
}

type DirectorySquadRow = {
    player_id: string
    team_id: string | null
}

type DirectoryPlayerRow = {
    id: string
    first_name: string
    last_name: string
    email: string | null
    phone: string | null
}

type DirectoryTeamRow = {
    id: string
    name: string
}

async function handleRecipientDirectory(
    context: AccessContext,
): Promise<Response> {
    if (!context.canSendGeneral) {
        throw new CommunicationsError(
            403,
            'Organisation administrator access is required to browse communication recipients.',
        )
    }

    const {
        data: contactData,
        error: contactError,
    } = await context.admin
        .from('communication_contacts')
        .select(`
            id,
            display_name,
            relationship_label,
            email,
            phone_e164,
            whatsapp_e164,
            team_id
        `)
        .eq('organisation_id', context.organisationId)
        .eq('active', true)
        .order('display_name')

    if (contactError) {
        throw new CommunicationsError(
            500,
            contactError.message,
        )
    }

    const contacts = (contactData ?? []) as DirectoryContactRow[]
    const contactRecipients = contacts.map((contact) => ({
        key: `contact:${contact.id}`,
        kind: 'contact',
        recipientName: contact.display_name,
        email: contact.email,
        phone: contact.phone_e164,
        whatsappPhone:
            contact.whatsapp_e164 ?? contact.phone_e164,
        playerId: null,
        teamId: contact.team_id,
        contactId: contact.id,
        teamNames: [] as string[],
        relationshipLabel: contact.relationship_label,
    }))

    if (context.organisationType !== 'club') {
        return jsonResponse({
            recipients: contactRecipients,
        })
    }

    const {
        data: seasonData,
        error: seasonError,
    } = await context.admin
        .from('club_seasons')
        .select('id')
        .eq('organisation_id', context.organisationId)
        .eq('status', 'active')

    if (seasonError) {
        throw new CommunicationsError(
            500,
            seasonError.message,
        )
    }

    const seasonIds = (seasonData ?? [])
        .map((row: JsonRecord) => scalarVariable((row as JsonRecord).id))
        .filter((id: string | any[]) => id.length > 0)

    if (seasonIds.length === 0) {
        return jsonResponse({
            recipients: contactRecipients,
        })
    }

    const {
        data: squadData,
        error: squadError,
    } = await context.admin
        .from('club_squad_members')
        .select('player_id,team_id')
        .eq('organisation_id', context.organisationId)
        .in('season_id', seasonIds)
        .eq('active', true)
        .in('registration_status', ['registered', 'pending'])

    if (squadError) {
        throw new CommunicationsError(
            500,
            squadError.message,
        )
    }

    const squadRows = (squadData ?? []) as DirectorySquadRow[]
    const playerIds = Array.from(new Set(
        squadRows
            .map((row) => row.player_id)
            .filter(Boolean),
    ))
    const teamIds = Array.from(new Set(
        squadRows
            .map((row) => row.team_id)
            .filter((id): id is string => Boolean(id)),
    ))

    if (playerIds.length === 0) {
        return jsonResponse({
            recipients: contactRecipients,
        })
    }

    const {
        data: playerData,
        error: playerError,
    } = await context.admin
        .from('club_players')
        .select('id,first_name,last_name,email,phone')
        .eq('organisation_id', context.organisationId)
        .eq('active', true)
        .in('id', playerIds)

    if (playerError) {
        throw new CommunicationsError(
            500,
            playerError.message,
        )
    }

    let teams: DirectoryTeamRow[] = []
    if (teamIds.length > 0) {
        const {
            data: teamData,
            error: teamError,
        } = await context.admin
            .from('teams')
            .select('id,name')
            .eq('organisation_id', context.organisationId)
            .in('id', teamIds)

        if (teamError) {
            throw new CommunicationsError(
                500,
                teamError.message,
            )
        }

        teams = (teamData ?? []) as DirectoryTeamRow[]
    }

    const teamNameById = new Map(
        teams.map((team) => [team.id, team.name]),
    )
    const squadByPlayer = new Map<
        string,
        { teamIds: Set<string>; teamNames: Set<string> }
    >()

    for (const row of squadRows) {
        const current = squadByPlayer.get(row.player_id) ?? {
            teamIds: new Set<string>(),
            teamNames: new Set<string>(),
        }
        if (row.team_id) {
            current.teamIds.add(row.team_id)
            const teamName = teamNameById.get(row.team_id)
            if (teamName) current.teamNames.add(teamName)
        }
        squadByPlayer.set(row.player_id, current)
    }

    const players = (playerData ?? []) as DirectoryPlayerRow[]
    const playerRecipients = players
        .map((player) => {
            const squad = squadByPlayer.get(player.id)
            const teamIdsForPlayer = squad
                ? [...squad.teamIds]
                : []

            return {
                key: `player:${player.id}`,
                kind: 'player',
                recipientName:
                    `${player.first_name} ${player.last_name}`.trim(),
                email: player.email,
                phone: player.phone,
                whatsappPhone: player.phone,
                playerId: player.id,
                teamId:
                    teamIdsForPlayer.length === 1
                        ? teamIdsForPlayer[0]
                        : null,
                contactId: null,
                teamNames: squad
                    ? [...squad.teamNames].sort((left, right) =>
                        left.localeCompare(right),
                    )
                    : [],
                relationshipLabel: 'Registered player',
            }
        })
        .sort((left, right) =>
            left.recipientName.localeCompare(right.recipientName),
        )

    return jsonResponse({
        recipients: [
            ...playerRecipients,
            ...contactRecipients,
        ],
    })
}

function resendStatusFromLastEvent(
    value: string,
): string | null {
    const event = value.trim().toLowerCase()

    if (event === 'sent') return 'sent'
    if (event === 'delivered') return 'delivered'
    if (event === 'delivery_delayed') return 'delivery_delayed'
    if (event === 'opened' || event === 'clicked') return 'read'
    if (event === 'bounced') return 'bounced'
    if (event === 'complained') return 'complained'
    if (
        event === 'failed' ||
        event === 'suppressed' ||
        event === 'canceled'
    ) {
        return 'failed'
    }
    if (
        event === 'queued' ||
        event === 'scheduled'
    ) {
        return 'accepted'
    }

    return null
}

function resendSyncDetail(
    status: string,
): string | null {
    if (status === 'delivery_delayed') {
        return 'The receiving mail server has temporarily delayed delivery.'
    }
    if (status === 'bounced') {
        return 'The receiving mail server rejected this email.'
    }
    if (status === 'complained') {
        return 'The recipient marked this email as spam.'
    }
    if (status === 'failed') {
        return 'Resend reports that this email could not be sent.'
    }

    return null
}

async function syncPendingResendDeliveries(
    context: AccessContext,
): Promise<void> {
    const apiKey = Deno.env.get('RESEND_API_KEY')?.trim()
    if (!apiKey) return

    const { data, error } = await context.admin
        .from('communication_deliveries')
        .select('id, status, provider_message_id')
        .eq('organisation_id', context.organisationId)
        .eq('provider', 'resend')
        .in('status', [
            'queued',
            'accepted',
            'sent',
            'delivery_delayed',
        ])
        .not('provider_message_id', 'is', null)
        .not('provider_message_id', 'like', 'dry-run-%')
        .order('queued_at', { ascending: false })
        .limit(12)

    if (error) {
        console.error(
            'Unable to load pending Resend deliveries for reconciliation:',
            error,
        )
        return
    }

    await Promise.all((data ?? []).map(async (row: unknown) => {
        const delivery = row as unknown as JsonRecord
        const deliveryId = scalarVariable(delivery.id)
        const providerMessageId =
            scalarVariable(delivery.provider_message_id)
        const currentStatus = scalarVariable(delivery.status)

        if (!deliveryId || !providerMessageId) return

        try {
            const response = await fetch(
                `https://api.resend.com/emails/${encodeURIComponent(providerMessageId)}`,
                {
                    method: 'GET',
                    headers: {
                        Authorization: `Bearer ${apiKey}`,
                        Accept: 'application/json',
                    },
                },
            )

            if (!response.ok) return

            const payload = await response.json() as unknown
            if (!isRecord(payload)) return

            const lastEvent = scalarVariable(payload.last_event)
            const nextStatus = resendStatusFromLastEvent(lastEvent)

            if (!nextStatus || nextStatus === currentStatus) return

            const now = new Date().toISOString()
            const detail = resendSyncDetail(nextStatus)
            const failure =
                nextStatus === 'failed' ||
                nextStatus === 'bounced' ||
                nextStatus === 'complained'

            const { error: updateError } = await context.admin
                .from('communication_deliveries')
                .update({
                    status: nextStatus,
                    status_detail: detail,
                    error_message: failure ? detail : null,
                    last_provider_event: `resend.sync.${lastEvent}`,
                    last_provider_event_at: now,
                    updated_at: now,
                })
                .eq('id', deliveryId)
                .eq('organisation_id', context.organisationId)

            if (updateError) {
                console.error(
                    'Unable to reconcile Resend delivery status:',
                    updateError,
                )
            }
        } catch (caughtError) {
            console.error(
                'Resend delivery reconciliation failed:',
                caughtError,
            )
        }
    }))
}

async function handleSentEmailDetail(context: AccessContext, body: JsonRecord): Promise<Response> {
    if (context.organisationType !== 'club' || context.competitionId)
        throw new CommunicationsError(403, 'Club administrator access is required.')
    const id = stringValue(body, 'deliveryId')
    if (!id || !/^[0-9a-f-]{36}$/i.test(id)) throw new CommunicationsError(400, 'Choose an email delivery.')
    const scoped = await context.admin.from('communication_deliveries')
        .select('id,provider,provider_message_id,communication_messages!inner(organisation_id,competition_id,source_type,subject_template,body_template),communication_recipients!inner(organisation_id,email,recipient_name,variables)')
        .eq('id', id).eq('organisation_id', context.organisationId).eq('channel', 'email')
        .eq('communication_messages.organisation_id', context.organisationId)
        .is('communication_messages.competition_id', null)
        .eq('communication_recipients.organisation_id', context.organisationId).maybeSingle()
    if (scoped.error) throw new CommunicationsError(503, 'Unable to read the email.')
    if (!scoped.data) throw new CommunicationsError(404, 'Email not found.')
    const row = scoped.data as unknown as { provider:string; provider_message_id:string | null;
        communication_messages:{ source_type:string; subject_template:string | null; body_template:string | null };
        communication_recipients:{ email:string | null; recipient_name:string; variables:unknown } }
    const message = row.communication_messages
    const recipient = row.communication_recipients.email
    const auditedRecipient = row.communication_recipients
    const variables = {
        organisation_name: context.organisationName,
        recipient_name: auditedRecipient.recipient_name,
        recipient_first_name: firstName(auditedRecipient.recipient_name),
        ...variablesValue(auditedRecipient.variables),
    }
    const manual = message.source_type === 'manual_message'
    const subject = manual ? renderTemplate(message.subject_template, variables) : message.subject_template
    const savedText = manual ? renderTemplate(message.body_template, variables) : message.body_template
    const apiKey = Deno.env.get('RESEND_API_KEY')
    // Only the two outcome types that never contain secure action links are eligible
    // for original provider rendering. Other messages retain their audited local text.
    const mayRetrieveOriginal = message.source_type === 'registration_outcome' &&
        (subject?.startsWith('Registration outcome') || subject?.startsWith('Registration confirmed'))
    const original = mayRetrieveOriginal && row.provider === 'resend' && row.provider_message_id && apiKey && recipient && subject
        ? await retrieveArchivedSentEmail(apiKey, row.provider_message_id, recipient, subject) : null
    const response = jsonResponse({ recipient, subject: original?.subject ?? subject, sender: original?.sender ?? null,
        text: original?.text ?? savedText, html: original?.html ?? null, original: Boolean(original) })
    response.headers.set('Cache-Control', 'private, no-store')
    return response
}

async function handleHistory(
    context: AccessContext,
    body: JsonRecord,
): Promise<Response> {
    const limit = Math.min(
        Math.max(
            Math.round(numberValue(body, 'limit', 50)),
            1,
        ),
        200,
    )

    await syncPendingResendDeliveries(context)

    let historyQuery = context.admin
        .from('communication_deliveries')
        .select(`
            id,
            message_id,
            channel,
            provider,
            status,
            provider_message_id,
            error_message,
            status_detail,
            queued_at,
            sent_at,
            delayed_at,
            delivered_at,
            read_at,
            bounced_at,
            complained_at,
            failed_at,
            updated_at,
            communication_messages!inner (
                template_code,
                source_type,
                competition_id
            ),
            communication_recipients!inner (
                recipient_name
            )
        `)
        .eq('organisation_id', context.organisationId)

    if (context.competitionId) historyQuery = historyQuery.eq('communication_messages.competition_id', context.competitionId)
    const { data, error } = await historyQuery.order('queued_at', { ascending: false }).limit(limit)

    if (error) {
        throw new CommunicationsError(
            500,
            error.message,
        )
    }

    const history = (data ?? []).map((row: unknown) => {
        const record = row as unknown as JsonRecord
        const message = isRecord(record.communication_messages)
            ? record.communication_messages
            : Array.isArray(record.communication_messages) &&
            isRecord(record.communication_messages[0])
                ? record.communication_messages[0]
                : {}
        const recipient = isRecord(record.communication_recipients)
            ? record.communication_recipients
            : Array.isArray(record.communication_recipients) &&
            isRecord(record.communication_recipients[0])
                ? record.communication_recipients[0]
                : {}

        return {
            deliveryId: scalarVariable(record.id),
            messageId: scalarVariable(record.message_id),
            recipientName:
                scalarVariable(recipient.recipient_name),
            channel: scalarVariable(record.channel),
            provider: scalarVariable(record.provider),
            status: scalarVariable(record.status),
            templateCode:
                scalarVariable(message.template_code) || null,
            sourceType:
                scalarVariable(message.source_type) || null,
            providerMessageId:
                scalarVariable(record.provider_message_id) || null,
            errorMessage:
                scalarVariable(record.error_message) || null,
            statusDetail:
                scalarVariable(record.status_detail) || null,
            queuedAt: scalarVariable(record.queued_at),
            sentAt:
                scalarVariable(record.sent_at) || null,
            delayedAt:
                scalarVariable(record.delayed_at) || null,
            deliveredAt:
                scalarVariable(record.delivered_at) || null,
            readAt:
                scalarVariable(record.read_at) || null,
            bouncedAt:
                scalarVariable(record.bounced_at) || null,
            complainedAt:
                scalarVariable(record.complained_at) || null,
            failedAt:
                scalarVariable(record.failed_at) || null,
            updatedAt:
                scalarVariable(record.updated_at) ||
                scalarVariable(record.queued_at),
        }
    })

    return jsonResponse({ history })
}

async function insertDelivery(
    context: AccessContext,
    input: {
        messageId: string
        recipientId: string
        channel: ProviderChannel
        provider: ProviderName
        status: 'queued' | 'skipped'
        errorMessage?: string | null
    },
): Promise<string> {
    const now = new Date().toISOString()
    const {
        data,
        error,
    } = await context.admin
        .from('communication_deliveries')
        .insert({
            organisation_id: context.organisationId,
            message_id: input.messageId,
            recipient_id: input.recipientId,
            channel: input.channel,
            provider: input.provider,
            status: input.status,
            error_message: input.errorMessage ?? null,
            failed_at:
                input.status === 'skipped'
                    ? now
                    : null,
            updated_at: now,
        })
        .select('id')
        .single()

    if (error || !data) {
        throw new CommunicationsError(
            500,
            error?.message ??
            'Unable to create communication delivery audit record.',
        )
    }

    return data.id as string
}

async function updateDelivery(
    context: AccessContext,
    deliveryId: string,
    values: JsonRecord,
): Promise<void> {
    const { error } = await context.admin
        .from('communication_deliveries')
        .update({
            ...values,
            updated_at: new Date().toISOString(),
        })
        .eq('id', deliveryId)
        .eq('organisation_id', context.organisationId)

    if (error) {
        console.error(
            'Failed to update communications delivery audit record:',
            error,
        )
    }
}

async function handleControlledWhatsAppTest(context: AccessContext, connection: WhatsAppConnection | null,
    action: 'whatsapp_controlled_test_status' | 'whatsapp_controlled_test_send' | 'whatsapp_controlled_test_activate', body: JsonRecord) {
    const allowed = Deno.env.get('THQ_WHATSAPP_TEST_ORGANISATION_ID')?.trim()
    const recipient = Deno.env.get('THQ_WHATSAPP_TEST_RECIPIENT_E164')?.trim() ?? ''
    if (allowed !== context.organisationId || context.organisationType !== 'club' || context.competitionId ||
        !hasInternationalTelephoneShape(recipient)) {
        if (action === 'whatsapp_controlled_test_status') return jsonResponse({ configured: false })
        throw new CommunicationsError(403, 'This workspace has no authorised synthetic WhatsApp recipient.')
    }
    const customer = await verifyWorkspaceTemplateAccess(context.admin, context.organisationId, context.user.id, connection)
    const status = { configured: true, recipientEnding: recipient.slice(-4),
        activated: Boolean(customer.customer_activated_at) }
    const runs = () => context.admin.from('whatsapp_controlled_tests')
    if (action !== 'whatsapp_controlled_test_send') {
        const { data: latest, error } = await runs().select('message_id,outcome,created_at')
            .eq('organisation_id', context.organisationId).eq('phone_number_id', customer.phone_number_id).order('created_at', { ascending: false }).limit(1).maybeSingle()
        if (error) throw new CommunicationsError(503, 'Unable to read controlled test history.')
        if (!latest && action === 'whatsapp_controlled_test_status') return jsonResponse(status)
        if (!latest) throw new CommunicationsError(409, 'Complete the controlled test before activating delivery.')
        const [delivery, reply] = await Promise.all([
            latest.message_id ? context.admin.from('communication_deliveries').select('status')
                .eq('organisation_id', context.organisationId).eq('message_id', latest.message_id).limit(1).maybeSingle()
                : Promise.resolve({ data: null, error: null }),
            context.admin.rpc('has_whatsapp_controlled_reply', { p_org: context.organisationId,
                p_number: customer.phone_number_id, p_recipient: recipient, p_after: latest.created_at }),
        ])
        if (delivery.error || reply.error) throw new CommunicationsError(503, 'Unable to read delivery and reply evidence.')
        const delivered = ['delivered', 'read'].includes(delivery.data?.status ?? '')
        const canActivate = delivered && Boolean(reply.data) && !status.activated
        if (action === 'whatsapp_controlled_test_activate') {
            if (!canActivate || body.confirmed !== true) throw new CommunicationsError(409, 'Confirm activation after delivery and an inbound test message.')
            const { data, error: activationError } = await context.admin.from('organisation_whatsapp_connections').update({
                customer_activated_at: new Date().toISOString(), customer_activated_by: context.user.id,
            }).eq('organisation_id', context.organisationId).eq('waba_id', customer.waba_id).eq('phone_number_id', customer.phone_number_id)
                .is('customer_activated_at', null).select('organisation_id').maybeSingle()
            if (activationError || !data) throw new CommunicationsError(409, 'The connection changed. Refresh readiness before activating.')
            return jsonResponse({ ...status, activated: true, canActivate: false,
                outcome: latest.outcome, delivery: delivery.data?.status, reply: true })
        }
        return jsonResponse({ ...status, canActivate, outcome: latest.outcome, delivery: delivery.data?.status ?? null, reply: Boolean(reply.data) })
    }
    if (body.confirmed !== true) throw new CommunicationsError(400, 'Confirm the authorised synthetic recipient.')
    if (channelDryRunEnabled('whatsapp')) throw new CommunicationsError(409, 'WhatsApp live delivery is paused.')
    const template = await eligibleControlledTemplate(context.admin, customer, body.id)
    const proof = await checkClubWhatsAppReadiness(customer)
    if (proof.assignment !== 'found' || !proof.tasks.includes('MESSAGING') ||
        proof.accountHealth !== 'AVAILABLE' || proof.senderHealth !== 'AVAILABLE') {
        throw new CommunicationsError(409, 'Resolve Meta’s account and sender readiness checks first.')
    }
    const attempt = { template_id: template.id, revision: template.revision,
        organisation_id: context.organisationId, actor_id: context.user.id, phone_number_id: customer.phone_number_id }
    const claim = await runs().insert(attempt)
    if (claim.error?.code === '23505') throw new CommunicationsError(409, 'This revision already has a controlled test. Check delivery status.')
    if (claim.error) throw new CommunicationsError(503, 'Unable to reserve the controlled test.')
    const updateAttempt = (values: Record<string, unknown>) => runs().update(values)
        .eq('organisation_id', context.organisationId).eq('template_id', template.id).eq('revision', template.revision)
    try {
        const response = await handleSend(context, {
            channels: ['whatsapp'], routingMode: 'explicit', messageClass: 'service', sourceType: 'whatsapp_controlled_test',
            body: 'Controlled WhatsApp acceptance test', whatsappConsentConfirmed: true,
            recipients: [{ recipientName: 'Authorised synthetic recipient', phone: recipient, whatsappPhone: recipient }],
            whatsappTemplate: {
                name: template.draft.name, language: template.draft.locale,
                parameters: Object.fromEntries(template.draft.examples.map((example, index) => [`body:${index + 1}`, example.sample])),
            },
        }, true)
        const result = await response.json()
        const saved = await updateAttempt({ outcome: 'recorded', message_id: result.messageId })
        if (saved.error) throw new CommunicationsError(503, 'Delivery was requested. Check communications history before retrying.')
        return jsonResponse({ ...status, outcome: 'recorded', delivery: result.status, reply: false })
    } catch (error) {
        await updateAttempt({ outcome: 'unconfirmed' })
        throw error
    }
}

async function clubReplyEmail(context: AccessContext) {
    const result = await context.admin.from('club_email_reply_settings').select('verified_email')
        .eq('organisation_id', context.organisationId).maybeSingle()
    if (result.error) throw new CommunicationsError(503, 'Unable to check the club reply address.')
    return (result.data?.verified_email as string | null) ?? null
}

async function replyCodeHash(code: string) {
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(code))
    return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('')
}

async function handleClubEmailSettings(context: AccessContext, action: CommunicationAction, body: JsonRecord) {
    if (context.organisationType !== 'club' || context.competitionId) throw new CommunicationsError(403, 'Club email settings are unavailable here.')
    const [membership, profile] = await Promise.all([
        context.admin.from('organisation_memberships').select('role').eq('organisation_id', context.organisationId)
            .eq('user_id', context.user.id).eq('active', true).maybeSingle(),
        context.admin.from('profiles').select('id').eq('id', context.user.id).eq('active', true).maybeSingle(),
    ])
    if (membership.error || profile.error) throw new CommunicationsError(503, 'Unable to check club administrator access.')
    if (!profile.data || membership.data?.role !== 'super_admin') throw new CommunicationsError(403, 'Only a club administrator can change the reply address.')
    if (action === 'club_email_settings') {
        const result = await context.admin.from('club_email_reply_settings').select('verified_email,pending_email,requested_at')
            .eq('organisation_id', context.organisationId).maybeSingle()
        if (result.error) throw new CommunicationsError(503, 'Unable to load club email settings.')
        return jsonResponse({ verifiedEmail: result.data?.verified_email ?? null,
            pendingEmail: result.data?.requested_at && Date.now() - Date.parse(result.data.requested_at) < 1800000
                ? result.data.pending_email : null })
    }
    if (action === 'club_email_confirm_reply') {
        const code = requiredString(body, 'code').trim().toLowerCase()
        if (!/^[a-f0-9]{32}$/.test(code)) throw new CommunicationsError(400, 'Enter the full verification code from the mailbox.')
        const result = await context.admin.rpc('confirm_club_email_reply_verification', {
            p_org: context.organisationId, p_hash: await replyCodeHash(code), p_actor: context.user.id,
        })
        if (result.error) throw new CommunicationsError(503, 'Unable to verify the reply address.')
        if (!result.data) throw new CommunicationsError(400, 'That code was incorrect or expired.')
        return jsonResponse({ verifiedEmail: await clubReplyEmail(context) })
    }
    const address = requiredString(body, 'email').trim().toLowerCase()
    if (address.length > 254 || !/^[a-z0-9.!#$%&'*+/=?^_{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(address) ||
        address.endsWith('@tournamenthq.co.uk') || address.endsWith('.tournamenthq.co.uk')) {
        throw new CommunicationsError(400, 'Enter a working club mailbox separate from TournamentHQ platform email.')
    }
    if (channelDryRunEnabled('email')) throw new CommunicationsError(503, 'Verification email delivery is paused.')
    const code = crypto.randomUUID().replaceAll('-', '')
    const result = await context.admin.rpc('request_club_email_reply_verification', {
        p_org: context.organisationId, p_email: address, p_hash: await replyCodeHash(code),
    })
    if (result.error) throw new CommunicationsError(503, 'Unable to start mailbox verification.')
    if (!result.data) throw new CommunicationsError(429, 'Please wait five minutes between verification requests.')
    try {
        const sent = await sendWithProvider({ channel: 'email', recipientName: 'Club administrator', email: address,
            phone: null, subject: 'Verify your club reply address', senderName: context.organisationName,
            replyToEmail: null, providerTemplateRef: null, variables: {},
            body: `In Club Email Settings for ${context.organisationName}, enter this code: ${code}. It expires in 30 minutes.` })
        if (sent.provider !== 'resend') throw new Error('Verification mail unavailable')
    } catch {
        throw new CommunicationsError(502, 'Verification email could not be sent. Check the address and try again in five minutes.')
    }
    return jsonResponse({ pendingEmail: address })
}

async function handleSend(
    context: AccessContext,
    body: JsonRecord,
    controlledWhatsAppTest = false,
    clubReply?: ClubReply,
    automaticOutcome?: { deliveryId: string; claimedAt: string; controlledEmail?: true; html?: string; occurredAt: string; template?: ReturnType<typeof outcomeTemplate> },
    privateWorkflow?: { source:'club_finance_whatsapp_reminder'|'club_calendar_whatsapp_reminder'; operationId:string;
        template:typeof privatePaymentRequestNotification.draft; revalidate:() => Promise<boolean>; senderBinding?:string },
): Promise<Response> {
    const templateCode = stringValue(
        body,
        'templateCode',
    )
    const sourceType = stringValue(
        body,
        'sourceType',
    )
    const rawSourceId = stringValue(
        body,
        'sourceId',
    )
    const sourceId = isUuid(rawSourceId)
        ? rawSourceId
        : null
    if ((sourceType === 'club_finance_whatsapp_reminder' || sourceType === 'club_calendar_whatsapp_reminder') &&
        privateWorkflow?.source!==sourceType) {
        throw new CommunicationsError(403,'Open the originating workflow to prepare the WhatsApp message.')
    }
    const messageClass = messageClassValue(
        body.messageClass,
    )
    const hasExplicitChannels =
        Array.isArray(body.channels) && body.channels.length > 0
    const routingMode = routingModeValue(
        body.routingMode,
        hasExplicitChannels,
    )
    const explicitChannels = routingMode === 'explicit'
        ? channelsValue(body.channels)
        : []
    const recipients = context.competitionId
        ? resolveTournamentRecipients(body.recipients, await tournamentDirectory({ ...context, competitionId: context.competitionId }), explicitChannels.includes('whatsapp')).map(r => ({ ...r, variables: {} }))
        : recipientsValue(body.recipients)
    const customSubject = stringValue(body, 'subject')
    const customBody = stringValue(body, 'body')
    if (context.competitionId && !explicitChannels.includes('whatsapp') && !customBody) {
        throw new CommunicationsError(400, 'Enter an operational message before sending.')
    }

    if (messageClass !== 'service') {
        throw new CommunicationsError(
            400,
            'TournamentHQ Communications currently sends operational/service communications only. Marketing messaging requires the dedicated consent workflow.',
        )
    }

    const financeSource =
        sourceType?.startsWith('club_finance') ?? false

    if (
        financeSource
            ? !context.canSendFinance
            : !context.canSendGeneral
    ) {
        throw new CommunicationsError(
            403,
            financeSource
                ? 'Treasurer, finance administrator or organisation administrator access is required to send finance reminders.'
                : 'Competition Manager or Super Admin access is required to send organisation communications.',
        )
    }

    if (sourceType === 'registration_outcome' && !automaticOutcome) {
        throw new CommunicationsError(403,'Registration outcomes are dispatched only by the worker.')
    }
    const isCorrection = sourceType === 'registration_correction'
    const isRegistration = sourceType === 'registration_invitation' || isCorrection
    const expectedRegistrationTemplate = isCorrection ? registrationCorrectionTemplate : registrationInvitationTemplate
    let registration: { team: string; season: string; individual: boolean; url: string } | null = null
    if (isRegistration) {
        if (Deno.env.get('THQ_REGISTRATION_COMMUNICATIONS_ENABLED') !== 'true') {
            throw new CommunicationsError(503, 'Direct invitation sending is disabled for this release.')
        }
        const channel = explicitChannels[0]
        const registrationLinkId = isCorrection ? stringValue(body, 'registrationLinkId') : sourceId
        if (context.competitionId || context.organisationType !== 'club' || !sourceId || !isUuid(registrationLinkId) || explicitChannels.length !== 1 ||
            (channel !== 'email' && channel !== 'whatsapp') || body.registrationConsentConfirmed !== true ||
            recipients.length !== 1 || recipients[0].contactId || recipients[0].playerId || recipients[0].teamId ||
            Object.keys(recipients[0].variables).length > 0) {
            throw new CommunicationsError(400, 'Review one registration invitation and confirm recipient consent.')
        }
        const value = stringValue(body, 'registrationUrl')
        const parsed = value && URL.canParse(value) ? new URL(value) : null
        const origin = Deno.env.get('THQ_REGISTRATION_APP_ORIGIN')?.trim() || 'https://app.tournamenthq.co.uk'
        const secret = parsed && /^#token=([a-f0-9]{64})$/.exec(parsed.hash)?.[1]
        if (!parsed || parsed.origin !== origin || parsed.username || parsed.password || parsed.search || !secret) {
            throw new CommunicationsError(400, 'The original secure registration link is required.')
        }
        const recipient = channel === 'email' ? recipients[0].email : recipients[0].whatsappPhone
        const phone = channel === 'whatsapp' && recipient ? parsePhoneNumberFromString(recipient, { extract: false }) : null
        if (!recipient || (channel === 'whatsapp' && (!phone?.isValid() || phone.number !== recipient || phone.ext))) {
            throw new CommunicationsError(400, 'Enter a valid recipient for the selected channel.')
        }
        const caller = createClient(requiredEnvironment('SUPABASE_URL'), requiredEnvironment('SUPABASE_ANON_KEY'), {
            global: { headers: { Authorization: 'Bearer ' + context.accessToken } }, auth: { persistSession: false, autoRefreshToken: false },
        })
        const { data, error } = await caller.rpc('validate_registration_communication', {
            p_org: context.organisationId, p_link: registrationLinkId, p_secret: secret, p_channel: channel,
            p_recipient: channel === 'email' ? recipient.trim().toLowerCase() : recipient, p_application: isCorrection ? sourceId : null,
        })
        if (error || !data || parsed.pathname !== (data.individual ? '/register/player' : '/r/' + sourceId)) {
            throw new CommunicationsError(403, 'The link or recipient is unavailable for this invitation.')
        }
        if (channel === 'email' && (!customBody?.includes(parsed.href) || !customSubject || templateCode)) {
            throw new CommunicationsError(400, 'Keep the original registration link in your email and provide a subject.')
        }
        registration = { ...data, url: parsed.href }
        if (channelDryRunEnabled(channel) || !liveProviderAvailable(channel, channel === 'whatsapp' ? await loadWhatsAppConnection(context.admin,context.organisationId) : null)
            || (channel === 'email' && getSelectedProvider('email') !== 'resend')) {
            throw new CommunicationsError(503, 'The club invitation channel is unavailable.')
        }
    }
    const redact = (value: string | null) => value?.replace(/#token=[0-9a-f]{64}/gi, '[registration token withheld]')
        .replace(/\/finance\/request#[a-f0-9-]{36}/gi, '/finance/request [private request withheld]') ?? null

    const settings = await loadSettings(context)
    const replyAddress = context.organisationType === 'club' && !context.competitionId && (routingMode === 'auto' || explicitChannels.includes('email'))
        ? await clubReplyEmail(context) : settings.reply_to_email
    const templates = await effectiveTemplates(context)
    const template = templateCode
        ? templates.find((item) => item.code === templateCode) ?? null
        : null

    if (templateCode && !template) {
        throw new CommunicationsError(
            400,
            'The selected communication template is unavailable.',
        )
    }

    if (!template && !customBody) {
        throw new CommunicationsError(
            400,
            'Select a template or enter a message body.',
        )
    }

    const safeCorrection = isCorrection && registration ? registrationCorrectionMessage({ ...registration, club: context.organisationName }) : null
    const baseSubject =
        safeCorrection?.subject ?? customSubject ??
        template?.subject_template ??
        null
    const baseBody =
        safeCorrection?.text ?? customBody ??
        template?.body_template ??
        ''

    const useSharedWhatsApp = body.whatsappSenderModel === 'managed_shared'
    const sharedOperation = stringValue(body, 'whatsappOperationId')
    let shared: Awaited<ReturnType<typeof resolveManagedWhatsAppSend>> = null
    let linkedStaff = false
    let pilotRetry = false
    let pilotRevalidation: (() => boolean) | undefined
    if (useSharedWhatsApp) {
        const authorisedSource = automaticOutcome
            ? sourceType === 'registration_outcome' && sharedOperation === automaticOutcome.deliveryId
            : privateWorkflow ? sourceType === privateWorkflow.source && sharedOperation === privateWorkflow.operationId
            : sourceType === null || ['general_operational_message','manual_message'].includes(sourceType)
        if (explicitChannels.length !== 1 || explicitChannels[0] !== 'whatsapp' ||
            context.organisationType !== 'club' || context.competitionId || !authorisedSource ||
            clubReply || controlledWhatsAppTest || !context.canSendGeneral || !isUuid(sharedOperation) ||
            recipients.length !== 1 || !isUuid(recipients[0].contactId) || !isRecord(body.whatsappTemplate)) {
            throw new CommunicationsError(400, 'Choose one reviewed service message and an authorised club contact.')
        }
        const recipient = recipients[0]
        const destination = normalisePhone(recipient.whatsappPhone ?? recipient.phone, settings.default_country_code)
        const { data: contact, error: contactError } = await context.admin.from('communication_contacts')
            .select('whatsapp_e164,phone_e164,operational_whatsapp_enabled,adult_operational_link,subject_type')
            .eq('id',recipient.contactId).eq('organisation_id',context.organisationId).eq('active',true).maybeSingle()
        if (contactError) throw new CommunicationsError(503, 'Unable to verify the club contact.')
        if (!destination || !contact?.operational_whatsapp_enabled ||
            destination !== (contact.whatsapp_e164 ?? contact.phone_e164)) {
            throw new CommunicationsError(403, 'The selected contact is unavailable for shared WhatsApp.')
        }
        const name=requiredString(body.whatsappTemplate,'name')
        const language = requiredString(body.whatsappTemplate, 'language')
        if (!automaticOutcome && !privateWorkflow && managedTemplateRequiresWorkflow(name)) {
            throw new CommunicationsError(403,'Open the originating workflow to use this WhatsApp template.')
        }
        linkedStaff = contact.adult_operational_link === true && contact.subject_type === 'official'
        const pilotRequest = {
            organisationId: context.organisationId, actorId: context.user.id, contactId: recipient.contactId!,
            fixtureId: stringValue(body, 'fixtureId') ?? '', operationId: sharedOperation ?? '',
            destination, name, language,
        }
        const academyPilot = !automaticOutcome && !privateWorkflow && academyManagedPilotAllowed(pilotRequest)
        if (academyPilot) {
            await requireWhatsAppWorkspaceOwner(context)
            pilotRevalidation = () => academyManagedPilotAllowed(pilotRequest)
        }
        shared = await resolveManagedWhatsAppSend(context.admin, context.organisationId,
            name, language, academyPilot)
        if (!shared) throw new CommunicationsError(409, 'This shared WhatsApp sender or template is unavailable.')
    }
    const whatsappConnection = shared?.sender ?? ((context.organisationType === 'club' || Boolean(context.competitionId))
        ? await loadWhatsAppConnection(context.admin, context.organisationId) : null)
    if (privateWorkflow?.senderBinding && (!whatsappConnection ||
        privateWorkflow.senderBinding !== whatsappConnection.waba_id+':'+whatsappConnection.phone_number_id)) {
        throw new CommunicationsError(409,'The reviewed WhatsApp sender changed. Review the reminder again.')
    }
    const scopedProvider = (channel: ProviderChannel): ProviderName => channel === 'whatsapp'
        ? whatsappConnection ? 'meta' : 'unconfigured' : getSelectedProvider(channel)
    let whatsappTemplate: WhatsAppTemplate | null = null
    let whatsappSelection: WhatsAppSelection | null = null
    let revalidateClubFixture: (()=>Promise<boolean>) | undefined
    let sharedFixtureId:string|null=null
    const wantsClubWhatsApp = explicitChannels.includes('whatsapp')
    // Club-owned API messages require an explicit review. Auto-routing never sends a different template silently.
    if (wantsClubWhatsApp) {
        if (!controlledWhatsAppTest && !pilotRevalidation?.() && context.organisationId === Deno.env.get('THQ_WHATSAPP_TEST_ORGANISATION_ID')?.trim()) {
            throw new CommunicationsError(403, 'This synthetic workspace can only send the controlled WhatsApp acceptance test.')
        }
        if (explicitChannels.length !== 1) throw new CommunicationsError(400, 'Send the reviewed WhatsApp template separately from other delivery channels.')
        if (!connectionReady(whatsappConnection)) throw new CommunicationsError(400, 'Connect or reconnect the organisation WhatsApp account before sending.')
        if (whatsappConnection?.requires_customer_activation && !whatsappConnection.customer_activated_at && !controlledWhatsAppTest) {
            throw new CommunicationsError(409, 'Complete controlled acceptance and approve WhatsApp activation before sending.')
        }
        if (body.whatsappConsentConfirmed !== true) throw new CommunicationsError(400, 'Confirm that recipients have agreed to receive these WhatsApp service messages.')
        if (!clubReply) {
            if (!isRecord(body.whatsappTemplate) || !isRecord(body.whatsappTemplate.parameters)) throw new CommunicationsError(400, 'Select an approved WhatsApp service template.')
            whatsappSelection = {
                name: requiredString(body.whatsappTemplate, 'name'), language: requiredString(body.whatsappTemplate, 'language'),
                parameters: body.whatsappTemplate.parameters as Record<string, string>,
            }
            const approved = shared ? [shared.template] : await listSendableWorkspaceTemplates(context.admin, whatsappConnection!)
            whatsappTemplate = approved.find((item) => item.name === whatsappSelection!.name && item.language === whatsappSelection!.language) ?? null
            if (!whatsappTemplate) throw new CommunicationsError(400, 'This WhatsApp template is no longer approved or supported. Refresh the template list.')
            if (!context.competitionId && !privateWorkflow && !automaticOutcome && !registration &&
                whatsappTemplate.name !== 'fixture_update') {
                const contactIds = recipients.map(recipient => recipient.contactId).filter(isUuid)
                if (contactIds.length) {
                    const linked = await context.admin.from('communication_contacts').select('id')
                        .eq('organisation_id',context.organisationId).eq('adult_operational_link',true)
                        .in('id',contactIds).limit(1)
                    if (linked.error) throw new CommunicationsError(503,'Unable to verify the club contact.')
                    if (linked.data?.length) throw new CommunicationsError(409,'Use a published club fixture to message a linked adult contact.')
                }
            }
            if (!context.competitionId && whatsappTemplate.name==='fixture_update') {
                if (recipients.length !== 1) {
                    throw new CommunicationsError(409,'Review one eligible club fixture recipient before sending.')
                }
                const fixtureId=stringValue(body,'fixtureId')
                const recipient=recipients[0]
                const resolve=async()=>{
                    const item=await context.admin.rpc('resolve_club_whatsapp_fixture',{
                        p_org:context.organisationId,p_fixture:fixtureId,p_contact:recipient.contactId,p_player:recipient.playerId,
                        p_destination:normalisePhone(recipient.whatsappPhone ?? recipient.phone,settings.default_country_code),
                        p_shared:Boolean(shared),
                    }).maybeSingle()
                    if (item.error || !item.data) return null
                    const fixture=item.data as Parameters<typeof clubFixtureWhatsAppDetails>[0] & {team_name:string;opponent_name:string}
                    return clubFixtureWhatsAppParameters(clubFixtureWhatsAppDetails(fixture,fixture.team_name,fixture.opponent_name))
                }
                if (!isUuid(fixtureId) || whatsappTemplate.language!=='en' || whatsappTemplate.components.length!==1 ||
                    whatsappTemplate.components[0].type.toUpperCase()!=='BODY' || whatsappTemplate.components[0].text!==clubFixtureWhatsAppBody) {
                    throw new CommunicationsError(409,'Select a club fixture and its approved WhatsApp template.')
                }
                const fields=await resolve()
                if (!fields || Object.entries(fields).some(([key,value])=>!value || value!==whatsappSelection!.parameters[key])) {
                    throw new CommunicationsError(409,'The fixture or recipient has changed. Review the current fixture before sending.')
                }
                whatsappSelection.parameters=fields
                sharedFixtureId=fixtureId
                revalidateClubFixture=async()=>JSON.stringify(await resolve())===JSON.stringify(fields)
            }
            if (privateWorkflow && !matchesPrivateWhatsAppTemplate(whatsappTemplate,privateWorkflow.template)) {
                throw new CommunicationsError(409,'The approved WhatsApp workflow template is unavailable.')
            }
            if (automaticOutcome?.template) {
                const expected = automaticOutcome.template
                if (whatsappTemplate.name!==expected.name || whatsappTemplate.language!==expected.language ||
                    whatsappTemplate.category!==expected.category || whatsappTemplate.components.length!==1 ||
                    whatsappTemplate.components[0].type.toUpperCase()!=='BODY' ||
                    whatsappTemplate.components[0].text!==expected.components[0].text ||
                    whatsappConnection?.waba_id===Deno.env.get('PLATFORM_CUSTOMER_META_WABA_ID')?.trim() ||
                    whatsappConnection?.phone_number_id===Deno.env.get('PLATFORM_CUSTOMER_META_PHONE_NUMBER_ID')?.trim()) {
                    throw new CommunicationsError(409,'The approved club WhatsApp outcome template is unavailable.')
                }
            }
            if (registration) {
                if (whatsappTemplate.name !== expectedRegistrationTemplate.name ||
                    whatsappTemplate.language !== expectedRegistrationTemplate.language || whatsappTemplate.category !== 'UTILITY' ||
                    whatsappTemplate.components.filter(part => part.text).length !== 1 ||
                    whatsappTemplate.components.find(part => part.type.toUpperCase() === 'BODY')?.text !== expectedRegistrationTemplate.components[0].text ||
                    whatsappConnection?.waba_id === Deno.env.get('PLATFORM_CUSTOMER_META_WABA_ID')?.trim() ||
                    whatsappConnection?.phone_number_id === Deno.env.get('PLATFORM_CUSTOMER_META_PHONE_NUMBER_ID')?.trim()) {
                    throw new CommunicationsError(400, 'Configure the approved club-owned WhatsApp registration invitation.')
                }
                whatsappSelection.parameters = {
                    'body:1': 'Parent or player', 'body:2': context.organisationName,
                    'body:3': registration.team + ' (' + registration.season + ')', 'body:4': registration.url,
                }
            }
            if (context.competitionId) {
                const fixtureId = stringValue(body, 'fixtureId')
                const fixtures = await tournamentFixtures({ ...context, competitionId: context.competitionId })
                const fixture = fixtures.find(f => f.id === fixtureId)
                if (!fixture) throw new CommunicationsError(400, 'Select a fixture from this competition.')
                const expectedBody = 'Your scheduled fixture has been updated.\n\nMatch: {{1}}\nDate: {{2}}\nKick-off: {{3}}\nVenue: {{4}}\n\nPlease check these updated details before travelling.'
                if (whatsappTemplate.name !== 'fixture_update' || whatsappTemplate.language !== 'en' ||
                    whatsappTemplate.components.filter(c => c.text).length !== 1 ||
                    !whatsappTemplate.components.some(c => c.type.toUpperCase() === 'BODY' && c.text?.replace(/\r\n/g, '\n').trim() === expectedBody)) {
                    throw new CommunicationsError(400, 'The organiser needs the supported approved fixture_update (en) template.')
                }
                const parameters = { 'body:1': fixture.match, 'body:2': fixture.date, 'body:3': fixture.kickoff, 'body:4': fixture.venue }
                if (Object.entries(parameters).some(([key, value]) => value !== whatsappSelection!.parameters[key])) {
                    throw new CommunicationsError(409, 'Fixture details have changed. Close the review and select the fixture again.')
                }
                whatsappSelection.parameters = parameters
            }
            buildWhatsAppTemplate(whatsappTemplate, whatsappSelection.parameters)
        }
    }
    if ((shared || privateWorkflow) && whatsappSelection && whatsappConnection) {
        const recipient = recipients[0]
        const fingerprintInput = JSON.stringify([
            whatsappConnection.waba_id,whatsappConnection.phone_number_id,shared?.templateId ?? whatsappSelection.name,shared?.revision ?? null,
            sourceType,sourceId,sharedFixtureId,recipient.contactId,recipient.playerId,recipient.teamId,
            normalisePhone(recipient.whatsappPhone ?? recipient.phone,settings.default_country_code),
            Object.entries(whatsappSelection.parameters).sort(([a],[b])=>a.localeCompare(b)),
        ])
        const digest = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(fingerprintInput))
        const fingerprint = Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('')
        const {data: reservation,error: reservationError}=await context.admin.rpc('reserve_managed_whatsapp_operation',{
            p_org:context.organisationId,p_actor:context.user.id,p_operation:privateWorkflow?.operationId ?? sharedOperation,
            p_contact:recipient.contactId,p_fingerprint:fingerprint,
        })
        if (reservationError) throw new CommunicationsError(503,'Unable to reserve the reviewed WhatsApp operation.')
        if (reservation?.state==='replay' && reservation.messageId &&
            ['accepted','sent','delivered','read','failed'].includes(reservation.deliveryStatus)) {
            const accepted=reservation.deliveryStatus==='failed' ? 0 : 1
            return jsonResponse({messageId:reservation.messageId,requestedRecipients:1,requestedDeliveries:1,
                accepted,skipped:0,failed:1-accepted,status:accepted ? 'sent' : 'failed'})
        }
        if (pilotRevalidation && pilotRevalidation() && shared && sharedFixtureId && linkedStaff && reservation?.state==='replay') {
            pilotRetry = await verifiedPilotRetry(context.admin,{
                organisationId:context.organisationId,actorId:context.user.id,operation:sharedOperation,
                fixture:sharedFixtureId,contact:recipient.contactId,
                destination:normalisePhone(recipient.whatsappPhone ?? recipient.phone,settings.default_country_code),
            },reservation)
        }
        if (reservation?.state!=='reserved' && !pilotRetry) throw new CommunicationsError(reservation?.state==='denied' ? 403 : 409,
            'This WhatsApp operation cannot be repeated. Check message history before attempting a new send.')
    }
    const now = new Date().toISOString()

    const {
        data: message,
        error: messageError,
    } = await context.admin
        .from('communication_messages')
        .insert({
            organisation_id: context.organisationId,
            // A second concurrent replay cannot insert another retry history row.
            // Preserve the original failure, reservation fingerprint and atomic claim key.
            ...(pilotRetry ? { id:sharedOperation } : {}),
            template_id: template?.id ?? null,
            template_code: template?.code ?? templateCode,
            message_class: messageClass,
            source_type: sharedFixtureId ? 'club_fixture_whatsapp_reminder' : context.competitionId ? 'competition_communication' : sourceType,
            source_id: sharedFixtureId ?? context.competitionId ?? sourceId,
            ...(context.competitionId ? { competition_id: context.competitionId } : {}),
            subject_template: registration || automaticOutcome ? redact(baseSubject) : baseSubject,
            body_template: registration || automaticOutcome || privateWorkflow
                ? redact(whatsappTemplate && whatsappSelection ? renderWhatsAppTemplate(whatsappTemplate, whatsappSelection.parameters) : baseBody)
                : whatsappTemplate && whatsappSelection ? renderWhatsAppTemplate(whatsappTemplate, whatsappSelection.parameters) : baseBody,
            status: 'processing',
            created_by: automaticOutcome ? null : context.user.id,
            updated_at: now,
        })
        .select('id')
        .single()

    if (pilotRetry && messageError?.code === '23505') {
        throw new CommunicationsError(409,'Pilot retry already recorded. Check message history.')
    }
    if (messageError || !message) {
        throw new CommunicationsError(
            500,
            messageError?.message ??
            'Unable to create communication audit record.',
        )
    }

    const messageId = message.id as string
    if (automaticOutcome) {
        const {data: recorded,error: recordError} = await context.admin.rpc('finish_leased_registration_outcome',{
            p_claimed_at:automaticOutcome.claimedAt,p_delivery:automaticOutcome.deliveryId,p_status:'recorded',p_message:messageId,
        })
        if (recordError || recorded!==true) throw new CommunicationsError(503,'Outcome delivery could not be recorded.')
    }
    let requestedDeliveries = 0
    let accepted = 0
    let skipped = 0
    let failed = 0

    for (const recipient of recipients) {
        const phone = normalisePhone(
            recipient.phone,
            settings.default_country_code,
        )
        const whatsappPhone = normalisePhone(
            recipient.whatsappPhone ?? recipient.phone,
            settings.default_country_code,
        )

        const {
            data: recipientRow,
            error: recipientError,
        } = await context.admin
            .from('communication_recipients')
            .insert({
                message_id: messageId,
                organisation_id: context.organisationId,
                ...(context.competitionId ? { official_user_id: recipient.officialUserId, tournament_contact_id: 'tournamentContactId' in recipient ? recipient.tournamentContactId ?? null : null } : {}),
                contact_id:
                    isUuid(recipient.contactId)
                        ? recipient.contactId
                        : null,
                player_id:
                    isUuid(recipient.playerId)
                        ? recipient.playerId
                        : null,
                team_id:
                    isUuid(recipient.teamId)
                        ? recipient.teamId
                        : null,
                recipient_name: recipient.recipientName,
                email: recipient.email,
                phone_e164: phone,
                whatsapp_e164: whatsappPhone,
                variables: registration || automaticOutcome ? { registration_consent_confirmed: true } : recipient.variables,
            })
            .select('id')
            .single()

        if (recipientError || !recipientRow) {
            failed += 1
            requestedDeliveries += 1
            console.error(
                'Unable to create communication recipient audit row:',
                recipientError,
            )
            continue
        }

        const recipientId = recipientRow.id as string
        const variables: Record<string, string> = {
            organisation_name: context.organisationName,
            recipient_name: recipient.recipientName,
            recipient_first_name:
                firstName(recipient.recipientName),
            ...recipient.variables,
        }

        const renderedSubject =
            renderTemplate(
                baseSubject,
                variables,
            )
        const renderedBody =
            renderTemplate(
                baseBody,
                variables,
            ) ?? ''

        const channels = routingMode === 'auto'
            ? preferredChannelOrder(settings).filter((channel) => {
                if (!channelEnabled(settings, channel)) return false
                if (channel === 'whatsapp') return false
                if (!liveProviderAvailable(channel, whatsappConnection)) return false
                return Boolean(
                    targetForChannel(
                        channel,
                        recipient,
                        phone,
                        whatsappPhone,
                    ),
                )
            })
            : explicitChannels

        if (channels.length === 0) {
            requestedDeliveries += 1

            const fallbackChannel = recipient.email
                ? 'email'
                : whatsappPhone
                    ? 'whatsapp'
                    : phone
                        ? 'sms'
                        : 'email'
            const provider = scopedProvider(fallbackChannel)

            await insertDelivery(context, {
                messageId,
                recipientId,
                channel: fallbackChannel,
                provider,
                status: 'skipped',
                errorMessage:
                    'No live configured delivery route is available for this recipient.',
            })
            skipped += 1
            continue
        }

        let recipientAccepted = false

        for (const channel of channels) {
            if (routingMode === 'auto' && recipientAccepted) {
                break
            }

            requestedDeliveries += 1
            const provider = scopedProvider(channel)
            const target = targetForChannel(
                channel,
                recipient,
                phone,
                whatsappPhone,
            )

            if (!channelEnabled(settings, channel) && !(automaticOutcome?.controlledEmail && channel === 'email')) {
                await insertDelivery(context, {
                    messageId,
                    recipientId,
                    channel,
                    provider,
                    status: 'skipped',
                    errorMessage:
                        `${channel} is disabled for this organisation.`,
                })
                skipped += 1
                continue
            }

            if (!target) {
                await insertDelivery(context, {
                    messageId,
                    recipientId,
                    channel,
                    provider,
                    status: 'skipped',
                    errorMessage:
                        channel === 'email'
                            ? 'Recipient has no email address.'
                            : 'Recipient has no valid mobile number.',
                })
                skipped += 1
                continue
            }

            if (
                routingMode === 'auto' &&
                !liveProviderAvailable(channel, whatsappConnection)
            ) {
                continue
            }

            const deliveryId = await insertDelivery(
                context,
                {
                    messageId,
                    recipientId,
                    channel,
                    provider,
                    status: 'queued',
                },
            )

            let reviewedMetaAttempted=false
            try {
                if (provider === 'meta') {
                    if (!whatsappConnection || (!clubReply && (!whatsappTemplate || !whatsappSelection))) throw new Error('Review the organisation WhatsApp template before sending.')
                    // Respect stored service opt-outs even when a caller confirms consent.
                    const { data: optedOut, error: consentError } = await context.admin.from('communication_contacts').select('id,active,subject_type')
                        .eq('organisation_id', context.organisationId).eq('operational_whatsapp_enabled', false)
                        .or(`whatsapp_e164.eq.${whatsappPhone},phone_e164.eq.${whatsappPhone}`)
                    if (consentError) throw new Error('Unable to verify WhatsApp contact preferences.')
                    // Migration 135 verifies each active association in the fixture resolver,
                    // then rechecks the same pairs, staff grant and sender-wide STOP at claim.
                    // Only that managed path can distinguish another guardian's preference.
                    const scopedStaff = shared && sharedFixtureId && linkedStaff && revalidateClubFixture
                    if (optedOut?.some(other => !scopedStaff || !other.active || other.id === recipient.contactId ||
                        other.subject_type !== 'guardian')) throw new Error(preferenceFailure)
                    const { error: snapshotError } = await context.admin.from('communication_deliveries').update({
                        whatsapp_phone_number_id: whatsappConnection.phone_number_id,
                        whatsapp_waba_id: whatsappConnection.waba_id,
                        whatsapp_template_name: whatsappTemplate?.name ?? null, whatsapp_template_language: whatsappTemplate?.language ?? null,
                        whatsapp_consent_confirmed_by: automaticOutcome ? null : context.user.id,
                        whatsapp_consent_confirmed_at: automaticOutcome?.occurredAt ?? now,
                    }).eq('id', deliveryId).eq('organisation_id', context.organisationId)
                    if (snapshotError) throw new Error('Unable to record the WhatsApp sender and consent confirmation.')
                }
                const submitReply = async (reply: ClubReply) => {
                    const sender = whatsappConnection!
                    const token = await decryptToken(sender)
                    await verifyClubReply(context, sender, reply)
                    const attachment = reply.attachment
                    const id = attachment ? await uploadReplyAttachment(sender.phone_number_id, token, attachment) : null
                    if (attachment) await verifyClubReply(context, sender, reply)
                    const content = attachment ? {
                        type: attachment.kind,
                        [attachment.kind]: { id, ...(reply.text ? { caption: reply.text } : {}),
                            ...(attachment.kind === 'document' ? { filename: attachment.filename } : {}) },
                    } : { type: 'text', text: { body: reply.text, preview_url: false } }
                    return sendMetaWhatsApp(sender.phone_number_id, token, {
                        messaging_product: 'whatsapp', to: reply.phone.slice(1), context: { message_id: reply.messageId },
                        ...content, biz_opaque_callback_data: deliveryId,
                    })
                }
                let replyToEmail = replyAddress
                const managedDomain = Deno.env.get('THQ_CLUB_INBOUND_DOMAIN')?.trim().toLowerCase()
                if (channel === 'email' && provider === 'resend' && context.organisationType === 'club' &&
                    !automaticOutcome && !context.competitionId && managedDomain && Deno.env.get('THQ_CLUB_INBOUND_ENABLED') === 'true') {
                    const { data: managedReplyTo, error: routeError } = await context.admin.rpc('prepare_managed_club_reply_address', {
                        p_org: context.organisationId, p_delivery: deliveryId, p_correspondent: recipient.email, p_domain: managedDomain,
                    })
                    if (routeError) throw new Error('Unable to prepare the club email reply address.')
                    replyToEmail = managedReplyTo ?? replyToEmail
                }
                const submitShared = async (selected: NonNullable<typeof shared>) => {
                    if (pilotRevalidation) await requireWhatsAppWorkspaceOwner(context)
                    if (pilotRevalidation && !pilotRevalidation()) throw new Error('The Academy pilot authorisation changed.')
                    const { data: claimed, error } = await context.admin.rpc('claim_managed_whatsapp_dispatch', {
                        p_org:context.organisationId, p_actor:context.user.id, p_operation:sharedOperation,
                        p_delivery:deliveryId, p_contact:recipient.contactId, p_waba:selected.sender.waba_id,
                        p_phone:selected.sender.phone_number_id, p_recipient:whatsappPhone, p_template:selected.templateId,
                        p_revision:selected.revision, p_language:selected.template.language,
                    })
                    if (error || claimed !== true) throw new Error('Shared WhatsApp authorisation changed, or this message was already claimed.')
                    if (pilotRevalidation && !pilotRevalidation()) throw new Error('The Academy pilot window has closed.')
                    reviewedMetaAttempted=true
                    return sendMetaWhatsApp(selected.sender.phone_number_id, selected.token, {
                        messaging_product:'whatsapp', to:whatsappPhone!.slice(1), type:'template',
                        template:buildWhatsAppTemplate(selected.template,whatsappSelection!.parameters),
                        biz_opaque_callback_data:deliveryId,
                    })
                }
                if (privateWorkflow && !await privateWorkflow.revalidate()) {
                    throw new Error('The workflow or its authorised recipient has changed.')
                }
                if (revalidateClubFixture && !await revalidateClubFixture()) {
                    throw new Error('The fixture or its authorised recipient has changed.')
                }
                if (privateWorkflow && !shared && provider==='meta') {
                    if (privateWorkflow.source === 'club_finance_whatsapp_reminder') {
                        const { data: linked, error: linkError } = await context.admin.rpc('link_dedicated_finance_whatsapp_delivery', {
                            p_org: context.organisationId,
                            p_operation: privateWorkflow.operationId,
                            p_delivery: deliveryId,
                        })
                        if (linkError || linked !== true) throw new Error('Unable to record the reviewed payment reminder before dispatch.')
                    }
                    reviewedMetaAttempted=true
                }
                const providerResult = provider === 'meta'
                    ? shared ? await submitShared(shared) : clubReply
                        ? await submitReply(clubReply)
                        : await sendClubWhatsApp(whatsappConnection!, whatsappPhone!, whatsappTemplate!, whatsappSelection!.parameters, deliveryId)
                    : await sendWithProvider({
                        channel,
                        recipientName:
                        recipient.recipientName,
                        email:
                            channel === 'email'
                                ? recipient.email
                                : null,
                        phone:
                            channel === 'sms'
                                ? phone
                                : channel === 'whatsapp'
                                    ? whatsappPhone
                                    : null,
                        subject: renderedSubject,
                        body: renderedBody,
                        ...(automaticOutcome ? {
                            idempotencyKey:'registration-outcome/'+automaticOutcome.deliveryId,
                            ...(channel==='email' && automaticOutcome.html ? {emailPresentation:{html:automaticOutcome.html}} : {}),
                        } : {}),
                        senderName:
                            settings.sender_name?.trim() ||
                            context.organisationName,
                        replyToEmail,
                        providerTemplateRef:
                            providerTemplateRef(
                                template,
                                providerResultProviderPlaceholder(provider),
                                channel,
                            ),
                        variables,
                    }, automaticOutcome?.controlledEmail)

                if (provider === 'meta') {
                    const { error: receiptError } = await context.admin.rpc('record_meta_whatsapp_submission', {
                        p_delivery_id: deliveryId, p_organisation_id: context.organisationId, p_message_id: providerResult.providerMessageId,
                    })
                    if (receiptError) throw new Error('Meta accepted the message but its receipt could not be saved. Check history before retrying.')
                } else await updateDelivery(
                    context,
                    deliveryId,
                    {
                        provider: providerResult.provider,
                        status: providerResult.status,
                        provider_message_id:
                        providerResult.providerMessageId,
                        provider_request_id:
                        providerResult.providerRequestId,
                        sent_at:
                            providerResult.status === 'sent'
                                ? new Date().toISOString()
                                : null,
                        error_code: null,
                        error_message: null,
                    },
                )
                accepted += 1
                recipientAccepted = true
            } catch (sendError) {
                const messageText =
                    registration || automaticOutcome || privateWorkflow ? 'The provider could not confirm the private message.'
                        : sendError instanceof Error ? sendError.message : 'The provider rejected this message.'

                if ((automaticOutcome || reviewedMetaAttempted) && ![400,401,403,404,422,429].includes(
                    (sendError as {providerHttpStatus?:number} | null)?.providerHttpStatus ?? 0)) {
                    // Keep the signed callback authoritative after a timeout or ambiguous response.
                    await context.admin.from('communication_deliveries').update({
                        error_code:automaticOutcome ? 'registration_outcome_unconfirmed' : 'whatsapp_dispatch_unconfirmed',
                        error_message:messageText,updated_at:new Date().toISOString(),
                    }).eq('id',deliveryId).eq('organisation_id',context.organisationId).eq('status','queued')
                } else if (provider === 'meta') {
                    // A signed callback may have already advanced this row while the HTTP response was in flight.
                    await context.admin.from('communication_deliveries').update({ status: 'failed',
                        error_message: messageText, failed_at: new Date().toISOString(), updated_at: new Date().toISOString(),
                    }).eq('id', deliveryId).eq('organisation_id', context.organisationId).eq('status', 'queued')
                } else await updateDelivery(
                    context,
                    deliveryId,
                    {
                        status: 'failed',
                        error_message: messageText,
                        failed_at: new Date().toISOString(),
                    },
                )
                failed += 1

                // Auto routing deliberately continues to the next available
                // live route. Explicit legacy sends preserve the old behaviour
                // and process each requested channel independently.
            }
        }
    }

    const messageStatus =
        accepted > 0 && failed === 0
            ? 'sent'
            : accepted > 0
                ? 'part_sent'
                : 'failed'

    await context.admin
        .from('communication_messages')
        .update({
            status: messageStatus,
            updated_at: new Date().toISOString(),
        })
        .eq('id', messageId)
        .eq('organisation_id', context.organisationId)

    return jsonResponse({
        messageId,
        requestedRecipients: recipients.length,
        requestedDeliveries,
        accepted,
        skipped,
        failed,
        status: messageStatus,
    })
}

// Keeping provider-name typing explicit avoids leaking implementation-specific
// provider selection into the template lookup call site.
function providerResultProviderPlaceholder(
    provider: ProviderName,
): ProviderName {
    return provider
}

async function registrationOutcomeEmailBranding(admin: AccessContext['admin'], job: RegistrationOutcomeJob) {
    const {data,error} = await admin.from('organisations').select('name,logo_url,primary_colour,accent_colour')
        .eq('id',job.organisation_id).eq('status','active').maybeSingle()
    if (error || !data) return { name:job.club,primaryColour:job.colour }
    return { name:data.name,primaryColour:data.primary_colour,accentColour:data.accent_colour,
        logo:publicClubEmailLogo(data.logo_url,requiredEnvironment('SUPABASE_URL'),job.organisation_id) }
}

const academyOutcomeTestOrganisation = 'c9dfebb2-b512-4f51-a635-68c1038f8a88'

async function controlledAcademyOutcomeEmail(request: Request, outcome: 'rejected' | 'enrolled'): Promise<Response> {
    const binding = outcome === 'enrolled' ? 'THQ_ACADEMY_ENROLMENT_EMAIL_TEST' : 'THQ_ACADEMY_REJECTION_EMAIL_TEST'
    const pinned = Deno.env.get(binding + '_JOB')
    if (!pinned) throw new CommunicationsError(503,'The controlled Academy email test is closed.')
    if (!await workerSecretMatches(request.headers.get('x-registration-worker-secret') ?? '',
        Deno.env.get(binding + '_SECRET')?.trim() ?? '')) {
        throw new CommunicationsError(401,'Unauthorised controlled test.')
    }
    const job = JSON.parse(pinned) as RegistrationOutcomeJob & { claimed_at: string; verified_recipient_user: string }
    const age = Date.now()-Date.parse(job.occurred_at)
    if (job.organisation_id !== academyOutcomeTestOrganisation || job.outcome !== outcome ||
        !Number.isFinite(age) || age < 0 || age > 15 * 60_000 || getSelectedProvider('email') !== 'resend') {
        throw new CommunicationsError(409,'The pinned outcome email test is unavailable.')
    }

    const admin = adminClient()
    const [{ data: actor, error: actorError }, { data: recipient, error: recipientError }] = await Promise.all([
        admin.auth.admin.getUserById(job.actor),
        admin.auth.admin.getUserById(job.verified_recipient_user),
    ])
    const { data: membership, error: membershipError } = await admin.from('organisation_memberships').select('user_id')
        .eq('organisation_id',job.organisation_id).eq('user_id',job.actor).eq('active',true).eq('role','super_admin').maybeSingle()
    if (actorError || !actor.user || recipientError || !recipient.user?.email_confirmed_at ||
        recipient.user.email?.trim().toLowerCase() !== job.destination || membershipError || !membership) throw new CommunicationsError(403,'The verified Academy test mailbox is unavailable.')
    const check = await admin.rpc('validate_registration_outcome_delivery',{p_delivery:job.id})
    if (check.error || check.data !== true) throw new CommunicationsError(409,'The one-shot claim is unavailable or already used.')

    const context: AccessContext = { admin, user:actor.user, accessToken:'', organisationId:job.organisation_id,
        organisationName:job.club, organisationType:'club', canSendGeneral:true, canSendFinance:false, isPlatformAdmin:false }
    const content = outcomeContent({...job,emailBranding:await registrationOutcomeEmailBranding(admin,job)})
    // The pre-reserved lease is consumed inside handleSend before any provider call.
    // Only this pinned Email can make a live Resend call while global dry-run stays enabled.
    return await handleSend(context,{
        sourceType:'registration_outcome',sourceId:job.submission_id,messageClass:'service',
        routingMode:'explicit',channels:['email'],subject:content.subject,body:content.text,
        recipients:[{recipientName:job.recipient_name,email:job.destination,variables:{}}],
    },false,undefined,{deliveryId:job.id,claimedAt:job.claimed_at,html:content.html,occurredAt:job.occurred_at,controlledEmail:true})
}

async function registrationOutcomeDispatch(request: Request, body: JsonRecord): Promise<Response> {
    const channel = stringValue(body,'channel')
    if (channel !== 'email' && channel !== 'whatsapp') throw new CommunicationsError(400,'Choose one outcome channel.')
    if (Deno.env.get('THQ_REGISTRATION_OUTCOMES_' + channel.toUpperCase() + '_ENABLED') !== 'true')
        throw new CommunicationsError(503,'Registration outcome dispatch is disabled.')
    if (!await workerSecretMatches(request.headers.get('x-registration-worker-secret') ?? '',Deno.env.get('THQ_REGISTRATION_OUTCOMES_WORKER_SECRET')?.trim() ?? ''))
        throw new CommunicationsError(401,'Unauthorised worker request.')

    const admin=adminClient()
    const reconciliation=await admin.rpc('reconcile_registration_outcome_claims',{p_channel:channel})
    if (reconciliation.error) throw new CommunicationsError(503,'Unable to reconcile interrupted dispatch.')
    let processed=0
    for (let i=0;i<10;i++) {
        const {data,error}=await admin.rpc('claim_registration_outcome_delivery',{p_channel:channel})
        if (error) throw new CommunicationsError(503,'Unable to claim the next outcome.')
        if (!data) break
        const job=data as RegistrationOutcomeJob & { claimed_at: string }
        if (channel==='email') job.emailBranding=await registrationOutcomeEmailBranding(admin,job)
        let context: AccessContext | undefined
        const template=outcomeTemplate(job.outcome)
        const managedRegistration = channel==='whatsapp' &&
            job.organisation_id===Deno.env.get('THQ_MANAGED_SHARED_REGISTRATION_ORGANISATION_ID')?.trim()
        type ManagedRegistrationContact = { contact_id:string; player_id:string; team_id:string }
        let managedRecipient: ManagedRegistrationContact | null = null
        await dispatchRegistrationOutcome(job, channel, {
            providerBlock: async () => {
                const {data:actor,error:actorError}=await admin.auth.admin.getUserById(job.actor)
                if (actorError || !actor.user) return 'No active club administrator is available for this outcome.'
                context={admin,user:actor.user,accessToken:'',organisationId:job.organisation_id,organisationName:job.club,
                    organisationType:'club',canSendGeneral:true,canSendFinance:false,isPlatformAdmin:false}
                if (channelDryRunEnabled(channel)) return 'Live delivery is disabled for this channel.'
                if (channel==='email') return getSelectedProvider('email')==='resend' && liveProviderAvailable(channel,null)
                    ? null : 'Email provider not configured.'
                if (managedRegistration) {
                    const recipient=await admin.rpc('managed_registration_outcome_contact',{
                        p_org:job.organisation_id,p_delivery:job.id,p_destination:job.destination,
                    }).maybeSingle()
                    if (recipient.error || !recipient.data) return 'A unique verified guardian for this application is required for shared WhatsApp.'
                    managedRecipient=recipient.data as ManagedRegistrationContact
                    const managed=await resolveManagedWhatsAppSend(admin,job.organisation_id,template.name,template.language)
                    return managed && managed.template.components.length===1 &&
                        managed.template.components[0].type.toUpperCase()==='BODY' &&
                        managed.template.components[0].text===template.components[0].text
                        ? null : 'Approved shared WhatsApp outcome template unavailable.'
                }
                const connection=await loadWhatsAppConnection(admin,job.organisation_id)
                if (!connectionReady(connection) || !connection ||
                    (connection.requires_customer_activation && !connection.customer_activated_at) ||
                    connection.waba_id===Deno.env.get('PLATFORM_CUSTOMER_META_WABA_ID')?.trim() ||
                    connection.phone_number_id===Deno.env.get('PLATFORM_CUSTOMER_META_PHONE_NUMBER_ID')?.trim())
                    return 'Club WhatsApp provider not configured or activated.'
                const templates=await listSendableWorkspaceTemplates(admin,connection)
                return templates.some(item=>item.name===template.name && item.language===template.language && item.category===template.category &&
                    item.components.length===1 && item.components[0].type.toUpperCase()==='BODY' &&
                    item.components[0].text===template.components[0].text) ? null : 'Approved WhatsApp outcome template unavailable.'
            },
            revalidate: async id => {
                const result=await admin.rpc('validate_registration_outcome_delivery',{p_delivery:id})
                if (result.error) throw new Error('Unable to recheck the destination.')
                return result.data===true
            },
            prepareCorrection: async () => {
                const signingKey=Deno.env.get('THQ_REGISTRATION_OUTCOMES_CORRECTION_KEY')?.trim()
                if (!signingKey || signingKey.length<32) return null
                const encoder=new TextEncoder()
                const key=await crypto.subtle.importKey('raw',encoder.encode(signingKey),{name:'HMAC',hash:'SHA-256'},false,['sign'])
                const hex=(buffer:ArrayBuffer)=>Array.from(new Uint8Array(buffer),byte=>byte.toString(16).padStart(2,'0')).join('')
                const secret=hex(await crypto.subtle.sign('HMAC',key,encoder.encode('registration-correction:'+job.event_id)))
                const hash=hex(await crypto.subtle.digest('SHA-256',encoder.encode(secret)))
                const link=managedRegistration
                    ? await admin.rpc('managed_registration_correction_link',{p_org:job.organisation_id,p_delivery:job.id,p_hash:hash})
                    : await admin.rpc('prepare_registration_outcome_correction',{p_delivery:job.id,p_hash:hash})
                if (link.error || !link.data) return null
                const origin=Deno.env.get('THQ_REGISTRATION_APP_ORIGIN')?.trim() || 'https://app.tournamenthq.co.uk'
                if (!/^https:\/\/[a-z0-9.-]+$/i.test(origin)) return null
                return origin+'/register/player#token='+secret
            },
            dispatch: async (_, content: ReturnType<typeof outcomeContent>) => {
                if (!context) throw new Error('Dispatch context unavailable.')
                const allowed=await admin.rpc('validate_registration_outcome_delivery',{p_delivery:job.id})
                if (allowed.error || allowed.data!==true) throw new Error('Recipient permission changed.')
                if (channel==='whatsapp') {
                    const phone=parsePhoneNumberFromString(job.destination,{extract:false})
                    if (!phone?.isValid() || phone.number!==job.destination || phone.ext) throw new Error('Invalid authorised WhatsApp number.')
                }
                await handleSend(context,{
                    sourceType:'registration_outcome',sourceId:job.submission_id,messageClass:'service',
                    routingMode:'explicit',channels:[channel],subject:content.subject,body:content.text,
                    recipients:[{recipientName:job.recipient_name,email:channel==='email'?job.destination:null,
                        whatsappPhone:channel==='whatsapp'?job.destination:null,variables:{},
                        ...(managedRecipient ? {contactId:managedRecipient.contact_id,playerId:managedRecipient.player_id,teamId:managedRecipient.team_id} : {})}],
                    ...(managedRegistration ? {whatsappSenderModel:'managed_shared',whatsappOperationId:job.id} : {}),
                    ...(channel==='whatsapp' ? {whatsappConsentConfirmed:true,whatsappTemplate:{
                        name:template.name,language:template.language,parameters:content.parameters,
                    }} : {}),
                },false,undefined,{deliveryId:job.id,claimedAt:job.claimed_at,html:content.html,occurredAt:job.occurred_at,template:channel==='whatsapp'?template:undefined})
            },
            finish: async (id,status,detail) => {
                const result=await admin.rpc('finish_leased_registration_outcome',{p_delivery:id,p_claimed_at:job.claimed_at,p_status:status,p_detail:detail})
                if (result.error) throw new CommunicationsError(503,'Unable to record outcome delivery status.')
            },
        })
        processed++
    }
    return jsonResponse({processed,reconciled:reconciliation.data})
}

function matchesPrivateWhatsAppTemplate(provider:WhatsAppTemplate,template:typeof privatePaymentRequestNotification.draft) {
    return provider.name===template.name && provider.language===template.locale && provider.category==='UTILITY' &&
        provider.components.length===1 && provider.components[0].type.toUpperCase()==='BODY' &&
        provider.components[0].text===template.body
}

async function financeWhatsAppReminder(request:Request,body:JsonRecord,reviewOnly:boolean) {
    if (Deno.env.get('THQ_FINANCE_WHATSAPP_REMINDERS_ENABLED')!=='true' || channelDryRunEnabled('whatsapp')) {
        throw new CommunicationsError(503,'Private payment reminders are disabled.')
    }
    const context=await requireAccess(request,requiredString(body,'organisationId'))
    const charge=requiredString(body,'chargeId'), issue=requiredString(body,'issueId')
    const sender=stringValue(body,'whatsappSenderModel')
    if (context.organisationType!=='club' || !context.canSendFinance || !context.canSendGeneral ||
        !isUuid(charge) || !isUuid(issue) ||
        (!reviewOnly && ((sender!=='dedicated' && sender!=='managed_shared') || body.whatsappConsentConfirmed!==true))) {
        throw new CommunicationsError(403,'Review one eligible private request and confirm WhatsApp consent.')
    }
    const caller=createClient(requiredEnvironment('SUPABASE_URL'),requiredEnvironment('SUPABASE_ANON_KEY'),{
        global:{headers:{Authorization:'Bearer '+context.accessToken}},auth:{persistSession:false,autoRefreshToken:false},
    })
    type EligiblePayer={contact_id:string;player_id:string;team_id:string;recipient_name:string;destination:string}
    const resolve = async ():Promise<EligiblePayer|null> => {
        const preview=await caller.rpc('finance_request_preview',{p_org:context.organisationId,p_charge:charge})
        if (preview.error || preview.data?.issue!==issue || preview.data.pending!==false) return null
        const payer=await context.admin.rpc('resolve_finance_whatsapp_reminder',{
            p_org:context.organisationId,p_charge:charge,p_issue:issue,
        }).maybeSingle()
        return payer.error ? null : payer.data as EligiblePayer | null
    }
    const payer=await resolve()
    if (!payer) throw new CommunicationsError(409,'The current private payment request has no unique eligible WhatsApp recipient.')
    const template=privatePaymentRequestNotification.draft
    const secret=Deno.env.get('THQ_FINANCE_WHATSAPP_REVIEW_KEY')?.trim()
    if (!secret || secret.length<32) throw new CommunicationsError(503,'Payment reminder review is unavailable.')
    const scope=(route:'dedicated'|'managed_shared',senderBinding:string)=>({
        organisationId:context.organisationId,actorId:context.user.id,chargeId:charge,issueId:issue,
        contactId:payer.contact_id,playerId:payer.player_id,teamId:payer.team_id,destination:payer.destination,sender:route,senderBinding,
    })
    if (reviewOnly) {
        const settings=await loadSettings(context)
        if (!channelEnabled(settings,'whatsapp')) throw new CommunicationsError(409,'WhatsApp is disabled for this organisation.')
        const [dedicated,managed]=await Promise.allSettled([
            (async()=>{
                const binding=await loadWhatsAppConnection(context.admin,context.organisationId)
                if (!binding || !connectionReady(binding) || (binding.requires_customer_activation && !binding.customer_activated_at)) return null
                const templates=await listSendableWorkspaceTemplates(context.admin,binding)
                return templates.some(item=>matchesPrivateWhatsAppTemplate(item,template))
                    ? {label:binding.verified_name || context.organisationName,senderEnding:binding.display_phone_number.replace(/\D/g,'').slice(-4),
                        binding:binding.waba_id+':'+binding.phone_number_id} : null
            })(),
            (async()=>{
                const usable=await resolveManagedWhatsAppSend(context.admin,context.organisationId,template.name,template.locale)
                return usable && matchesPrivateWhatsAppTemplate(usable.template,template)
                    ? {label:'TournamentHQ-managed shared sender',senderEnding:'',binding:usable.sender.waba_id+':'+usable.sender.phone_number_id} : null
            })(),
        ])
        const routes=(['dedicated','managed_shared'] as const).flatMap((model,index)=>{
            const result=[dedicated,managed][index]
            return result.status==='fulfilled' && result.value ? [{...result.value,model}] : []
        })
        if (!routes.length) throw new CommunicationsError(409,'No sender has an approved private payment reminder template.')
        const senders=await Promise.all(routes.map(async ({binding,model,...display})=>({...display,model,
            reviewTicket:await createFinanceWhatsAppReview(scope(model,binding),secret)})))
        return jsonResponse({recipientName:payer.recipient_name,recipientEnding:payer.destination.slice(-4),senders})
    }
    if (sender!=='dedicated' && sender!=='managed_shared') throw new CommunicationsError(403,'Choose a reviewed sender.')
    const managed=sender==='managed_shared' ? await managedWhatsAppBinding(context.admin,context.organisationId) : null
    const dedicated=sender==='dedicated' ? await loadWhatsAppConnection(context.admin,context.organisationId) : null
    const senderBinding=managed ? managed.wabaId+':'+managed.phoneId : dedicated ? dedicated.waba_id+':'+dedicated.phone_number_id : null
    if (!senderBinding || !await verifyFinanceWhatsAppReview(stringValue(body,'reviewTicket') ?? '',scope(sender,senderBinding),secret)) {
        throw new CommunicationsError(409,'The reviewed recipient or sender changed. Review the reminder again.')
    }
    const origin=Deno.env.get('THQ_REGISTRATION_APP_ORIGIN')?.trim() || 'https://app.tournamenthq.co.uk'
    if (!/^https:\/\/[a-z0-9.-]+$/i.test(origin)) throw new CommunicationsError(503,'The private request origin is unavailable.')
    const parameters={'body:1':context.organisationName,'body:2':origin+'/finance/request#'+issue}
    return handleSend(context,{
        sourceType:'club_finance_whatsapp_reminder',sourceId:issue,messageClass:'service',routingMode:'explicit',
        channels:['whatsapp'],body:'Private club payment request',whatsappConsentConfirmed:true,
        whatsappSenderModel:sender,whatsappOperationId:issue,
        whatsappTemplate:{name:template.name,language:template.locale,parameters},
        recipients:[{recipientName:payer.recipient_name,contactId:payer.contact_id,playerId:payer.player_id,
            teamId:payer.team_id,whatsappPhone:payer.destination}],
    },false,undefined,undefined,{source:'club_finance_whatsapp_reminder',operationId:issue,template,senderBinding,revalidate:async()=>{
        const current=await resolve()
        return current?.contact_id===payer.contact_id && current.player_id===payer.player_id &&
            current.team_id===payer.team_id && current.destination===payer.destination
    }})
}

async function calendarWhatsAppWorkflow(request:Request,body:JsonRecord) {
    if (!await workerSecretMatches(request.headers.get('x-calendar-worker-secret') ?? '',
        Deno.env.get('THQ_CALENDAR_WORKER_SECRET')?.trim() ?? '')) {
        throw new CommunicationsError(401,'Unauthorised calendar worker request.')
    }
    const pilot=Deno.env.get('THQ_VERSIONED_CALENDAR_WHATSAPP_ORGANISATION_ID')?.trim()
    const sender=Deno.env.get('THQ_VERSIONED_CALENDAR_WHATSAPP_SENDER_MODEL')?.trim()
    const job=requiredString(body,'jobId'), token=requiredString(body,'token')
    if (!pilot || !sender || !['dedicated','managed_shared'].includes(sender) || channelDryRunEnabled('whatsapp') ||
        !isUuid(job) || !/^[a-f0-9]{64}$/.test(token)) throw new CommunicationsError(503,'Calendar WhatsApp pilot is unavailable.')
    const admin=adminClient()
    type EligibleEvent={organisation_id:string;actor_id:string;club:string;contact_id:string;player_id:string;team_id:string;
        recipient_name:string;destination:string;title:string;starts_at:string;timezone:string;venue:string}
    const resolve=async ():Promise<EligibleEvent|null>=>{
        const result=await admin.rpc('resolve_managed_calendar_whatsapp',{p_job:job,p_token:token}).maybeSingle()
        const event=result.data as EligibleEvent | null
        return !result.error && event?.organisation_id===pilot ? event : null
    }
    const event=await resolve()
    if (!event) throw new CommunicationsError(409,'The invitation or recipient is no longer eligible.')
    const {data,error}=await admin.auth.admin.getUserById(event.actor_id)
    if (error || !data.user) throw new CommunicationsError(403,'An active calendar administrator is required.')
    const context:AccessContext={admin,user:data.user,accessToken:'',organisationId:event.organisation_id,
        organisationName:event.club,organisationType:'club',canSendGeneral:true,canSendFinance:false,isPlatformAdmin:false}
    const origin=Deno.env.get('TOURNAMENTHQ_APP_URL')?.trim().replace(/\/$/,'') || ''
    if (!/^https:\/\/[a-z0-9.-]+$/i.test(origin)) throw new CommunicationsError(503,'The private RSVP origin is unavailable.')
    const template=calendarSessionNotification.draft
    const response=await handleSend(context,{
        sourceType:'club_calendar_whatsapp_reminder',sourceId:job,messageClass:'service',routingMode:'explicit',
        channels:['whatsapp'],body:'Private club session reminder',whatsappConsentConfirmed:true,
        whatsappSenderModel:sender,whatsappOperationId:job,
        whatsappTemplate:{name:template.name,language:template.locale,
            parameters:reminderTemplateParameters(event,event.club,origin+'/calendar/respond#token='+token)},
        recipients:[{recipientName:event.recipient_name,contactId:event.contact_id,playerId:event.player_id,
            teamId:event.team_id,whatsappPhone:event.destination}],
    },false,undefined,undefined,{source:'club_calendar_whatsapp_reminder',operationId:job,template,revalidate:async()=>{
        const current=await resolve()
        return Boolean(current && JSON.stringify(current)===JSON.stringify(event))
    }})
    const recorded=await response.json()
    if (recorded.accepted!==1 || !isUuid(recorded.messageId)) throw new CommunicationsError(409,'The calendar WhatsApp message was not accepted.')
    const delivery=await admin.from('communication_deliveries').select('provider_message_id')
        .eq('organisation_id',event.organisation_id).eq('message_id',recorded.messageId).eq('provider','meta').maybeSingle()
    if (delivery.error || !delivery.data?.provider_message_id) {
        throw new CommunicationsError(503,'Delivery could not be confirmed. Check Communications history.')
    }
    return jsonResponse({providerMessageId:delivery.data.provider_message_id})
}

Deno.serve(async (request: Request) => {
    if (request.method === 'OPTIONS') {
        return new Response(null, {
            status: 204,
            headers: corsHeaders,
        })
    }

    if (request.method !== 'POST') {
        return jsonResponse(
            { error: 'Method not allowed.' },
            405,
        )
    }

    try {
        const body = await requestBody(request)
        if (body.action==='academy_rejection_email_test') return await controlledAcademyOutcomeEmail(request,'rejected')
        if (body.action==='academy_enrolment_email_test') return await controlledAcademyOutcomeEmail(request,'enrolled')
        if (body.action==='registration_outcome_dispatch') return await registrationOutcomeDispatch(request,body)
        if (body.action==='finance_whatsapp_review' || body.action==='finance_whatsapp_reminder')
            return await financeWhatsAppReminder(request,body,body.action==='finance_whatsapp_review')
        if (body.action==='calendar_whatsapp_workflow') return await calendarWhatsAppWorkflow(request,body)
        const action = actionValue(
            requiredString(body, 'action'),
        )
        const organisationId = requiredString(
            body,
            'organisationId',
        )
        const context = await requireAccess(
            request,
            organisationId,
        )

        if (!context.canSendGeneral && !context.canSendFinance) {
            throw new CommunicationsError(
                403,
                'You do not have permission to use TournamentHQ Communications.',
            )
        }

        const rawCompetitionId = stringValue(body, 'competitionId')
        if (rawCompetitionId) {
            if (!isUuid(rawCompetitionId)) throw new CommunicationsError(400, 'A valid competition is required.')
            if (!context.canSendGeneral) throw new CommunicationsError(403, 'Competition manager or administrator access is required.')
            context.competitionId = rawCompetitionId
            await requireCompetition({ ...context, competitionId: rawCompetitionId })
        }
        if (action === 'send' && context.organisationType !== 'club' && !context.competitionId) {
            throw new CommunicationsError(400, 'Select a competition before sending tournament communications.')
        }
        if (action.startsWith('tournament_')) {
            if (!context.competitionId) throw new CommunicationsError(400, 'Select a competition first.')
            const scope = { ...context, competitionId: context.competitionId }
            if (action === 'tournament_directory') return jsonResponse({ recipients: await tournamentDirectory(scope) })
            if (action === 'tournament_fixtures') return jsonResponse({ fixtures: await tournamentFixtures(scope) })
            if (action === 'tournament_external_save') {
                const name = requiredString(body, 'name').trim()
                const role = requiredString(body, 'role')
                if (name.length > 120 || !['referee','organiser','match_official','other'].includes(role)) throw new CommunicationsError(400, 'Enter a valid name and contact role.')
                const email = stringValue(body, 'email')?.trim().toLowerCase() || null
                if (email && (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) throw new CommunicationsError(400, 'Enter a valid email address.')
                const rawPhone = stringValue(body, 'phone')
                const phone = rawPhone ? parseTelephoneNumber(rawPhone) : null
                if (rawPhone && !phone) throw new CommunicationsError(400, 'Enter a valid international mobile number.')
                if (!email && !phone) throw new CommunicationsError(400, 'Provide an email address or telephone number.')
                if (typeof body.whatsappOptIn !== 'boolean') throw new CommunicationsError(400, 'Select the WhatsApp consent preference.')
                const id = stringValue(body, 'tournamentContactId')
                const values = { organisation_id: context.organisationId, competition_id: context.competitionId, name, role, email,
                    phone_e164: phone, whatsapp_opt_in: body.whatsappOptIn, consent_recorded_by: context.user.id,
                    consent_recorded_at: body.whatsappOptIn ? new Date().toISOString() : null, active: true }
                if (id && !isUuid(id)) throw new CommunicationsError(400, 'Invalid contact identifier.')
                const query = id ? context.admin.from('competition_external_contacts').update(values)
                    .eq('id', id).eq('organisation_id', context.organisationId).eq('competition_id', context.competitionId)
                    : context.admin.from('competition_external_contacts').insert(values)
                const { data, error } = await query.select('id').single()
                if (error) throw new CommunicationsError(400, 'Unable to save contact: ' + error.message)
                return jsonResponse({ saved: true, id: data.id })
            }
            if (action === 'tournament_external_delete') {
                const id = requiredString(body, 'tournamentContactId')
                if (!isUuid(id)) throw new CommunicationsError(400, 'Invalid contact identifier.')
                const { data, error } = await context.admin.from('competition_external_contacts').update({ active: false })
                    .eq('id', id).eq('organisation_id', context.organisationId).eq('competition_id', context.competitionId).select('id')
                if (error) throw new CommunicationsError(500, error.message)
                if (!data?.length) throw new CommunicationsError(404, 'Contact not found.')
                return jsonResponse({ deleted: true })
            }
            const userId = requiredString(body, 'officialUserId')
            const directory = await tournamentDirectory(scope)
            const official = directory.find(r => r.officialUserId === userId)
            if (!official) throw new CommunicationsError(403, 'Official is not assigned to this competition.')
            const rawPhone = stringValue(body, 'phone')
            const phone = rawPhone === official.phone ? official.phone : rawPhone ? parseTelephoneNumber(rawPhone) : null
            if (rawPhone && !phone) throw new CommunicationsError(400, 'Enter a valid international mobile number.')
            if (typeof body.whatsappOptIn !== 'boolean') throw new CommunicationsError(400, 'Select the WhatsApp consent preference.')
            const { error } = await context.admin.from('competition_communication_contacts').upsert({
                organisation_id: context.organisationId, competition_id: context.competitionId, user_id: userId,
                phone_e164: phone, whatsapp_opt_in: body.whatsappOptIn,
                consent_recorded_by: context.user.id, consent_recorded_at: new Date().toISOString(),
            }, { onConflict: 'competition_id,user_id' })
            if (error) throw new CommunicationsError(500, error.message)
            return jsonResponse({ saved: true })
        }

        if (action.startsWith('whatsapp_')) {
            return await handleWhatsAppAction(context, action, body)
        }

        if (action === 'club_email_settings' || action === 'club_email_request_reply' || action === 'club_email_confirm_reply') {
            return await handleClubEmailSettings(context, action, body)
        }
        if (action === 'provider_status') {
            return await handleProviderStatus(context)
        }
        if (action === 'list_templates') {
            return await handleTemplates(context)
        }
        if (action === 'recipient_directory') {
            return await handleRecipientDirectory(context)
        }
        if (action === 'history' || action === 'sent_email_detail') {
            if (!context.canSendGeneral) {
                throw new CommunicationsError(
                    403,
                    'Organisation administrator access is required to view the communications history.',
                )
            }
            return action === 'history' ? await handleHistory(context, body) : await handleSentEmailDetail(context, body)
        }
        return await handleSend(context, body)
    } catch (error) {
        console.error(
            'TournamentHQ Communications request failed:',
            error,
        )

        if (error instanceof CommunicationsError || error instanceof TournamentCommunicationError) {
            return jsonResponse(
                { error: error.message },
                error.status,
            )
        }

        return jsonResponse(
            {
                error:
                    error instanceof Error
                        ? error.message
                        : 'TournamentHQ Communications request failed.',
            },
            500,
        )
    }
})
import { academyManagedPilotAllowed, academyPilotScope } from '../_shared/whatsapp/academyManagedPilot.ts'
