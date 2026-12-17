import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'
import { createClient } from '@supabase/supabase-js'
import { chromium } from 'playwright'
import ts from 'typescript'

const api = 'http://127.0.0.1:54321'
const origin = 'http://127.0.0.1:4173'
const path = '/functions/v1/platform-customer-communications'
const adminEmail = 'communications-admin@example.invalid'
const prospect = 'communications-prospect@example.invalid'
const password = 'CI-only-communications-2026!'
const pdf = Buffer.from('%PDF-1.7\n%%EOF')
const providerId = 'synthetic-provider-id'
const phone = '+447700900123'
const template = 'thq_document_delivery:en'
const metaPhone = '10001112222'
const metaWaba = '20001112222'
const twilioAccount = 'AC' + '1'.repeat(32)
const platformUrl = 'https://platform.example.invalid' + path

const body = { type: 'BODY', text: 'Hello {{1}}' }
const documentHeader = { type: 'HEADER', format: 'DOCUMENT' }
const entry = (name, components = [body], overrides = {}) => ({
    name, language: 'en', category: 'UTILITY', status: 'APPROVED', components, ...overrides,
})
const platformInventory = [
    entry('fixture_update'),
    entry('thq_customer_welcome'),
    entry('thq_document_delivery', [documentHeader, body]),
    entry('thq_information_request', [body], { status: 'PENDING' }),
    entry('thq_onboarding_update', [body], { category: 'MARKETING' }),
    entry('thq_support_update', [{ ...body, text: 'Hello {{2}}' }]),
    entry('thq_demo_confirmation', [documentHeader, body]),
    entry('thq_document_delivery', [body], { language: 'en_US' }),
]

test('platform WhatsApp lists and resolves only approved compatible platform templates', async () => {
    const env = {
        PLATFORM_CUSTOMER_META_WABA_ID: metaWaba, PLATFORM_CUSTOMER_META_PHONE_NUMBER_ID: metaPhone,
        PLATFORM_CUSTOMER_META_ACCESS_TOKEN: 'synthetic-token', THQ_META_GRAPH_VERSION: 'v23.0',
    }
    const fetchTemplates = async input => {
        assert.equal(new URL(input).pathname, '/v23.0/' + metaWaba + '/message_templates')
        return Response.json({ data: platformInventory })
    }
    const modules = new Map()
    function load(file) {
        if (modules.has(file)) return modules.get(file)
        const exports = {}
        modules.set(file, exports)
        const require = specifier => specifier.startsWith('npm:') ? {} : load(resolve(dirname(file), specifier))
        const source = ts.transpileModule(readFileSync(file, 'utf8'), {
            compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
        }).outputText
        runInNewContext(source, {
            exports, require, TextEncoder, AbortSignal, fetch: fetchTemplates, Deno: { env: { get: key => env[key] } },
        }, { filename: file })
        return exports
    }
    const { approvedTemplates, resolveWhatsAppTemplate } = load(resolve('supabase/functions/platform-customer-communications/transport.ts'))
    assert.deepEqual(Array.from(await approvedTemplates(), item => item.key), ['thq_customer_welcome:en', template])
    assert.equal((await resolveWhatsAppTemplate(template, true)).name, 'thq_document_delivery')
    for (const [key, attachment] of [['fixture_update:en', false], [template, false], ['thq_customer_welcome:en', true]]) {
        await assert.rejects(resolveWhatsAppTemplate(key, attachment), { status: 400 })
    }
})

