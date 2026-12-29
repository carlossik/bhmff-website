import { channelDryRunEnabled } from './communicationsProviders.ts'
import type { SupabaseClient } from 'npm:@supabase/supabase-js@^2'

export type WhatsAppConnection = {
    organisation_id: string
    waba_id: string
    phone_number_id: string
    display_phone_number: string
    verified_name: string
    token_ciphertext: string
    updated_at?: string
    token_expires_at: string | null
    requires_customer_activation?: boolean
    customer_activated_at?: string | null
    onboarding_mode: 'business_app' | 'platform'
}
export type WhatsAppTemplate = {
    providerId?: string
    name: string
    language: string
    category: string
    components: { type: string; format?: string; text?: string; buttons?: { type: string; text: string }[] }[]
}
export type WhatsAppSelection = {
    name: string
    language: string
    parameters: Record<string, string>
}

export function metaEnvironment(name: string): string {
    const value = Deno.env.get(name)?.trim()
    if (!value) throw new Error(`WhatsApp connection setup is incomplete (${name}).`)
    return value
}

export function metaVersion(): string {
    const version = metaEnvironment('THQ_META_GRAPH_VERSION')
    if (!/^v\d+\.\d+$/.test(version)) throw new Error('Invalid Meta Graph API version.')
    return version
}

export function metaMessagingConfigured(): boolean {
    return ['THQ_META_APP_ID', 'THQ_META_APP_SECRET', 'THQ_META_GRAPH_VERSION',
        'THQ_WHATSAPP_ENCRYPTION_KEY', 'THQ_META_WEBHOOK_VERIFY_TOKEN']
        .every((key) => Boolean(Deno.env.get(key)?.trim()))
}

export function metaConfigured(): boolean {
    return ['THQ_META_APP_ID', 'THQ_META_APP_SECRET', 'THQ_META_SIGNUP_CONFIG_ID',
        'THQ_META_GRAPH_VERSION', 'THQ_WHATSAPP_ENCRYPTION_KEY',
        'THQ_META_WEBHOOK_VERIFY_TOKEN'].every((key) => Boolean(Deno.env.get(key)?.trim()))
}

// Tokens never enter browser responses, logs, or plaintext database columns.
async function tokenKey(): Promise<CryptoKey> {
    let bytes: Uint8Array<ArrayBuffer>
    try { bytes = Uint8Array.from(atob(metaEnvironment('THQ_WHATSAPP_ENCRYPTION_KEY')), (c) => c.charCodeAt(0)) }
    catch { throw new Error('WhatsApp encryption key must be base64 encoded.') }
    if (bytes.length !== 32) throw new Error('WhatsApp encryption key must contain 32 random bytes.')
    return crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, ['encrypt', 'decrypt'])
}
function base64(bytes: Uint8Array): string {
    return btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(''))
}
export async function encryptToken(token: string, organisationId: string): Promise<string> {
    const iv = crypto.getRandomValues(new Uint8Array(12))
    const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv,
        additionalData: new TextEncoder().encode(organisationId) }, await tokenKey(), new TextEncoder().encode(token))
    return `${base64(iv)}.${base64(new Uint8Array(encrypted))}`
}
export async function decryptToken(connection: WhatsAppConnection): Promise<string> {
    const [iv, ciphertext] = connection.token_ciphertext.split('.')
    const bytes = (value: string) => Uint8Array.from(atob(value), (c) => c.charCodeAt(0))
    const decrypted = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes(iv),
        additionalData: new TextEncoder().encode(connection.organisation_id) }, await tokenKey(), bytes(ciphertext))
    return new TextDecoder().decode(decrypted)
}

export type MetaFailure = {
    kind: 'http_rejection' | 'timeout' | 'transport_error' | 'invalid_response'
    http_status?: number; code?: number; subcode?: number; trace_id?: string
}

export class MetaSubmissionUnconfirmed extends Error {
    readonly diagnostics: MetaFailure
    constructor(kind: Exclude<MetaFailure['kind'], 'http_rejection'>, status?: number) {
        super('Meta submission is unconfirmed. Check message history before retrying.')
        this.diagnostics = { kind, http_status: status }
    }
}

