/// <reference path="./deno.d.ts" />


import {
    encryptToken,
    decryptToken,
    connectionReady,
    resolveWorkspaceWhatsAppSender,
    connectWhatsApp,
    provisionWhatsAppConnection,
    metaConfigured,
    listWhatsAppTemplates,
    checkClubWhatsAppReadiness,
    metaRequest,
    MetaRequestError,
    MetaSubmissionUnconfirmed,
    buildWhatsAppTemplate,
    renderWhatsAppTemplate,
    sendClubWhatsApp,
    type WhatsAppConnection,
    type WhatsAppTemplate,
} from '../../supabase/functions/_shared/clubWhatsApp.ts'

import {
    validMetaSignature,
} from '../../supabase/functions/_shared/metaWebhookSignature.ts'

function assert(value: unknown, message = 'Assertion failed'): asserts value { if (!value) throw new Error(message) }
async function rejects(work: () => Promise<unknown> | unknown, includes?: string) {
    try { await work() } catch (error) {
        if (includes) assert(error instanceof Error && error.message.includes(includes), `Wrong error: ${String(error)}`)
        return
    }
    throw new Error('Expected rejection')
}
function setup() {
    for (const [key, value] of Object.entries({ THQ_META_APP_ID: '123', THQ_META_APP_SECRET: 'test-secret',
        THQ_META_SIGNUP_CONFIG_ID: '456', THQ_META_GRAPH_VERSION: 'v25.0', THQ_META_WEBHOOK_VERIFY_TOKEN: 'verify',
        THQ_WHATSAPP_ENCRYPTION_KEY: btoa(String.fromCharCode(...new Uint8Array(32).fill(9))) })) Deno.env.set(key, value)
    Deno.env.delete('THQ_COMMUNICATIONS_DRY_RUN')
}

Deno.test('selects only the explicitly configured managed or customer workspace sender', () => {
    const managed = { ...connection, onboarding_mode: 'platform' as const }
    const customer = { ...connection, waba_id: '101', phone_number_id: '201' }
    const owner = connection.organisation_id
    assert(resolveWorkspaceWhatsAppSender(owner, managed)?.model === 'managed')
    assert(resolveWorkspaceWhatsAppSender(owner, managed)?.phoneNumberId === managed.phone_number_id)
    assert(resolveWorkspaceWhatsAppSender(owner, customer)?.model === 'customer')
    assert(resolveWorkspaceWhatsAppSender(owner, customer)?.wabaId === '101')
    assert(resolveWorkspaceWhatsAppSender(owner, customer)?.phoneNumberId === '201')
    assert(resolveWorkspaceWhatsAppSender('another-club', customer) === null)
    assert(resolveWorkspaceWhatsAppSender(owner, null) === null)
    assert(resolveWorkspaceWhatsAppSender(owner, { ...managed, waba_id: '1069738962552805' }) === null)
    assert(resolveWorkspaceWhatsAppSender(owner, { ...customer, phone_number_id: '1338033572733418' }) === null)
})

Deno.test('Meta errors retain only typed diagnostics and discard raw provider text', async () => {
    setup()
    const originalFetch = globalThis.fetch
    try {
        globalThis.fetch = async () => Response.json({
            error: { code: 132012, error_subcode: 21, fbtrace_id: 'Synthetic_trace123',
                message: 'RAW_PROVIDER_MESSAGE', error_data: { details: 'https://private.invalid/?signature=private' } },
        }, { status: 400 })
        const error = await metaRequest('123/messages', 'synthetic-token').catch(error => error)
        assert(error instanceof MetaRequestError)
        assert(error.providerHttpStatus === 400)
        assert(JSON.stringify(error.diagnostics) === '{"kind":"http_rejection","http_status":400,"code":132012,"subcode":21,"trace_id":"Synthetic_trace123"}')
        assert(!JSON.stringify(error).includes('signature'))
        assert(!error.message.includes('RAW_PROVIDER_MESSAGE'))

        globalThis.fetch = async () => new Response('not JSON', { status: 502 })
        const gatewayError = await metaRequest('123/messages', 'synthetic-token').catch(error => error)
        assert(gatewayError instanceof MetaRequestError)
        assert(JSON.stringify(gatewayError.diagnostics) === '{"kind":"http_rejection","http_status":502}')
        globalThis.fetch = async () => { throw new DOMException('private request details', 'TimeoutError') }
        const timeout = await metaRequest('123/messages', 'synthetic-token').catch(error => error)
        assert(timeout instanceof MetaSubmissionUnconfirmed && timeout.diagnostics.kind === 'timeout')
        assert(!timeout.message.includes('private request details'))
        globalThis.fetch = async () => new Response('not JSON', { status: 200 })
        const invalid = await metaRequest('123/messages', 'synthetic-token').catch(error => error)
        assert(invalid instanceof MetaSubmissionUnconfirmed && invalid.diagnostics.kind === 'invalid_response')
    } finally {
        globalThis.fetch = originalFetch
    }
})
const connection: WhatsAppConnection = { organisation_id: 'club-a', waba_id: '100', phone_number_id: '200',
    display_phone_number: '+441234567890', verified_name: 'Test Club', token_ciphertext: '',
    token_expires_at: null, onboarding_mode: 'business_app' }