test('disposable platform communications with real Auth, database and captured email', { timeout: 120000 }, async () => {
    assert.equal(process.env.GITHUB_ACTIONS, 'true')
    assert.equal(process.env.RUNNER_OS, 'Linux')
    const config = JSON.parse(execFileSync('npx', ['--no-install', 'supabase', 'status', '-o', 'json'], {
        encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
    }))
    assert.equal(config.API_URL, api)
    const anon = config.ANON_KEY || config.PUBLISHABLE_KEY
    assert.ok(anon && config.SERVICE_ROLE_KEY)
    const deliveries = []
    const providerLogs = []
    let rejectMeta = false
    const sandboxFetch = async (input, options) => {
        const url = new URL(input instanceof Request ? input.url : input)
        if (url.href === 'https://api.resend.com/emails') {
            const message = JSON.parse(options.body)
            assert.deepEqual(message.to, [prospect])
            deliveries.push({ message, headers: options.headers })
            return Promise.resolve(Response.json({ id: providerId }))
        }
        if (url.origin === 'https://graph.facebook.com') {
            assert.equal(options.headers.Authorization, 'Bearer synthetic-meta-platform-token')
            if (url.pathname === '/v23.0/' + metaWaba + '/message_templates') return Promise.resolve(Response.json({
                data: platformInventory,
            }))
            assert.equal(url.pathname, '/v23.0/' + metaPhone + '/messages')
            const payload = JSON.parse(options.body)
            assert.equal(payload.to, phone.slice(1))
            if (payload.type === 'text') {
                deliveries.push({ meta: payload })
                return Response.json({ messages: [{ id: 'wamid.synthetic-reply' }] })
            }
            const documentLink = payload.template.components[0].parameters[0].document.link
            // Simulate Meta fetching the attachment before acknowledging submission.
            const download = await handler(new Request(documentLink))
            assert.equal(download.status, 200)
            assert.equal(download.headers.get('content-type'), 'application/pdf')
            assert.deepEqual(Buffer.from(await download.arrayBuffer()), pdf)
            const header = await handler(new Request(documentLink, { method: 'HEAD' }))
            assert.equal(header.status, 200)
            assert.equal(header.headers.get('content-type'), 'application/pdf')
            assert.equal(header.headers.get('content-length'), String(pdf.length))
            assert.equal(await header.text(), '')
            assert.equal((await handler(new Request(documentLink + '0', { method: 'HEAD' }))).status, 404)
            if (rejectMeta) return Promise.resolve(Response.json({
                error: { code: 132012, error_subcode: 1234, fbtrace_id: 'Synthetic_trace123',
                    message: 'PRIVATE_PROVIDER_ERROR', error_data: { details: payload.template.components[0].parameters[0].document.link } },
            }, { status: 400 }))
            deliveries.push({ meta: payload })
            return Promise.resolve(Response.json({ messages: [{ id: 'wamid.synthetic' }] }))
        }
        if (url.origin === 'https://api.twilio.com') {
            assert.equal(url.pathname, '/2010-04-01/Accounts/' + twilioAccount + '/Messages.json')
            const payload = new URLSearchParams(options.body)
            assert.equal(payload.get('To'), phone)
            const sid = 'SM' + String(deliveries.length).padStart(32, '0')
            deliveries.push({ payload, sid })
            return Promise.resolve(Response.json({ sid }))
        }
        assert.equal(url.origin, api)
        return fetch(input, { ...options, redirect: 'error', signal: AbortSignal.timeout(10000) })
    }
    const client = (url, key, options = {}) => {
        assert.equal(url, api)
        return createClient(api, key, {
            ...options, global: { ...options.global, fetch: sandboxFetch },
            auth: { persistSession: false, autoRefreshToken: false },
        })
    }
    const service = client(api, config.SERVICE_ROLE_KEY)
    const register = async email => {
        const user = await service.auth.admin.createUser({ email, password, email_confirm: true })
        assert.ifError(user.error)
        const browser = client(api, anon)
        const signIn = await browser.auth.signInWithPassword({ email, password })
        assert.ifError(signIn.error)
        return { id: user.data.user.id, token: signIn.data.session.access_token, browser }
    }
    const operator = await register(adminEmail)
    const outsider = await register('communications-outsider@example.invalid')
    const inactive = await register('communications-inactive@example.invalid')
    const sql = input => execFileSync('docker', ['exec', '-i', 'supabase_db_bhmff-phase1-react', 'psql',
        '-Xq', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-At'], { input, encoding: 'utf8' })
    for (const user of [operator, outsider, inactive]) assert.match(user.id, /^[a-f0-9-]{36}$/)
    sql(`
        insert into public.platform_admins(user_id,active) values ('${operator.id}',true), ('${inactive.id}',false);
        insert into public.profiles(id,email,active,role)
        values ('${operator.id}','${adminEmail}',true,'match_official')
        on conflict (id) do update set active=true;
    `)

    const fixtureClubA = crypto.randomUUID()
    const fixtureClubB = crypto.randomUUID()
    sql(`
        -- Match the verified production service-role reads used by provider_status.
        grant select on public.communication_settings, public.organisation_whatsapp_connections to service_role;
        insert into public.organisations(id,name,slug,status,organisation_type) values
            ('${fixtureClubA}','Communications club A','communications-security-club-a','active','club'),
            ('${fixtureClubB}','Communications club B','communications-security-club-b','active','club');
        insert into public.profiles(id,email,active,role)
        values ('${outsider.id}','communications-outsider@example.invalid',true,'super_admin')
        on conflict (id) do update set active=true;
        insert into public.organisation_memberships(organisation_id,user_id,role,active)
        values ('${fixtureClubA}','${outsider.id}','super_admin',true);
    `)
    const tenantStatus = (sessionToken, organisationId) => fetch(api + '/functions/v1/communications', {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000),
        headers: { apikey: anon, Authorization: 'Bearer ' + sessionToken, 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'provider_status', organisationId }),
    })
    assert.equal((await tenantStatus(operator.token, fixtureClubA)).status, 403)
    assert.equal((await tenantStatus(outsider.token, fixtureClubB)).status, 403)
    const clubAccess = await tenantStatus(outsider.token, fixtureClubA)
    if (clubAccess.status !== 200) {
        const detail = (await clubAccess.json().catch(() => null))?.error
        const safeDetail = typeof detail === 'string' && /^(permission denied for (?:table|schema) [a-z_]+|Unable to (?:verify communications access|read the organisation WhatsApp connection)\.)$/.test(detail)
            ? detail : 'response redacted'
        assert.equal(clubAccess.status, 200, safeDetail)
    }
    sql(`update public.organisation_memberships set active=false
          where organisation_id='${fixtureClubA}' and user_id='${outsider.id}';`)
    assert.equal((await tenantStatus(outsider.token, fixtureClubA)).status, 403)

    let handler
    const env = {
        SUPABASE_URL: api, SUPABASE_ANON_KEY: anon, SUPABASE_SERVICE_ROLE_KEY: config.SERVICE_ROLE_KEY,
        PLATFORM_CUSTOMER_RESEND_API_KEY: 'synthetic-no-network', PLATFORM_CUSTOMER_FROM_EMAIL: 'ci@example.invalid',
        PLATFORM_CUSTOMER_TWILIO_ACCOUNT_SID: twilioAccount, PLATFORM_CUSTOMER_TWILIO_AUTH_TOKEN: 'synthetic-twilio-token',
        PLATFORM_CUSTOMER_TWILIO_SMS_FROM: '+447700900100', PLATFORM_CUSTOMER_SMS_PROVIDER: 'twilio',
        PLATFORM_CUSTOMER_META_WABA_ID: metaWaba, PLATFORM_CUSTOMER_META_PHONE_NUMBER_ID: metaPhone,
        PLATFORM_CUSTOMER_META_ACCESS_TOKEN: 'synthetic-meta-platform-token', THQ_META_GRAPH_VERSION: 'v23.0',
        PLATFORM_CUSTOMER_PUBLIC_FUNCTION_URL: platformUrl,
        PLATFORM_CUSTOMER_DOCUMENT_SIGNING_KEY: 'synthetic-document-key-for-tests-only',
    }
    const loaded = new Map()
    function load(file) {
        if (loaded.has(file)) return loaded.get(file)
        const exports = {}
        loaded.set(file, exports)
        const require = specifier => specifier.startsWith('npm:@supabase/')
            ? { createClient: client }
            : specifier === 'npm:svix@^1' ? {} : load(resolve(dirname(file), specifier))
        const source = ts.transpileModule(readFileSync(file, 'utf8'), {
            compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
        }).outputText
        runInNewContext(source, { exports, require, Request, Response, TextDecoder, TextEncoder, AbortSignal, atob, btoa, URL, URLSearchParams, crypto,
            fetch: sandboxFetch, console: { ...console, warn: value => providerLogs.push(value) },
            Deno: { env: { get: key => env[key] }, serve: fn => { handler = fn } } }, { filename: file })
        return exports
    }
    load(resolve('supabase/functions/platform-customer-communications/index.ts'))
    const call = (auth, action, body = {}) => handler(new Request(api + path, {
        method: 'POST', headers: auth ? { Authorization: 'Bearer ' + auth } : {},
        body: JSON.stringify({ action, ...body }),
    }))
    assert.equal((await call(null, 'directory')).status, 401)
    for (const rejected of [outsider, inactive]) {
        assert.equal((await call(rejected.token, 'directory')).status, 403)
        assert.equal((await rejected.browser.from('platform_customer_messages').select('documents')).error?.code, '42501')
    }
    const contact = await call(operator.token, 'add_contact', { name: 'Synthetic prospect', email: prospect, phone })
    assert.equal(contact.status, 201)
    const id = (await contact.json()).contact.id
    const preference = (channel, allowed) => call(operator.token, 'preference', {
        contact_id: id, channel, allowed, evidence: 'Synthetic explicit opt-in',
    })
    assert.equal((await preference('email', true)).status, 200)

    const browser = await chromium.launch()
    try {
        const page = await browser.newPage()
        const composerFailures = []
        await page.route('**/*', async route => {
            const request = route.request()
            const url = new URL(request.url())
            if (url.origin === api && url.pathname === path) {
                const response = await handler(new Request(request.url(), {
                    method: request.method(), headers: await request.allHeaders(), body: request.postData() ?? undefined,
                }))
                if (response.status >= 400) {
                    const body = request.postDataJSON()
                    const detail = await response.clone().json().catch(() => ({}))
                    composerFailures.push({ action: body.action, status: response.status, error: detail.error })
                }
                return route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: await response.text() })
            }
            return [origin, api].includes(url.origin) ? route.continue() : route.abort()
        })
        await page.goto(origin + '/admin')
        await page.getByRole('button', { name: 'Reject', exact: true }).click()
        await page.locator('input[type=email]').fill(adminEmail)
        await page.locator('input[type=password]').fill(password)
        await page.getByRole('button', { name: /^sign in$/i }).click()
        const platformSection = page.getByRole('button', { name: 'Communications', exact: true })
        if ((await platformSection.getAttribute('aria-expanded')) === 'false') await platformSection.click()
        await page.getByRole('button', { name: 'Platform Communications', exact: true }).click()
        const inbox = page.getByRole('region', { name: 'Communications inbox' })
        await inbox.waitFor()
        const conversation = inbox.getByRole('region', { name: 'Selected conversation' })
        await page.getByRole('button', { name: 'New Email', exact: true }).click()
        const composer = page.getByRole('dialog', { name: 'New email', exact: true })
        await composer.getByRole('button', { name: 'Close', exact: true }).waitFor()
        assert.equal(await composer.getByRole('img', { name: 'TournamentHQ' }).count(), 0)
        await composer.getByLabel('To', { exact: true }).fill(prospect)
        await page.getByLabel('Subject', { exact: true }).fill('Synthetic GDPR pack')
        await composer.getByRole('button', { name: 'Cc', exact: true }).click()
        await composer.getByLabel('Cc', { exact: true }).fill('copy@example.invalid')
        await composer.getByRole('button', { name: 'Bcc', exact: true }).click()
        await composer.getByLabel('Bcc', { exact: true }).fill('hidden-copy@example.invalid')
        await page.getByLabel('Message', { exact: true }).fill('Synthetic onboarding')
        await composer.locator('input[type=file]').setInputFiles({ name: 'GDPR.pdf', mimeType: 'application/pdf', buffer: pdf })
        await composer.getByRole('button', { name: 'Discard draft', exact: true }).click()
        await composer.getByRole('button', { name: 'Keep editing', exact: true }).click()
        assert.equal(await composer.getByLabel('To', { exact: true }).inputValue(), prospect)
        await composer.getByRole('button', { name: 'Send email', exact: true }).click()
        try {
            await composer.waitFor({ state: 'hidden', timeout: 12000 })
        } catch (error) {
            const notice = await composer.getByRole('status').allTextContents()
            throw new Error('Individual email did not submit. ' + JSON.stringify({ notice, composerFailures }), { cause: error })
        }
        const snapshot = await (await call(operator.token, 'history', { contact_id: id })).json()
        assert.equal(snapshot.records.length, 1)
        const draft = snapshot.records[0]
        assert.equal(draft.status, 'sent')
        assert.equal(draft.operational_email, true)
        assert.equal(draft.documents, undefined)
        const results = await Promise.all([call(operator.token, 'send', { id: draft.id }), call(operator.token, 'send', { id: draft.id })])
        assert.deepEqual(results.map(result => result.status).sort(), [409, 409])
        assert.equal(deliveries.length, 1)
        assert.equal(deliveries[0].headers['Idempotency-Key'], 'platform-customer/' + draft.id)
        assert.deepEqual(deliveries[0].message.attachments, [{ filename: 'GDPR.pdf', content: pdf.toString('base64') }])
        assert.deepEqual(deliveries[0].message.cc, ['copy@example.invalid'])
        assert.deepEqual(deliveries[0].message.bcc, ['hidden-copy@example.invalid'])
        const afterEmail = await (await call(operator.token, 'directory')).json()
        assert.ok(!afterEmail.contacts.some(contact => ['copy@example.invalid', 'hidden-copy@example.invalid'].includes(contact.email)))
        await page.getByRole('button', { name: 'Refresh', exact: true }).click()
        await inbox.getByRole('button', { name: /Synthetic GDPR pack/ }).click()
        await conversation.getByText('Sent', { exact: true }).waitFor()
        const event = JSON.stringify({
            type: 'email.delivered', created_at: new Date().toISOString(),
            data: { email_id: providerId, tags: { platform_customer_message: draft.id } },
        })
        const webhook = api + path + '?resend=events'
        const timestamp = String(Math.floor(Date.now() / 1000))
        const eventId = 'msg_customer_ci'
        const signingKey = Buffer.from(process.env.THQ_CI_RESEND_SIGNING_KEY ?? '', 'base64')
        assert.equal(signingKey.length, 32, 'Expected an ephemeral webhook signing key')
        const signature = createHmac('sha256', signingKey)
            .update(eventId + '.' + timestamp + '.' + event).digest('base64')
        for (const [signed, status] of [['invalid', 400], [signature, 200], [signature, 200]]) {
            const response = await fetch(webhook, {
                method: 'POST', body: event, redirect: 'error',
                headers: { 'svix-id': eventId, 'svix-timestamp': timestamp, 'svix-signature': 'v1,' + signed },
            })
            assert.equal(response.status, status)
        }
        await page.getByRole('button', { name: 'Refresh', exact: true }).click()
        await conversation.getByText('Delivered', { exact: true }).waitFor()
        const makeDraft = async (channel, extra = {}) => {
            const response = await call(operator.token, 'draft', {
                id: crypto.randomUUID(), contact_id: id, channel, cc: [], subject: 'Synthetic onboarding', body: 'Welcome {{name}}',
                documents: [{ filename: 'GDPR.pdf', content: pdf.toString('base64') }], ...extra,
            })
            assert.equal(response.status, 201, await response.clone().text())
            return (await response.json()).message.id
        }
        const sms = await makeDraft('sms')
        assert.equal((await call(operator.token, 'send', { id: sms })).status, 409)
        assert.equal((await preference('sms', true)).status, 200)
        assert.equal((await call(operator.token, 'send', { id: sms })).status, 200)
        const smsDelivery = deliveries.at(-1)
        const link = smsDelivery.payload.get('Body').split('\n')[1]
        const download = await handler(new Request(link))
        assert.equal(download.status, 200)
        assert.equal(download.headers.get('content-type'), 'application/pdf')
        assert.deepEqual(Buffer.from(await download.arrayBuffer()), pdf)
        assert.equal((await handler(new Request(link + '0'))).status, 404)

        async function twilioWebhook(query, fields, valid = true) {
            const params = new URLSearchParams({ AccountSid: twilioAccount, ...fields })
            const signature = createHmac('sha1', 'synthetic-twilio-token')
                .update(platformUrl + query + [...params.keys()].sort().map(key => key + params.get(key)).join('')).digest('base64')
            return fetch(api + path + query, {
                method: 'POST', body: params, redirect: 'error',
                headers: { 'X-Twilio-Signature': valid ? signature : 'invalid' },
            })
        }
        const callback = '?twilio=status&message=' + sms
        assert.equal((await twilioWebhook(callback, { MessageSid: smsDelivery.sid, MessageStatus: 'delivered' }, false)).status, 403)
        assert.equal((await twilioWebhook(callback, { MessageSid: smsDelivery.sid, MessageStatus: 'delivered' })).status, 200)
        assert.equal((await twilioWebhook(callback, { MessageSid: smsDelivery.sid, MessageStatus: 'sent' })).status, 200)
        const stop = { MessageSid: 'SM' + '9'.repeat(32), From: phone, Body: 'STOP' }
        assert.equal((await twilioWebhook('?twilio=inbound', stop)).status, 200)
        assert.equal((await twilioWebhook('?twilio=inbound', stop)).status, 200)
        assert.equal((await handler(new Request(link))).status, 404)
        assert.equal((await call(operator.token, 'send', { id: await makeDraft('sms') })).status, 409)

        assert.equal((await preference('whatsapp', true)).status, 200)
        const directory = await (await call(operator.token, 'directory')).json()
        assert.deepEqual(Object.keys(directory.approved).sort(), ['thq_customer_welcome:en', template].sort())
        assert.equal((await call(operator.token, 'draft', {
            id: crypto.randomUUID(), contact_id: id, channel: 'whatsapp', cc: [], subject: 'Synthetic fixture',
            provider_template: 'fixture_update:en',
        })).status, 400)
        const whatsapp = await makeDraft('whatsapp', { provider_template: template })
        assert.equal((await call(operator.token, 'send', { id: whatsapp })).status, 200)
        const whatsappDelivery = deliveries.at(-1).meta
        assert.equal(whatsappDelivery.template.name, 'thq_document_delivery')
        assert.equal(whatsappDelivery.template.language.code, 'en')
        assert.equal(whatsappDelivery.template.components[1].parameters[0].text, 'Synthetic prospect')
        assert.match(whatsappDelivery.template.components[0].parameters[0].document.link, /signature=/)
        assert.equal(whatsappDelivery.template.components[0].type, 'header')
        assert.equal(whatsappDelivery.template.components[0].parameters[0].type, 'document')
        const media = await handler(new Request(whatsappDelivery.template.components[0].parameters[0].document.link))
        assert.equal(media.status, 200)
        assert.equal(media.headers.get('content-type'), 'application/pdf')
        assert.deepEqual(Buffer.from(await media.arrayBuffer()), pdf)
        assert.equal((await handler(new Request(whatsappDelivery.template.components[0].parameters[0].document.link + '0'))).status, 404)
        assert.equal(whatsappDelivery.biz_opaque_callback_data, 'platform:' + whatsapp)
        const meta = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ changes: [{
            field: 'messages', value: { metadata: { phone_number_id: metaPhone },
                statuses: [{ id: 'wamid.synthetic', biz_opaque_callback_data: 'platform:' + whatsapp,
                    status: 'delivered', timestamp: String(Math.floor(Date.now() / 1000)) }],
                messages: [{ type: 'text', id: 'wamid.reply-ci', from: phone.slice(1),
                    timestamp: String(Math.floor(Date.now() / 1000)), text: { body: 'Received, thank you' } }],
            },
        }] }] })
        const sha = createHmac('sha256', 'synthetic-meta-app-secret').update(meta).digest('hex')
        for (const [signature, status] of [['invalid', 401], ['sha256=' + sha, 200], ['sha256=' + sha, 200]]) {
            const response = await fetch(api + '/functions/v1/whatsapp-webhook', {
                method: 'POST', body: meta, redirect: 'error', headers: { 'X-Hub-Signature-256': signature },
            })
            assert.equal(response.status, status)
        }
        const latest = await (await call(operator.token, 'history', { contact_id: id })).json()
        assert.equal(latest.records.find(item => item.id === sms).status, 'delivered')
        assert.equal(latest.records.find(item => item.id === whatsapp).status, 'delivered')
        assert.equal(latest.replies.filter(reply => reply.body === 'Received, thank you').length, 1)
        assert.equal(latest.replies.filter(reply => reply.body === 'STOP').length, 1)
        const suppressedPhone = '+447700900198'
        const inspectWhatsAppPermission = async () => {
            const result = await call(operator.token, 'resolve_recipient', { channel: 'whatsapp', address: suppressedPhone })
            assert.equal(result.status, 200)
            return result.json()
        }
        const withoutPermission = await inspectWhatsAppPermission()
        assert.equal(withoutPermission.contact.whatsapp_allowed, false)
        assert.equal(withoutPermission.whatsapp_opted_out, false)
        const optOut = await call(operator.token, 'preference', {
            contact_id: withoutPermission.contact.id, channel: 'whatsapp', allowed: false, evidence: 'Synthetic explicit opt-out',
        })
        assert.equal(optOut.status, 200)
        assert.equal((await inspectWhatsAppPermission()).whatsapp_opted_out, true)
        const readWindow = () => call(operator.token, 'whatsapp_window', { address: phone })
        const openWindow = await readWindow()
        assert.equal(openWindow.status, 200)
        assert.ok(Date.parse((await openWindow.json()).expires_at) > Date.now())
        const draftReply = () => call(operator.token, 'draft', {
            id: crypto.randomUUID(), contact_id: id, channel: 'whatsapp', whatsapp_reply: true,
            cc: [], subject: 'Synthetic free-form reply', body: 'Thanks for confirming.',
        })
        const reply = await draftReply()
        assert.equal(reply.status, 201, await reply.clone().text())
        const replyId = (await reply.json()).message.id
        sql("update public.platform_customer_replies set provider_received_at=now()-interval '25 hours' where provider_id='wamid.reply-ci'")
        assert.equal((await call(operator.token, 'send', { id: replyId })).status, 409)
        assert.equal((await draftReply()).status, 409)
        assert.equal((await (await readWindow()).json()).expires_at, null)
        sql("update public.platform_customer_replies set provider_received_at=now()-interval '1 minute' where provider_id='wamid.reply-ci'")
        assert.equal((await call(operator.token, 'send', { id: replyId })).status, 200)
        assert.equal(deliveries.at(-1).meta.type, 'text')
        assert.equal(deliveries.at(-1).meta.text.body, 'Thanks for confirming.')
        rejectMeta = true
        const rejectedId = await makeDraft('whatsapp', { provider_template: template })
        await call(operator.token, 'send', { id: rejectedId })
        const rejectionHistory = await (await call(operator.token, 'history', { contact_id: id })).json()
        const rejectedMessage = rejectionHistory.records.find(item => item.id === rejectedId)
        assert.equal(rejectedMessage.status, 'failed')
        const diagnostic = { kind: 'http_rejection', http_status: 400, code: 132012, subcode: 1234, trace_id: 'Synthetic_trace123' }
        assert.deepEqual(rejectedMessage.provider_failure, diagnostic)
        assert.deepEqual(providerLogs.map(value => JSON.parse(value)), [{ event: 'platform_whatsapp_provider_rejection', ...diagnostic }])
        assert.equal((await call(outsider.token, 'history', { contact_id: id })).status, 403)
        assert.equal(latest.preferences.filter(change => change.channel === 'sms' && !change.allowed).length, 1)
    } finally {
        await browser.close()
    }
})