export class MetaRequestError extends Error {
    readonly providerHttpStatus: number
    readonly diagnostics: MetaFailure

    constructor(status: number, error: { code?: unknown; error_subcode?: unknown; fbtrace_id?: unknown } = {}) {
        const validCode = (value: unknown): value is number =>
            typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= 2147483647
        const code = validCode(error.code) ? error.code : undefined
        const subcode = validCode(error.error_subcode) ? error.error_subcode : undefined
        const trace = typeof error.fbtrace_id === 'string' && /^[A-Za-z0-9_-]{8,40}$/.test(error.fbtrace_id)
            ? error.fbtrace_id : undefined
        super(`Meta rejected the request (code ${code ?? status}). Check the account permissions, registration and template status.`)
        this.providerHttpStatus = status
        this.diagnostics = { kind: 'http_rejection', http_status: status, code, subcode, trace_id: trace }
    }
}

export async function metaRequest(path: string, token: string, method = 'GET', body?: unknown): Promise<any> {
    const version = metaVersion()
    let response: Response
    let data: any
    const signal = AbortSignal.timeout(20000)
    try {
        response = await fetch(`https://graph.facebook.com/${version}/${path}`, {
            method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
            body: body === undefined ? undefined : JSON.stringify(body), signal, redirect: 'error',
        })
    } catch (error) {
        // Native transport errors can include URLs carrying debug-token credentials.
        throw new MetaSubmissionUnconfirmed(signal.aborted || (error instanceof Error && error.name === 'TimeoutError') ? 'timeout' : 'transport_error')
    }
    try {
        data = await response.json()
    } catch {
        if (!response.ok) throw new MetaRequestError(response.status)
        throw new MetaSubmissionUnconfirmed(signal.aborted ? 'timeout' : 'invalid_response', response.status)
    }
    if (!response.ok || data?.error) {
        throw new MetaRequestError(response.status, data?.error ?? {})
    }
    return data
}

export async function loadWhatsAppConnection(admin: SupabaseClient, organisationId: string): Promise<WhatsAppConnection | null> {
    const { data, error } = await admin.from('organisation_whatsapp_connections')
        .select('*').eq('organisation_id', organisationId).maybeSingle()
    // Preserve existing email/SMS deployments before the new migration is applied.
    if (error && ['42P01', 'PGRST205'].includes(error.code)) return null
    if (error) throw new Error('Unable to read the organisation WhatsApp connection.')
    const connection = data as WhatsAppConnection | null
    return resolveWorkspaceWhatsAppSender(organisationId, connection) ? connection : null
}

export function resolveWorkspaceWhatsAppSender(organisationId: string, connection: WhatsAppConnection | null) {
    if (!connection || connection.organisation_id !== organisationId ||
        !/^\d{1,32}$/.test(connection.waba_id) || !/^\d{1,32}$/.test(connection.phone_number_id) ||
        connection.waba_id === '1069738962552805' || connection.phone_number_id === '1338033572733418' ||
        connection.waba_id === Deno.env.get('PLATFORM_CUSTOMER_META_WABA_ID')?.trim() ||
        connection.phone_number_id === Deno.env.get('PLATFORM_CUSTOMER_META_PHONE_NUMBER_ID')?.trim()) return null
    const model = connection.onboarding_mode === 'platform' ? 'managed' :
        connection.onboarding_mode === 'business_app' ? 'customer' : null
    return model ? { model, wabaId: connection.waba_id, phoneNumberId: connection.phone_number_id } : null
}
export function whatsAppReadinessDetail(connection: WhatsAppConnection | null): string {
    if (!connection) return 'No WhatsApp sender is saved for this organisation. Configure the organiser or club sender first.'
    const missing = ['THQ_META_APP_ID', 'THQ_META_APP_SECRET', 'THQ_META_GRAPH_VERSION', 'THQ_WHATSAPP_ENCRYPTION_KEY', 'THQ_META_WEBHOOK_VERIFY_TOKEN'].filter(key => !Deno.env.get(key)?.trim())
    if (missing.length) return `WhatsApp backend configuration is incomplete: ${missing.join(', ')}. Update the Supabase function secrets.`
    if (connection.token_expires_at && !(new Date(connection.token_expires_at).getTime() > Date.now())) return 'The saved WhatsApp access token has expired or has an invalid expiry. Ask a platform administrator to renew it under WhatsApp Connections.'
    return `Direct messages from ${connection.verified_name} (${connection.display_phone_number}).`
}