const template: WhatsAppTemplate = { name: 'match_update', language: 'en_GB', category: 'UTILITY',
    components: [{ type: 'BODY', text: 'Match {{2}} for {{1}}.' }, { type: 'FOOTER', text: 'Club updates' }] }

Deno.test('encrypted tokens are randomised and bound to the owning club', async () => {
    setup()
    const encrypted = await encryptToken('private-token', 'club-a')
    assert(!encrypted.includes('private-token'))
    assert(encrypted !== await encryptToken('private-token', 'club-a'))
    assert(await decryptToken({ ...connection, token_ciphertext: encrypted }) === 'private-token')
    await rejects(() => decryptToken({ ...connection, organisation_id: 'club-b', token_ciphertext: encrypted }))
    const [iv, data] = encrypted.split('.')
    const tampered = `${iv}.${btoa(String.fromCharCode(...Uint8Array.from(atob(data), (c, i) => i ? c.charCodeAt(0) : c.charCodeAt(0) ^ 1)))}`
    await rejects(() => decryptToken({ ...connection, token_ciphertext: tampered }))
})
Deno.test('expired tokens and missing platform setup disable direct sends', () => {
    setup()
    assert(connectionReady(connection))
    assert(!connectionReady(null))
    assert(!connectionReady({ ...connection, token_expires_at: '2020-01-01T00:00:00Z' }))
    Deno.env.delete('THQ_META_APP_SECRET')
    assert(!connectionReady(connection))
})
Deno.test('numbered template fields use numeric ordering and render the exact sent text', () => {
    const values = { 'body:1': 'Carlos', 'body:2': 'Sunday' }
    const built = buildWhatsAppTemplate(template, values)
    assert(built.components[0].parameters[0].text === 'Carlos')
    assert(built.components[0].parameters[1].text === 'Sunday')
    assert(renderWhatsAppTemplate(template, values) === 'Match Sunday for Carlos.\n\nClub updates')
})
Deno.test('named parameters preserve Meta parameter_name', () => {
    const named: WhatsAppTemplate = { ...template, components: [{ type: 'BODY', text: 'Hello {{player_name}}' }] }
    const built = buildWhatsAppTemplate(named, { 'body:player_name': 'Alex' })
    assert(built.components[0].parameters[0].parameter_name === 'player_name')
})
Deno.test('blank, multiline, non-string and oversized template values are rejected', async () => {
    for (const invalid of ['', '   ', 'line\nbreak', 'tab\tvalue', 'x'.repeat(1025), 123]) {
        await rejects(() => buildWhatsAppTemplate(template, { 'body:1': invalid as string, 'body:2': 'Sunday' }))
    }
})
Deno.test('only approved text Utility templates are exposed, across pagination', async () => {
    setup()
    const original = globalThis.fetch
    let pages = 0
    globalThis.fetch = async (input) => {
        pages += 1
        if (pages === 2) assert(String(input).includes('after=next'))
        return Response.json({ data: pages === 1 ? [
            { ...template, status: 'APPROVED' }, { ...template, name: 'marketing', category: 'MARKETING', status: 'APPROVED' },
            { ...template, name: 'pending', status: 'PENDING' },
            { ...template, name: 'image', status: 'APPROVED', components: [{ type: 'HEADER', format: 'IMAGE' }] },
            { ...template, name: 'buttons', status: 'APPROVED', components: [{ type: 'BUTTONS' }] },
        ] : [{ ...template, name: 'page_two', status: 'APPROVED' }], paging: pages === 1 ? { next: 'ignored-untrusted-url', cursors: { after: 'next' } } : {} })
    }
    try {
        const encrypted = await encryptToken('private-token', 'club-a')
        const items = await listWhatsAppTemplates({ ...connection, token_ciphertext: encrypted })
        assert(items.map((item) => item.name).join(',') === 'match_update,page_two')
    } finally { globalThis.fetch = original }
})
Deno.test('direct send uses the club phone id, token and template, and only records acceptance', async () => {
    setup()
    const original = globalThis.fetch
    let calls = 0
    globalThis.fetch = async (input, init) => {
        calls += 1
        assert(String(input) === 'https://graph.facebook.com/v25.0/200/messages')
        assert(new Headers(init?.headers).get('Authorization') === 'Bearer private-token')
        const body = JSON.parse(String(init?.body))
        assert(body.type === 'template' && body.to === '447700900001' && body.biz_opaque_callback_data === 'delivery-id')
        assert(body.template.name === 'match_update' && !body.text)
        return Response.json({ messages: [{ id: 'wamid.test' }] })
    }
    try {
        const own = { ...connection, token_ciphertext: await encryptToken('private-token', 'club-a') }
        const result = await sendClubWhatsApp(own, '+447700900001', template, { 'body:1': 'Carlos', 'body:2': 'Sunday' }, 'delivery-id')
        assert(result.status === 'accepted' && result.provider === 'meta' && calls === 1)
        Deno.env.set('THQ_COMMUNICATIONS_DRY_RUN', 'true')
        const testResult = await sendClubWhatsApp(own, '+447700900001', template, { 'body:1': 'Carlos', 'body:2': 'Sunday' }, 'delivery-id')
        assert(testResult.providerMessageId.startsWith('dry-run-') && calls === 1)
    } finally { globalThis.fetch = original; Deno.env.delete('THQ_COMMUNICATIONS_DRY_RUN') }
})
Deno.test('webhook signatures reject modified payloads and different app secrets', async () => {
    const raw = '{"object":"whatsapp_business_account"}'
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode('secret'), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
    const hash = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(raw)))
    const signature = `sha256=${Array.from(hash, (byte) => byte.toString(16).padStart(2, '0')).join('')}`
    assert(await validMetaSignature(raw, signature, 'secret'))
    assert(!await validMetaSignature(raw + ' ', signature, 'secret'))
    assert(!await validMetaSignature(raw, signature, 'other-secret'))
    assert(!await validMetaSignature(raw, null, 'secret'))
})
Deno.test('tenant setup rejects the platform sender before session, database or Meta operations', async () => {
    const unavailableAdmin = new Proxy({}, { get() { throw new Error('Unexpected database access') } })
    const input = { wabaId: '100', phoneNumberId: '1338033572733418' }
    await rejects(() => connectWhatsApp(unavailableAdmin as any, 'club-a', 'user-a',
        { ...input, code: 'code', sessionId: 'session' }), 'reserved for TournamentHQ')
    await rejects(() => provisionWhatsAppConnection(unavailableAdmin as any, 'club-a', 'user-a',
        { ...input, token: 'synthetic', onboardingMode: 'platform' }), 'reserved for TournamentHQ')
})

