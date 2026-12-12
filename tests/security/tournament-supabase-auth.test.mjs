import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'
import { createClient } from '@supabase/supabase-js'
import ts from 'typescript'

const api = 'http://127.0.0.1:54321'
const owner = 'release-auth-owner@example.invalid'
const recipient = 'release-invited@example.invalid'
const organisation = 'f2000000-0000-4000-8000-000000000010'
const password = 'CI-only-passphrase-2026!'

test('real disposable Auth and database with captured invitation delivery', { timeout: 60_000 }, async () => {
    assert.equal(process.env.GITHUB_ACTIONS, 'true')
    assert.equal(process.env.RUNNER_OS, 'Linux')
    const status = JSON.parse(execFileSync('npx', ['--no-install', 'supabase', 'status', '-o', 'json'],
        { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }))
    assert.equal(status.API_URL, api)
    const anonKey = status.ANON_KEY || status.PUBLISHABLE_KEY
    assert.ok(anonKey && status.SERVICE_ROLE_KEY, 'Disposable CLI keys missing')
    const connect = (url, key) => {
        assert.equal(url, api)
        return createClient(api, key, {
            auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
            global: {
                fetch(input, options) {
                    assert.equal(new URL(input instanceof Request ? input.url : input).origin, api)
                    return fetch(input, { ...options, redirect: 'error', signal: AbortSignal.timeout(10_000) })
                },
            },
        })
    }
    const admin = connect(api, status.SERVICE_ROLE_KEY)
    const browser = connect(api, anonKey)
    const provision = await admin.auth.admin.createUser({ email: owner, password, email_confirm: true })
    assert.ifError(provision.error)
    const ownerId = provision.data.user.id
    assert.match(ownerId, /^[a-f0-9-]{36}$/)
    execFileSync('docker', ['exec', '-i', 'supabase_db_bhmff-phase1-react', 'psql', '-Xq',
        '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1'], {
        input: `
          INSERT INTO public.profiles (id, email, active, role)
          VALUES ('${ownerId}','${owner}',true,'match_official')
          ON CONFLICT (id) DO UPDATE SET email=EXCLUDED.email, active=true;
          INSERT INTO public.organisation_memberships (organisation_id,user_id,active,role)
          VALUES ('${organisation}','${ownerId}',true,'super_admin');`,
    })
    const signIn = await browser.auth.signInWithPassword({ email: owner, password })
    assert.ifError(signIn.error)
    assert.equal(signIn.data.user.id, ownerId)
    const token = signIn.data.session.access_token

    const source = await readFile(new URL('../../supabase/functions/invite-admin-user/index.ts', import.meta.url), 'utf8')
    const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
    let handler
    let failDelivery = true
    const deliveries = []
    const env = {
        SUPABASE_URL: api,
        SUPABASE_SERVICE_ROLE_KEY: status.SERVICE_ROLE_KEY,
        SUPABASE_ANON_KEY: anonKey,
        TOURNAMENTHQ_APP_URL: 'https://portal.example.invalid',
        RESEND_API_KEY: 'fake-ci-provider-key',
        THQ_EMAIL_FROM: 'setup@example.invalid',
    }
    runInNewContext(compiled, {
        exports: {},
        require(name) {
            assert.equal(name, 'npm:@supabase/supabase-js@2')
            return { createClient: connect }
        },
        Response, URL, URLSearchParams,
        console: { error() {} },
        Deno: { env: { get: name => env[name] }, serve: fn => { handler = fn } },
        async fetch(url, options) {
            assert.equal(new URL(url).origin, 'https://api.resend.com')
            const mail = JSON.parse(options.body)
            assert.deepEqual(mail.to, [recipient])
            deliveries.push(mail)
            return new Response('', { status: failDelivery ? 503 : 200 })
        },
    })
    function invite(action, role) {
        return handler(new Request(api + '/functions/v1/invite-admin-user', {
            method: 'POST',
            headers: { Authorization: 'Bearer ' + token },
            body: JSON.stringify({ action, role, email: recipient, organisationId: organisation, fullName: 'CI Invitee' }),
        }))
    }
    const failed = await invite('invite', 'delegated_admin')
    assert.equal(failed.status, 502)
    assert.equal(deliveries.length, 1)
    const { userId } = await failed.json()
    assert.ok(userId)
    assert.equal((await invite('invite', 'super_admin')).status, 409)
    assert.equal(deliveries.length, 1)
    failDelivery = false
    assert.equal((await invite('resend_setup', 'super_admin')).status, 200)
    assert.equal(deliveries.length, 2)
    assert.match(deliveries[1].text, /Role: Delegated Administrator/)

    const link = deliveries[1].text.split('\n').find(line => line.startsWith('Set your password: '))
    assert.ok(link, 'Captured recovery link missing')
    const verifyLink = new URL(link.slice('Set your password: '.length))
    assert.equal(verifyLink.origin, api)
    const invitee = connect(api, anonKey)
    const verified = await invitee.auth.verifyOtp({ token_hash: verifyLink.searchParams.get('token'), type: 'recovery' })
    assert.ifError(verified.error)
    assert.equal(verified.data.user.id, userId)
    const changed = await invitee.auth.updateUser({ password })
    assert.ifError(changed.error)
    const signedIn = await invitee.auth.signInWithPassword({ email: recipient, password })
    assert.ifError(signedIn.error)
    assert.equal(signedIn.data.user.id, userId)
    const ownAssignments = await invitee.rpc('list_my_delegated_assignments', { p_organisation: organisation })
    assert.ifError(ownAssignments.error)
    assert.deepEqual(ownAssignments.data, [])
})