export function connectionReady(connection: WhatsAppConnection | null): boolean {
    return Boolean(connection && metaMessagingConfigured() && (!connection.token_expires_at ||
        new Date(connection.token_expires_at).getTime() > Date.now()))
}

function assertTenantWhatsAppSender(phoneNumberId: string) {
    if (phoneNumberId === '1338033572733418' ||
        phoneNumberId === Deno.env.get('PLATFORM_CUSTOMER_META_PHONE_NUMBER_ID')?.trim()) {
        throw new Error('This WhatsApp number is reserved for TournamentHQ Platform Administration.')
    }
}

export async function connectWhatsApp(admin: SupabaseClient, organisationId: string, userId: string,
    input: { code: string; wabaId: string; phoneNumberId?: string; sessionId: string }): Promise<void> {
    if (!/^\d+$/.test(input.wabaId) || (input.phoneNumberId !== undefined && !/^\d+$/.test(input.phoneNumberId)) || input.code.length > 4096) {
        throw new Error('Invalid WhatsApp connection response.')
    }
    if (input.phoneNumberId) assertTenantWhatsAppSender(input.phoneNumberId)
    const { data: session, error: sessionError } = await admin.from('whatsapp_onboarding_sessions')
        .delete().eq('id', input.sessionId).eq('organisation_id', organisationId).eq('user_id', userId)
        .gt('expires_at', new Date().toISOString()).select('onboarding_mode').maybeSingle()
    if (sessionError || !session) throw new Error('WhatsApp connection session expired. Start the connection again.')

    const appId = metaEnvironment('THQ_META_APP_ID')
    const appSecret = metaEnvironment('THQ_META_APP_SECRET')
    const exchanged = await metaRequest('oauth/access_token', `${appId}|${appSecret}`, 'POST', {
        client_id: appId, client_secret: appSecret, code: input.code,
    })
    if (typeof exchanged.access_token !== 'string') throw new Error('Meta did not return an account token.')
    const token = exchanged.access_token
    let phoneNumberId = input.phoneNumberId
    if (!phoneNumberId && session.onboarding_mode === 'business_app') {
        const records = await metaRequest(`${input.wabaId}/phone_numbers?fields=id,is_on_biz_app,platform_type&limit=100`, token)
        const numbers = Array.isArray(records.data) ? records.data.filter((item: { id?: string; is_on_biz_app?: boolean; platform_type?: string }) =>
            typeof item.id === 'string' && /^\d+$/.test(item.id) && item.is_on_biz_app === true && item.platform_type === 'CLOUD_API') : []
        if (!records.paging?.next && numbers.length === 1) phoneNumberId = numbers[0].id
    }
    if (!phoneNumberId) throw new Error('Meta did not identify one eligible business number. Select the intended number in Meta and try again.')
    await provisionWhatsAppConnection(admin, organisationId, userId, {
        token, wabaId: input.wabaId, phoneNumberId, onboardingMode: session.onboarding_mode,
    })
}

