import { readFile } from 'node:fs/promises'
import { runInNewContext } from 'node:vm'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import ts from 'typescript'

const source = await readFile(new URL('../../supabase/functions/invite-admin-user/index.ts', import.meta.url), 'utf8')
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText

function fixture({ actorRole = 'super_admin', organisationType = 'competition_organiser', recipient = null,
    persistedRole = 'delegated_admin', preparationError = null, deliveryStatus = 200 } = {}) {
    const calls = []
    const env = {
        SUPABASE_URL: 'https://supabase.example.test',
        SUPABASE_SERVICE_ROLE_KEY: 'fake-service-key',
        SUPABASE_ANON_KEY: 'fake-anon-key',
        TOURNAMENTHQ_APP_URL: 'https://portal.example.test',
        RESEND_API_KEY: 'fake-mail-key',
        THQ_EMAIL_FROM: 'setup@example.test',
    }
    const rows = {
        organisations: { id: 'org', name: 'Synthetic organisation', status: 'active', organisation_type: organisationType, delegated_admin_title: 'School Coordinator' },
        profiles: { active: true },
        organisation_memberships: { active: true, role: actorRole },
        communication_settings: null,
    }
    let handler
    const client = {
        from(table) {
            assert.ok(Object.hasOwn(rows, table))
            return { select() { return this }, eq() { return this }, async maybeSingle() { return { data: rows[table] } } }
        },
        async rpc(method, args) {
            calls.push({ method, args })
            switch (method) {
                case 'find_portal_invitee': return { data: recipient }
                case 'prepare_portal_invitation': return { data: persistedRole, error: preparationError }
                case 'record_portal_invitation_delivery': return {}
                default: throw Error('Unexpected RPC')
            }
        },
        auth: {
            async getUser() { return { data: { user: { id: 'actor' } } } },
            admin: {
                async createUser(args) {
                    calls.push({ method: 'createUser', args })
                    return { data: { user: { id: 'new-user' } } }
                },
                async generateLink(args) {
                    calls.push({ method: 'generateLink', args })
                    return { data: { properties: { action_link: 'https://auth.example.test/link' } } }
                },
            },
        },
    }
    runInNewContext(compiled, {
        exports: {},
        require(name) {
            assert.equal(name, 'npm:@supabase/supabase-js@2')
            return { createClient: () => client }
        },
        Response, URL, URLSearchParams,
        console: { error() {} },
        Deno: { env: { get: key => env[key] }, serve: fn => { handler = fn } },
        async fetch(_url, options) {
            calls.push({ method: 'mail', args: JSON.parse(options.body) })
            return new Response('', { status: deliveryStatus })
        },
    })
    return {
        calls,
        send(overrides) {
            return handler(new Request('https://supabase.example.test/invite-admin-user', {
                method: 'POST',
                headers: { Authorization: 'Bearer fake-token' },
                body: JSON.stringify({
                    organisationId: 'org', role: 'delegated_admin', email: 'delegate@example.test',
                    fullName: 'Synthetic Delegate', ...overrides,
                }),
            }))
        },
    }
}

test('unauthorised, Club Management and foreign redirect requests have no invitation side effects', async () => {
    for (const [settings, overrides, status] of [
        [{ actorRole: 'delegated_admin' }, {}, 403],
        [{ organisationType: 'club' }, {}, 403],
        [{}, { redirectUrl: 'http://localhost:4173/admin/set-password' }, 400],
    ]) {
        const { send, calls } = fixture(settings)
        assert.equal((await send(overrides)).status, status)
        assert.deepEqual(calls, [])
    }
})

test('duplicate or rejected preparation sends no setup link', async () => {
    const { send, calls } = fixture({ recipient: 'existing', preparationError: { code: '23505' } })
    assert.equal((await send()).status, 409)
    assert.deepEqual(calls.map(call => call.method), ['find_portal_invitee', 'prepare_portal_invitation'])
})

test('provider failure leaves preparation in place and resend uses the persisted role', async () => {
    const first = fixture({ deliveryStatus: 503 })
    const failed = await first.send()
    assert.equal(failed.status, 502)
    assert.match((await failed.json()).error, /access is saved/)
    assert.deepEqual(first.calls.map(call => call.method), [
        'find_portal_invitee', 'createUser', 'prepare_portal_invitation', 'generateLink', 'mail',
    ])

    const retry = fixture({ recipient: 'new-user' })
    assert.equal((await retry.send({ action: 'resend_setup', role: 'super_admin' })).status, 200)
    assert.equal(retry.calls.find(call => call.method === 'prepare_portal_invitation').args.p_role, null)
    assert.match(retry.calls.find(call => call.method === 'mail').args.text, /Role: School Coordinator/)
    assert.deepEqual(retry.calls.map(call => call.method), [
        'find_portal_invitee', 'prepare_portal_invitation', 'generateLink', 'mail', 'record_portal_invitation_delivery',
    ])
})