Deno.test('connection rejects expired sessions before making any Meta request', async () => {
    setup()
    const original = globalThis.fetch
    globalThis.fetch = () => { throw new Error('Meta must not be called') }
    const fakeAdmin = { from: () => {
        const query: any = { delete: () => query, eq: () => query, gt: () => query,
            select: () => query, maybeSingle: () => Promise.resolve({ data: null, error: null }) }
        return query
    } }
    try { await rejects(() => connectWhatsApp(fakeAdmin as any, 'club-a', 'user', { code: 'code', wabaId: '100', phoneNumberId: '200', sessionId: 'expired' }), 'expired') }
    finally { globalThis.fetch = original }
})
Deno.test('connection checks app identity, permissions, account scope and phone ownership', async () => {
    setup()
    const original = globalThis.fetch
    let variant = 'wrong-app'
    let subscribed = false
    const fakeAdmin = { from: () => {
        const query: any = { delete: () => query, eq: () => query, gt: () => query, select: () => query,
            maybeSingle: () => Promise.resolve({ data: { onboarding_mode: 'platform' }, error: null }) }
        return query
    } }
    globalThis.fetch = async (input) => {
        const path = String(input)
        if (path.includes('oauth/access_token')) return Response.json({ access_token: 'business-token' })
        if (path.includes('debug_token')) return Response.json({ data: { is_valid: true,
            app_id: variant === 'wrong-app' ? '999' : '123',
            scopes: variant === 'missing-permission' ? [] : ['whatsapp_business_management', 'whatsapp_business_messaging'],
            granular_scopes: [{ scope: 'whatsapp_business_management', target_ids: [variant === 'wrong-account' ? '999' : '100'] }],
        } })
        if (path.includes('/phone_numbers')) return Response.json({ data: [{ id: '999', platform_type: 'CLOUD_API' }] })
        subscribed = true
        throw new Error('Unexpected external write')
    }
    try {
        for (variant of ['wrong-app', 'missing-permission', 'wrong-account', 'wrong-number']) {
            await rejects(() => connectWhatsApp(fakeAdmin as any, 'club-a', 'user', { code: 'code', wabaId: '100', phoneNumberId: '200', sessionId: 'session' }))
        }
        assert(!subscribed)
    } finally { globalThis.fetch = original }
})