// Server/operator use only: validates an owned-account token exactly as signup does.
// Never expose this as a browser action or accept service-role credentials in the UI.
export async function provisionWhatsAppConnection(admin: SupabaseClient, organisationId: string, userId: string,
    input: { token: string; wabaId: string; phoneNumberId: string; onboardingMode: 'business_app' | 'platform' }): Promise<void> {
    if (!/^\d+$/.test(input.wabaId) || !/^\d+$/.test(input.phoneNumberId) || !input.token.trim()) throw new Error('Invalid WhatsApp sender configuration.')
    assertTenantWhatsAppSender(input.phoneNumberId)
    const appId = metaEnvironment('THQ_META_APP_ID')
    const appSecret = metaEnvironment('THQ_META_APP_SECRET')
    const token = input.token
    const debug = await metaRequest(`debug_token?input_token=${encodeURIComponent(token)}`, `${appId}|${appSecret}`)
    const details = debug.data
    if (!details?.is_valid || String(details.app_id) !== appId ||
        !['whatsapp_business_management', 'whatsapp_business_messaging'].every((scope) => details.scopes?.includes(scope))) {
        throw new Error('Meta did not authorise the required WhatsApp permissions for TournamentHQ.')
    }
    const expires = [details.expires_at, details.data_access_expires_at].filter((value) => typeof value === 'number' && value > 0)
    if (expires.some((value: number) => value * 1000 <= Date.now())) throw new Error('The WhatsApp token has expired. Generate a new token.');
    const scopedAccounts = (details.granular_scopes ?? []).filter((item: any) =>
        item.scope === 'whatsapp_business_management').flatMap((item: any) => item.target_ids ?? [])
    if (scopedAccounts.length && !scopedAccounts.includes(input.wabaId)) {
        throw new Error('This WhatsApp account was not authorised in the connection flow.')
    }
    const phoneFields = 'id,display_phone_number,verified_name,platform_type' + (input.onboardingMode === 'business_app' ? ',is_on_biz_app' : '')
    const numbers = await metaRequest(`${input.wabaId}/phone_numbers?fields=${phoneFields}&limit=100`, token)
    const number = numbers.data?.find((item: any) => String(item.id) === input.phoneNumberId)
    if (!number || number.platform_type !== 'CLOUD_API') {
        throw new Error('Select a registered WhatsApp Cloud API number. Provider-hosted numbers may require migration by their account owner.')
    }
    if (input.onboardingMode === 'business_app' && number.is_on_biz_app !== true) {
        throw new Error('Meta did not confirm Business App Coexistence for this number. No TournamentHQ connection was saved.')
    }
    const { data: existing, error: existingError } = await admin.from('organisation_whatsapp_connections')
        .select('organisation_id').eq('phone_number_id', input.phoneNumberId).maybeSingle()
    if (existingError) throw new Error('Unable to verify the sender assignment.')
    if (existing && existing.organisation_id !== organisationId) throw new Error('This WhatsApp number is already connected to another organisation.')
    const ciphertext = await encryptToken(token, organisationId)
    const subscription = await metaRequest(`${input.wabaId}/subscribed_apps`, token, 'POST', {})
    if (subscription.success !== true) throw new Error('Meta did not confirm delivery tracking for this WhatsApp account.')

    const { error } = await admin.from('organisation_whatsapp_connections').upsert({
        organisation_id: organisationId, waba_id: input.wabaId, phone_number_id: input.phoneNumberId,
        display_phone_number: number.display_phone_number, verified_name: number.verified_name ?? '',
        token_ciphertext: ciphertext,
        token_expires_at: expires.length ? new Date(Math.min(...expires) * 1000).toISOString() : null,
        onboarding_mode: input.onboardingMode, connected_by: userId, updated_at: new Date().toISOString(),
    }, { onConflict: 'organisation_id' })
    if (error) throw new Error('Unable to save this WhatsApp connection. A sender can belong to only one organisation.')
}

