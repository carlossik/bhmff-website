import { readFile } from 'node:fs/promises'
import { runInNewContext } from 'node:vm'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import ts from 'typescript'

const source = await readFile(new URL('../../supabase/functions/invite-admin-user/index.ts', import.meta.url), 'utf8')
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText

function fixture({ actorRole = 'super_admin', organisationType = 'competition_organiser', recipient = null,
    persistedRole = 'delegated_admin', preparationError = null, deliveryStatus = 200, paused = false } = {}) {
    const calls = []
    const env = {
        THQ_INVITATIONS_PAUSED: String(paused),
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
        competitions: { id: 'competition' },
        competition_teams: { id: 'team' },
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
                case 'prepare_portal_invitation':
                    if (args.p_competition === '' || args.p_team === '') {
                        return { error: { code: '22P02', message: 'invalid input syntax for type uuid' } }
                    }
                    return { data: persistedRole, error: preparationError }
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

test('club reporter invitation reuses a pending account with blank tournament fields', async () => {
    const settings = { organisationType: 'club', recipient: 'pending-user', persistedRole: 'match_official' }
    const payload = { role: 'match_official', competitionId: '', competitionTeamId: '' }
    const { send, calls } = fixture(settings)
    const response = await send(payload)
    assert.equal(response.status, 200)
    assert.equal((await response.json()).existingUser, true)
    const prepared = calls.find(call => call.method === 'prepare_portal_invitation').args
    assert.equal(prepared.p_user, 'pending-user')
    assert.equal(prepared.p_role, 'match_official')
    assert.equal(prepared.p_competition, null)
    assert.equal(prepared.p_team, null)
    assert.equal(calls.filter(call => call.method === 'createUser').length, 0)
    assert.equal(calls.filter(call => call.method === 'mail').length, 1)

    const duplicate = fixture({ ...settings, preparationError: { code: '23505' } })
    assert.equal((await duplicate.send(payload)).status, 409)
    assert.deepEqual(duplicate.calls.map(call => call.method), ['find_portal_invitee', 'prepare_portal_invitation'])

    const unauthorised = fixture({ ...settings, actorRole: 'competition_manager' })
    assert.equal((await unauthorised.send(payload)).status, 403)
    assert.deepEqual(unauthorised.calls, [])
})

test('tournament reporter invitation still requires and passes its competition and team scope', async () => {
    const competitionId = '00000000-0000-4000-8000-000000000001'
    const competitionTeamId = '00000000-0000-4000-8000-000000000002'
    const { send, calls } = fixture({ recipient: 'existing', persistedRole: 'match_official' })
    assert.equal((await send({ role: 'match_official', competitionId: '', competitionTeamId: '' })).status, 400)
    assert.deepEqual(calls, [])
    assert.equal((await send({ role: 'match_official', competitionId, competitionTeamId })).status, 200)
    const prepared = calls.find(call => call.method === 'prepare_portal_invitation').args
    assert.equal(prepared.p_competition, competitionId)
    assert.equal(prepared.p_team, competitionTeamId)
})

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

    assert.equal(first.calls.find(call => call.method === 'createUser').args.app_metadata.thq_pending_invitation_organisation, 'org')
    const retry = fixture({ recipient: 'new-user' })
    assert.equal((await retry.send({ action: 'resend_setup', role: 'super_admin' })).status, 200)
    assert.equal(retry.calls.find(call => call.method === 'prepare_portal_invitation').args.p_role, null)
    assert.match(retry.calls.find(call => call.method === 'mail').args.text, /Role: School Coordinator/)
    assert.deepEqual(retry.calls.map(call => call.method), [
        'find_portal_invitee', 'prepare_portal_invitation', 'generateLink', 'mail', 'record_portal_invitation_delivery',
    ])
})

test('disposable invitation ACL restores only the server-side reads needed before delivery', async () => {
    const { PGlite } = await import('@electric-sql/pglite')
    const db = new PGlite()
    try {
        await db.exec(`
            CREATE ROLE service_role BYPASSRLS;
            CREATE ROLE authenticated;
            CREATE ROLE anon;
            CREATE TABLE public.organisations (id uuid, name text, status text, organisation_type text, delegated_admin_title text);
            CREATE TABLE public.profiles (id uuid, active boolean, email text);
            CREATE TABLE public.organisation_memberships (id uuid, role text, active boolean, organisation_id uuid, user_id uuid);
            CREATE TABLE public.communication_settings (organisation_id uuid, sender_name text, reply_to_email text);
            ALTER TABLE public.organisations ENABLE ROW LEVEL SECURITY;
            SET ROLE service_role;
        `)
        const organisationRead = 'SELECT id, name, status, organisation_type, delegated_admin_title FROM public.organisations'
        await assert.rejects(db.query(organisationRead), { code: '42501' })
        await db.exec('RESET ROLE')
        await db.exec(await readFile(new URL('../security/tournament_invitation_acl.sql', import.meta.url), 'utf8'))
        await db.exec('SET ROLE service_role')
        await db.query(organisationRead)
        await db.query('SELECT id, active FROM public.profiles')
        await db.query('SELECT id, role, active FROM public.organisation_memberships WHERE organisation_id IS NOT NULL AND user_id IS NOT NULL')
        await db.query('SELECT sender_name, reply_to_email FROM public.communication_settings WHERE organisation_id IS NOT NULL')
        await assert.rejects(db.query('SELECT email FROM public.profiles'), { code: '42501' })
        for (const role of ['authenticated', 'anon']) {
            await db.exec('RESET ROLE; SET ROLE ' + role)
            await assert.rejects(db.query(organisationRead), { code: '42501' })
        }
    } finally {
        await db.close()
    }
})

test('failed HTTP assertions keep the SQLSTATE and safe message without exposing recovery material', async () => {
    const { assertInvitationStatus, safeInvitationDiagnostic } = await import('../security/invitation-diagnostics.mjs')
    const secret = 'https://example.invalid/admin/set-password?token=DO_NOT_LOG'
    const diagnostics = [
        safeInvitationDiagnostic({ code: '42501', message: 'permission denied for table organisations', details: secret }),
        safeInvitationDiagnostic({ message: secret, code: 'DO_NOT_LOG' }),
        safeInvitationDiagnostic({ message: 'Resend could not send the branded invitation email (503): ' + secret }),
    ]
    await assert.rejects(
        assertInvitationStatus(Response.json({ error: secret, recoveryLink: secret }, { status: 400 }), 502, diagnostics),
        error => /42501/.test(error.message)
            && /permission denied for table organisations/.test(error.message)
            && /redacted error message/.test(error.message)
            && /503/.test(error.message)
            && !/DO_NOT_LOG/.test(error.message),
    )
})


test('the operational pause responds before writing anything', async () => {
    const { send, calls } = fixture({ paused: true })
    const result = await send()
    assert.equal(result.status, 503)
    assert.equal((await result.json()).code, 'THQ_INVITATIONS_PAUSED')
    assert.deepEqual(calls, [])
})

test('club operations managers and match officials use the existing membership and setup workflow', async () => {
    for (const role of ['competition_manager', 'match_official']) {
        const { send, calls } = fixture({ organisationType: 'club', persistedRole: role })
        assert.equal((await send({ role })).status, 200)
        const prepared = calls.find(call => call.method === 'prepare_portal_invitation')
        assert.equal(prepared.args.p_role, role)
        assert.equal(prepared.args.p_team, null)
        assert.equal(calls.filter(call => call.method === 'mail').length, 1)
    }
})