Deno.test('successful connection saves only encrypted credentials and Meta-verified sender details', async () => {
    setup()
    const original = globalThis.fetch
    let saved: any = null
    let otherClub = false
    let subscriptions = 0
    const fakeAdmin = { from: (table: string) => {
        const query: any = { delete: () => query, eq: () => query, gt: () => query, select: () => query,
            maybeSingle: () => Promise.resolve({ data: table === 'whatsapp_onboarding_sessions' ? { onboarding_mode: 'business_app' }
                : otherClub ? { organisation_id: 'club-b' } : null, error: null }),
            upsert: (value: unknown) => { saved = value; return Promise.resolve({ error: null }) },
        }
        return query
    } }
    globalThis.fetch = async (input) => {
        const path = String(input)
        if (path.includes('oauth/access_token')) return Response.json({ access_token: 'private-business-token' })
        if (path.includes('debug_token')) return Response.json({ data: { is_valid: true, app_id: '123',
            scopes: ['whatsapp_business_management', 'whatsapp_business_messaging'],
            granular_scopes: [{ scope: 'whatsapp_business_management', target_ids: ['100'] }],
            expires_at: 2000000000, data_access_expires_at: 1900000000,
        } })
        if (path.includes('/phone_numbers')) return Response.json({ data: [{ id: '200', platform_type: 'CLOUD_API', is_on_biz_app: true, display_phone_number: '+441234567890', verified_name: 'Meta Verified Club' }] })
        if (path.includes('/subscribed_apps')) { subscriptions += 1; return Response.json({ success: true }) }
        throw new Error('Unexpected endpoint')
    }
    const input = { code: 'code', wabaId: '100', phoneNumberId: '200', sessionId: 'session' }
    try {
        await connectWhatsApp(fakeAdmin as any, 'club-a', 'user-a', input)
        assert(saved.organisation_id === 'club-a' && saved.verified_name === 'Meta Verified Club' && saved.connected_by === 'user-a')
        assert(saved.onboarding_mode === 'business_app' && saved.token_expires_at === new Date(1900000000 * 1000).toISOString())
        assert(!JSON.stringify(saved).includes('private-business-token') && subscriptions === 1)
        assert(await decryptToken(saved) === 'private-business-token')
        saved = null
        otherClub = true
        await rejects(() => connectWhatsApp(fakeAdmin as any, 'club-a', 'user-a', input), 'another organisation')
        assert(saved === null && subscriptions === 1)
    } finally { globalThis.fetch = original }
})