export async function checkClubWhatsAppReadiness(connection: WhatsAppConnection, inspectCredential = false) {
    if (connection.onboarding_mode !== 'business_app' || !connectionReady(connection)) {
        throw new Error('Connect the customer-owned WhatsApp Business account first.')
    }
    const token = await decryptToken(connection)
    const diagnostics: Array<{ operation: string; method: 'GET'; fields: string; failure: MetaFailure; message: string }> = []
    const read = async (operation: string, path: string, fields: string, credential = token) => {
        try {
            return await metaRequest(path, credential)
        } catch (error) {
            if (error instanceof MetaRequestError || error instanceof MetaSubmissionUnconfirmed) {
                diagnostics.push({ operation, method: 'GET', fields, failure: error.diagnostics, message: error.message })
            }
            return null
        }
    }
    const appId = metaEnvironment('THQ_META_APP_ID')
    const appSecret = metaEnvironment('THQ_META_APP_SECRET')
    const [subject, health, funding, senderHealth, phone, debug] = await Promise.all([
        read('token_subject', 'me?fields=id', 'id'),
        read('account_health', `${connection.waba_id}?fields=health_status`, 'health_status'),
        read('account_funding', `${connection.waba_id}?fields=primary_funding_id`, 'primary_funding_id'),
        read('sender_health', `${connection.phone_number_id}?fields=health_status`, 'health_status'),
        read('sender_identity', `${connection.phone_number_id}?fields=status,is_on_biz_app,platform_type`, 'status,is_on_biz_app,platform_type'),
        inspectCredential ? read('token_permissions', `debug_token?input_token=${encodeURIComponent(token)}`, 'token metadata', `${appId}|${appSecret}`) : Promise.resolve(null),
    ])
    const requiredScopes = ['whatsapp_business_management', 'whatsapp_business_messaging']
    const grantedScopes = requiredScopes.filter(scope => debug?.data?.scopes?.includes(scope))
    let webhookSubscription: 'subscribed' | 'missing' | 'unverified' = 'unverified'
    if (inspectCredential && appId) {
        let cursor = ''
        for (let page = 0; page < 20; page++) {
            const result = await read('webhook_subscription', `${connection.waba_id}/subscribed_apps?limit=100${cursor}`, 'subscribed apps')
            if (!Array.isArray(result?.data) || result.data.some((row: any) =>
                !/^\d+$/.test(String(row?.whatsapp_business_api_data?.id ?? '')))) break
            if (result.data.some((row: any) => String(row.whatsapp_business_api_data.id) === appId)) {
                webhookSubscription = 'subscribed'
                break
            }
            if (!result.paging?.next) { webhookSubscription = 'missing'; break }
            if (!result.paging?.cursors?.after) break
            cursor = '&after=' + encodeURIComponent(result.paging.cursors.after)
        }
    }
    const granularScope = (scope: string) => {
        const targets = (debug?.data?.granular_scopes ?? []).filter((item: { scope?: string }) => item.scope === scope)
            .flatMap((item: { target_ids?: string[] }) => item.target_ids ?? [])
        return !targets.length ? 'not_returned' : targets.includes(connection.waba_id) ? 'matched' : 'not_matched'
    }
    const healthText = (value: unknown) => typeof value === 'string' ? value
        .replace(/https?:\/\/\S+/gi, '[link removed]')
        .replace(/\b[\w.+-]+@[\w.-]+\.[a-z]{2,}\b/gi, '[email removed]')
        .replace(/\b(?:bearer|access[_ -]?token|app[_ -]?secret)\s*[:=]?\s+\S+/gi, '[credential removed]')
        .replace(/\b[A-Za-z0-9_-]{32,}\b/g, '[identifier removed]')
        .replace(/\+?\d[\d ()-]{6,}\d/g, '[number removed]')
        .replace(/\s+/g, ' ').trim().slice(0, 400) || undefined : undefined
    const healthErrors = (record: any) => (Array.isArray(record?.health_status?.entities) ? record.health_status.entities : [])
        .flatMap((entity: any) => (Array.isArray(entity?.errors) ? entity.errors : [])
            .filter((error: any) => Number.isSafeInteger(error?.error_code) && error.error_code > 0)
            .map((error: any) => ({ entity: typeof entity.entity_type === 'string' && /^[A-Z_]{1,30}$/.test(entity.entity_type)
                ? entity.entity_type : 'UNKNOWN', code: error.error_code,
                description: healthText(error.error_description), possibleSolution: healthText(error.possible_solution) }))).slice(0, 20)
    let tasks: string[] = []
    let assignment: 'found' | 'missing' | 'unverified' = 'unverified'
    if (/^\d+$/.test(String(subject?.id ?? ''))) {
        let cursor = ''
        for (let page = 0; page < 20; page++) {
            const result = await read('effective_tasks', `${subject.id}/assigned_whatsapp_business_accounts?fields=id,tasks&limit=100${cursor}`, 'id,tasks')
            if (!Array.isArray(result?.data)) break
            const own = result.data.find((row: { id?: string }) => row.id === connection.waba_id)
            if (own) {
                assignment = 'found'
                tasks = Array.isArray(own.tasks) ? own.tasks.filter((task: unknown) => typeof task === 'string' && /^[A-Z_]{1,40}$/.test(task)) : []
                break
            }
            if (!result.paging?.next) { assignment = 'missing'; break }
            if (!result.paging?.cursors?.after) break
            cursor = '&after=' + encodeURIComponent(result.paging.cursors.after)
        }
    }
    const availability = (value: unknown) =>
        typeof value === 'string' && /^[A-Z_]{1,40}$/.test(value) ? value : 'UNVERIFIED'
    return {
        assignment, tasks, webhookSubscription,
        accountHealth: availability(health?.health_status?.can_send_message),
        senderHealth: availability(senderHealth?.health_status?.can_send_message),
        accountSipCalling: availability(health?.health_status?.can_receive_call_sip),
        senderSipCalling: availability(senderHealth?.health_status?.can_receive_call_sip),
        diagnostics, accountHealthErrors: healthErrors(health), senderHealthErrors: healthErrors(senderHealth),
        coexistence: { isOnBusinessApp: typeof phone?.is_on_biz_app === 'boolean' ? phone.is_on_biz_app : null, platformType: availability(phone?.platform_type) },
        credential: { source: 'customer_connection', valid: debug?.data?.is_valid ?? null, appMatches: debug?.data?.app_id == null ? null : String(debug.data.app_id) === appId,
            grantedScopes, granularManagement: granularScope('whatsapp_business_management'), granularMessaging: granularScope('whatsapp_business_messaging'),
            expiresAtUnix: Number.isSafeInteger(debug?.data?.expires_at) && debug.data.expires_at >= 0 ? debug.data.expires_at : null },
        senderStatus: availability(phone?.status),
        funding: funding?.id === connection.waba_id
            ? (/^[1-9]\d*$/.test(String(funding.primary_funding_id ?? '')) ? 'linked' : 'not_returned')
            : 'unverified',
    }
}

