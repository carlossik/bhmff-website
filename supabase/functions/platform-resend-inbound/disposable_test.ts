import { createClient } from 'npm:@supabase/supabase-js@2'
import { Webhook } from 'npm:svix@^1'
import { receiveResendEmail, testMailbox } from './handler.ts'

const api = Deno.env.get('THQ_INBOUND_TEST_API')
const key = Deno.env.get('THQ_INBOUND_TEST_KEY')
const anonKey = Deno.env.get('THQ_INBOUND_TEST_ANON_KEY')
const password = Deno.env.get('THQ_INBOUND_TEST_PASSWORD')
const fixture = 'ef000000-0000-4000-8000-000000000001'
Deno.test({
    name: 'signed synthetic inbound persists once in disposable Supabase ',
    ignore: !api || !key || !anonKey || !password,
    async fn() {
        if (!api || !key || !anonKey || !password || !['http://127.0.0.1:56321', 'http://127.0.0.1:54321'].includes(api)) {
            throw new Error('Only the disposable Supabase URL is allowed')
        }
        const token = '0123456789abcdef0123456789abcdef'
        const secret = 'whsec_' + btoa('synthetic-test-signature-key')
        const config = {
            SUPABASE_URL: api,
            SUPABASE_ANON_KEY: anonKey,
            SUPABASE_SERVICE_ROLE_KEY: key,
            PLATFORM_CUSTOMER_RESEND_INBOUND_ENABLED: 'true',
            PLATFORM_CUSTOMER_RESEND_INBOUND_ALLOWED_SENDERS: 'inbound-fixture@example.invalid',
            PLATFORM_CUSTOMER_RESEND_INBOUND_SUBJECT_TOKEN: token,
            PLATFORM_CUSTOMER_RESEND_INBOUND_WEBHOOK_SECRET: secret,
            PLATFORM_CUSTOMER_RESEND_INBOUND_API_KEY: 'synthetic-provider-key',
            PLATFORM_CUSTOMER_RESEND_INBOUND_ADDRESS: testMailbox,
            PLATFORM_CUSTOMER_RESEND_INBOUND_PDF_SHA256: '',
        }
        const previous = new Map(Object.keys(config).map(name => [name, Deno.env.get(name)]))
        const originalFetch = globalThis.fetch
        const serve = Deno.serve
        const admin = createClient(api, key, { auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: originalFetch } })
        const email = {
            id: fixture, email_id: fixture, from: 'inbound-fixture@example.invalid', to: [testMailbox],
            subject: '[THQ pilot ' + token + '] Disposable inbound acceptance', text: 'Synthetic inbound content',
            created_at: new Date().toISOString(), message_id: '<disposable-inbound@example.invalid>',
        }
        try {
            for (const [name, value] of Object.entries(config)) Deno.env.set(name, value)
            globalThis.fetch = async input => {
                if (String(input) !== 'https://api.resend.com/emails/receiving/' + fixture) {
                    throw new Error('Unexpected provider request')
                }
                return Response.json(email)
            }
            const call = async (data: Record<string, unknown>, id: string, expected: string) => {
                const timestamp = new Date()
                const payload = JSON.stringify({ type: 'email.received', data })
                const headers = {
                    'svix-id': id,
                    'svix-timestamp': String(Math.floor(timestamp.getTime() / 1000)),
                    'svix-signature': new Webhook(secret).sign(id, timestamp, payload),
                }
                const response = await receiveResendEmail(new Request(api, { method: 'POST', headers, body: payload }), () => admin)
                const body = await response.json()
                if (response.status !== 200 || body.outcome !== expected) throw new Error('Expected ' + expected + '; received ' + response.status + ' ' + body.outcome)
            }
            await call({ ...email, to: ['another-club@example.invalid'] }, 'wrong-receiver', 'filtered_recipient')
            await call(email, 'valid-receiver', 'ingested')
            await call(email, 'replay-receiver', 'duplicate')
            const { data, error } = await admin.from('platform_inbound_email').select('subject,body_text').eq('provider_id', fixture).single()
            if (error || data.subject !== 'Disposable inbound acceptance' || data.body_text !== email.text) throw new Error('Unexpected stored inbound email')

            globalThis.fetch = originalFetch
            Deno.env.set('PLATFORM_CUSTOMER_RESEND_INBOUND_ENABLED', 'false')
            const disabled = await receiveResendEmail(new Request(api, { method: 'POST', body: '{}' }), () => admin)
            if (disabled.status !== 503) throw new Error('Receiving must stay disabled')

            let portal: ((request: Request) => Response | Promise<Response>) | undefined
            Deno.serve = ((handler: typeof portal) => { portal = handler }) as typeof Deno.serve
            await import('../platform-customer-communications/index.ts')
            if (!portal) throw new Error('Platform inbox handler was not registered')
            async function session(email: string) {
                const browser = createClient(api!, anonKey!, { auth: { persistSession: false, autoRefreshToken: false } })
                const { data, error } = await browser.auth.signInWithPassword({ email, password: password! })
                if (error || !data.session) throw new Error('Synthetic Auth sign-in failed')
                return data.session.access_token
            }
            async function inboxAction(token: string, action: string) {
                return await portal!(new Request(api!, {
                    method: 'POST',
                    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
                    body: JSON.stringify({ action, email_id: fixture }),
                }))
            }
            const staff = await session('support.engineer@example.invalid')
            const club = await session('support.academy@example.invalid')
            const list = await inboxAction(staff, 'inbound_emails')
            const payload = await list.json()
            if (!list.ok || !payload.records.some((row: { provider_id: string }) => row.provider_id === fixture)) {
                throw new Error('Stored inbound email is absent while receiving is disabled')
            }
            const opened = await inboxAction(staff, 'open_inbound_email')
            if (!opened.ok || (await opened.json()).email.body_text !== email.text) throw new Error('Stored email could not be opened')
            if ((await inboxAction(club, 'inbound_emails')).status !== 403) throw new Error('Club account could read the platform inbox')
            const { data: identity, error: identityError } = await admin.auth.getUser(staff)
            if (identityError || !identity.user) throw new Error('Synthetic staff identity is unavailable')
            const profile = identity.user.id
            const { error: profileError } = await admin.from('profiles').update({ active: false }).eq('id', profile)
            if (profileError) throw new Error('Synthetic profile could not be disabled')
            try {
                if ((await inboxAction(staff, 'inbound_emails')).status !== 403) throw new Error('Inactive profile could read archived mail')
            } finally {
                const { error: restoreError } = await admin.from('profiles').update({ active: true }).eq('id', profile)
                if (restoreError) throw new Error('Synthetic staff profile could not be restored')
            }

        } finally {
            Deno.serve = serve
            globalThis.fetch = originalFetch
            for (const [name, value] of previous) {
                if (value === undefined) Deno.env.delete(name)
                else Deno.env.set(name, value)
            }
        }
    },
})