Deno.test('owned demo sender can send without enabling customer embedded signup', () => {
    setup()
    Deno.env.delete('THQ_META_SIGNUP_CONFIG_ID')
    try {
        assert(!metaConfigured(), 'customer onboarding must stay unavailable')
        assert(connectionReady(connection), 'owned sender should not depend on signup configuration')
    } finally { setup() }
})

Deno.test('operator provisioning rejects expired tokens before saving or subscribing', async () => {
    setup()
    const original = globalThis.fetch
    let calls = 0
    globalThis.fetch = async () => {
        calls++
        return Response.json({ data: { is_valid: true, app_id: '123',
            scopes: ['whatsapp_business_management', 'whatsapp_business_messaging'], expires_at: 1 } })
    }
    try {
        await rejects(() => provisionWhatsAppConnection({ from: () => { throw new Error('Must not write') } } as any,
            'club-a', 'user-a', { token: 'secret', wabaId: '100', phoneNumberId: '200', onboardingMode: 'platform' }), 'expired')
        assert(calls === 1)
    } finally { globalThis.fetch = original }
})

Deno.test('customer readiness checks effective tasks and funding without provider writes or credential disclosure', async () => {
    setup()
    const original = globalThis.fetch
    const token_ciphertext = await encryptToken('synthetic-token', connection.organisation_id)
    const customer = { ...connection, token_ciphertext }
    const paths: string[] = []
    let subscription: 'subscribed' | 'missing' | 'unverified' = 'subscribed'
    globalThis.fetch = async (input, init) => {
        const url = new URL(String(input))
        assert(init?.method === 'GET')
        if (url.pathname.endsWith('/debug_token')) {
            assert(new Headers(init?.headers).get('Authorization') === 'Bearer 123|test-secret')
            return Response.json({ data: { is_valid: true, app_id: '123', expires_at: 2000000000,
                scopes: ['whatsapp_business_management', 'whatsapp_business_messaging'] } })
        }
        assert(new Headers(init?.headers).get('Authorization') === 'Bearer synthetic-token')
        paths.push(url.pathname)
        if (url.pathname.endsWith('/100/subscribed_apps')) {
            if (subscription === 'unverified') return Response.json({ data: [{}] })
            if (subscription === 'missing') return Response.json({ data: [{ whatsapp_business_api_data: { id: '456' } }] })
            if (!url.searchParams.has('after')) return Response.json({ data: [],
                paging: { next: 'ignored', cursors: { after: 'next-page' } } })
            return Response.json({ data: [{ whatsapp_business_api_data: { id: '123' } }] })
        }
        if (url.pathname.endsWith('/me')) return Response.json({ id: '900' })
        if (url.pathname.endsWith('/assigned_whatsapp_business_accounts')) {
            return Response.json({ data: [{ id: '500', tasks: ['MANAGE'] }, { id: '100', tasks: ['MESSAGING', 'invalid value'] }] })
        }
        if (url.searchParams.get('fields') === 'primary_funding_id') return Response.json({ id: '100', primary_funding_id: '54321' })
        return Response.json({ status: 'CONNECTED', health_status: { can_send_message: 'AVAILABLE' } })
    }
    try {
        const result = await checkClubWhatsAppReadiness(customer)
        assert(result.assignment === 'found' && result.tasks.join(',') === 'MESSAGING')
        assert(result.accountHealth === 'AVAILABLE' && result.senderStatus === 'CONNECTED' && result.funding === 'linked')
        assert(!JSON.stringify(result).includes('54321') && !JSON.stringify(result).includes('synthetic-token'))
        assert(paths.includes('/v25.0/900/assigned_whatsapp_business_accounts'))
        assert(!paths.some(path => path.endsWith('/subscribed_apps')))
        const verified = await checkClubWhatsAppReadiness(customer, true)
        assert(verified.webhookSubscription === 'subscribed')
        assert(verified.credential.valid && verified.credential.expiresAtUnix === 2000000000)
        subscription = 'missing'
        assert((await checkClubWhatsAppReadiness(customer, true)).webhookSubscription === 'missing')
        subscription = 'unverified'
        assert((await checkClubWhatsAppReadiness(customer, true)).webhookSubscription === 'unverified')
        await rejects(() => checkClubWhatsAppReadiness({ ...customer, onboarding_mode: 'platform' }), 'customer-owned')
    } finally { globalThis.fetch = original }
})