export async function listWhatsAppTemplates(connection: WhatsAppConnection): Promise<WhatsAppTemplate[]> {
    return listMetaUtilityTemplates(connection.waba_id, await decryptToken(connection), false, true)
}

export async function listMetaUtilityTemplates(wabaId: string, token: string, allowDocumentHeader = false, allowQuickReplies = false): Promise<WhatsAppTemplate[]> {
    const templates: WhatsAppTemplate[] = []
    let cursor: string | undefined
    for (let page = 0; page < 20; page += 1) {
        const data = await metaRequest(`${wabaId}/message_templates?fields=id,name,language,status,category,components,parameter_format&limit=100${cursor ? `&after=${encodeURIComponent(cursor)}` : ''}`, token)
        for (const item of data.data ?? []) {
            // Only approved Utility templates enter the service-message composer.
            if (item.status !== 'APPROVED' || item.category !== 'UTILITY' || !Array.isArray(item.components)) continue
            if (item.components.some((c: any) => {
                if (c.type === 'BUTTONS') return !allowQuickReplies || !Array.isArray(c.buttons) || !c.buttons.length ||
                    c.buttons.some((button: { type?: string }) => button.type !== 'QUICK_REPLY')
                return !['HEADER', 'BODY', 'FOOTER'].includes(c.type) ||
                    (c.type === 'HEADER' && c.format !== 'TEXT' && !(allowDocumentHeader && c.format === 'DOCUMENT'))
            })) continue
            templates.push({ name: item.name, language: item.language, category: item.category,
                ...(typeof item.id === 'string' && /^\d{1,32}$/.test(item.id) ? { providerId: item.id } : {}),
                components: item.components.map((c: any) => ({ type: c.type, format: c.format, text: c.text ?? '',
                    ...(c.type === 'BUTTONS' ? { buttons: c.buttons.map((button: { type: string; text: string }) =>
                        ({ type: button.type, text: button.text })) } : {}) })) })
        }
        cursor = data.paging?.next ? data.paging?.cursors?.after : undefined
        if (!cursor) break
        if (page === 19) throw new Error('Too many templates to load. Reduce the active template list before sending.')
    }
    return templates
}

export function templateFields(template: WhatsAppTemplate): { key: string; label: string }[] {
    return template.components.flatMap((component) => Array.from(new Set(
        [...(component.text ?? '').matchAll(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g)].map((match) => match[1]),
    )).map((name) => ({ key: `${component.type.toLowerCase()}:${name}`, label: `${component.type.toLowerCase()} ${name}` })))
}

export function buildWhatsAppTemplate(template: WhatsAppTemplate, parameters: Record<string, string>) {
    const fields = templateFields(template)
    for (const field of fields) {
        if (typeof parameters[field.key] !== 'string' || !parameters[field.key].trim() || parameters[field.key].length > 1024 || /[\r\n\t]/.test(parameters[field.key])) {
            throw new Error(`Enter a single-line value for ${field.label} (maximum 1024 characters).`)
        }
    }
    return {
        name: template.name, language: { code: template.language },
        components: template.components.flatMap((component) => {
            const componentFields = fields.filter((field) => field.key.startsWith(`${component.type.toLowerCase()}:`))
            if (!componentFields.length) return []
            const numbered = componentFields.every((field) => /^\d+$/.test(field.key.split(':')[1]))
            if (numbered) componentFields.sort((a, b) => Number(a.key.split(':')[1]) - Number(b.key.split(':')[1]))
            return [{ type: component.type.toLowerCase(), parameters: componentFields.map((field) => ({
                type: 'text', text: parameters[field.key].trim(),
                ...(numbered ? {} : { parameter_name: field.key.split(':')[1] }),
            })) }]
        }),
    }
}
export function renderWhatsAppTemplate(template: WhatsAppTemplate, parameters: Record<string, string>): string {
    return template.components.map((component) => (component.text ?? '').replace(
        /\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_, name: string) => parameters[`${component.type.toLowerCase()}:${name}`]?.trim() ?? '',
    )).join('\n\n')
}

export async function sendClubWhatsApp(connection: WhatsAppConnection, phone: string, template: WhatsAppTemplate,
    parameters: Record<string, string>, deliveryId: string, buttons: readonly {
        type: string; sub_type: string; index: string; parameters: { type: string; payload: string }[]
    }[] = []) {
    if (!connectionReady(connection)) throw new Error('Reconnect the organisation WhatsApp account before sending.')
    const message = buildWhatsAppTemplate(template, parameters)
    const payload = { messaging_product: 'whatsapp', to: phone.replace(/^\+/, ''), type: 'template',
        template: { ...message, components: [...message.components, ...buttons] }, biz_opaque_callback_data: deliveryId }
    if (channelDryRunEnabled('whatsapp')) {
        return { provider: 'meta' as const, status: 'accepted' as const, providerMessageId: `dry-run-${crypto.randomUUID()}`, providerRequestId: null }
    }
    return sendMetaWhatsApp(connection.phone_number_id, await decryptToken(connection), payload)
}

export async function sendMetaWhatsApp(phoneId: string, token: string, payload: unknown) {
    const result = await metaRequest(`${phoneId}/messages`, token, 'POST', payload)
    const messageId = result?.messages?.[0]?.id
    if (typeof messageId !== 'string' || !messageId.trim()) throw new MetaSubmissionUnconfirmed('invalid_response')
    return { provider: 'meta' as const, status: 'accepted' as const, providerMessageId: messageId, providerRequestId: null }
}
