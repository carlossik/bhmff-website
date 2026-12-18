import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'
import { createClient } from '@supabase/supabase-js'
import ts from 'typescript'
import { assertInvitationStatus, safeInvitationDiagnostic } from './invitation-diagnostics.mjs'

const api = 'http://127.0.0.1:54321'
const owner = 'release-auth-owner@example.invalid'
const recipient = 'release-invited@example.invalid'
const organisation = 'f2000000-0000-4000-8000-000000000010'
const portal = 'https://portal.example.invalid'
const club = 'f2000000-0000-4000-8000-000000000020'
const otherOrganisation = 'f2000000-0000-4000-8000-000000000011'
const password = 'CI-only-passphrase-2026!'

test('real disposable Auth and database with captured invitation delivery', { timeout: 120_000 }, async () => {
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
    const sql = input => execFileSync('docker', ['exec', '-i', 'supabase_db_bhmff-phase1-react', 'psql', '-Xq',
        '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-At'], { input, encoding: 'utf8' }).trim()
    const selection = 'id, name, status, organisation_type, delegated_admin_title'
    const readOrganisation = () => admin.from('organisations').select(selection).eq('id', organisation).single()
    const baselineRead = await readOrganisation()
    if (baselineRead.error) {
        const diagnostic = safeInvitationDiagnostic(baselineRead.error)
        console.info('Invitation baseline before CI ACL fixture:', JSON.stringify(diagnostic))
        assert.equal(diagnostic.code, '42501', 'Unexpected failure reading the synthetic organisation')
    } else {
        console.info('Invitation baseline before CI ACL fixture: service_role organisation read already allowed')
    }
    sql(await readFile(new URL('./tournament_invitation_acl.sql', import.meta.url), 'utf8'))
    const organisationRead = await readOrganisation()
    assert.ok(!organisationRead.error, JSON.stringify(safeInvitationDiagnostic(organisationRead.error)))
    assert.equal(organisationRead.data.organisation_type, 'competition_organiser')
    sql(`
          INSERT INTO public.profiles (id, email, active, role)
          VALUES ('${ownerId}','${owner}',true,'match_official')
          ON CONFLICT (id) DO UPDATE SET email=EXCLUDED.email, active=true;
          INSERT INTO public.organisation_memberships (organisation_id,user_id,active,role)
          VALUES ('${organisation}','${ownerId}',true,'super_admin');`)
    // The deployed Auth trigger creates an inactive profile before the invitation RPC.
    sql(`
        CREATE FUNCTION public.ci_create_inactive_auth_profile() RETURNS trigger
        LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
        BEGIN
            INSERT INTO public.profiles(id, full_name, role, active)
            VALUES (NEW.id, coalesce(NEW.raw_user_meta_data->>'full_name', NEW.email), 'match_official', false)
            ON CONFLICT (id) DO NOTHING;
            RETURN NEW;
        END;
        $$;
        CREATE TRIGGER ci_create_inactive_auth_profile AFTER INSERT ON auth.users
        FOR EACH ROW EXECUTE FUNCTION public.ci_create_inactive_auth_profile();
    `)
    const signIn = await browser.auth.signInWithPassword({ email: owner, password })
    assert.ifError(signIn.error)
    assert.equal(signIn.data.user.id, ownerId)
    const token = signIn.data.session.access_token

    const source = await readFile(new URL('../../supabase/functions/invite-admin-user/index.ts', import.meta.url), 'utf8')
    const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
    let handler
    let failDelivery = true
    const deliveries = []
    const diagnostics = []
    const env = {
        SUPABASE_URL: api,
        SUPABASE_SERVICE_ROLE_KEY: status.SERVICE_ROLE_KEY,
        SUPABASE_ANON_KEY: anonKey,
        TOURNAMENTHQ_APP_URL: portal,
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
        console: { error(label, error) {
            const phase = {
                'User invitation action failed:': 'preparation',
                'Setup email delivery failed:': 'delivery',
                'Setup email tracking failed:': 'tracking',
            }[label] ?? 'unknown'
            diagnostics.push({ phase, ...safeInvitationDiagnostic(error) })
        } },
        Deno: { env: { get: name => env[name] }, serve: fn => { handler = fn } },
        async fetch(url, options) {
            assert.equal(new URL(url).origin, 'https://api.resend.com')
            const mail = JSON.parse(options.body)
            assert.deepEqual(mail.to, [recipient])
            if (deliveries.length === 0) {
                assert.equal(sql(`
                    SELECT count(*)
                    FROM auth.users u
                    JOIN public.organisation_memberships m ON m.user_id = u.id
                    JOIN public.portal_invitations i ON i.organisation_id = m.organisation_id AND i.user_id = m.user_id
                    WHERE u.email = '${recipient}' AND m.organisation_id = '${organisation}'
                      AND m.role = 'delegated_admin' AND m.active
                      AND i.send_count = 0 AND i.last_sent_at IS NULL;
                `), '1', 'Invitation must be pending before delivery')
            }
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
    const { userId } = await assertInvitationStatus(await invite('invite', 'delegated_admin'), 502, diagnostics)
    assert.ok(typeof userId === 'string' && /^[a-f0-9-]{36}$/.test(userId), 'Invitation response did not contain a user UUID')
    assert.equal(deliveries.length, 1, JSON.stringify(diagnostics))
    const savedInvitation = () => JSON.parse(sql(`
        SELECT json_build_object(
            'membershipCount', count(*),
            'role', min(m.role),
            'sendCount', min(i.send_count),
            'sent', bool_or(i.last_sent_at IS NOT NULL)
        )
        FROM public.organisation_memberships m
        LEFT JOIN public.portal_invitations i USING (organisation_id, user_id)
        WHERE m.organisation_id = '${organisation}' AND m.user_id = '${userId}' AND m.active;
    `))
    const pending = { membershipCount: 1, role: 'delegated_admin', sendCount: 0, sent: false }
    assert.deepEqual(savedInvitation(), pending)
    await assertInvitationStatus(await invite('invite', 'super_admin'), 409, diagnostics)
    assert.equal(deliveries.length, 1)
    assert.deepEqual(savedInvitation(), pending)

    failDelivery = false
    await assertInvitationStatus(await invite('resend_setup', 'super_admin'), 200, diagnostics)
    assert.equal(deliveries.length, 2)
    assert.ok(deliveries[1].text.includes('Role: Delegated Administrator'), 'Resend did not use the saved role')
    assert.deepEqual(savedInvitation(), { ...pending, sendCount: 1, sent: true })

    const link = deliveries[1].text.split('\n').find(line => line.startsWith('Set your password: '))
    assert.ok(link, 'Captured recovery link missing')
    const verifyLink = URL.parse(link.slice('Set your password: '.length))
    assert.ok(verifyLink?.origin === api, 'Recovery link did not point to disposable Auth')
    const target = URL.parse(verifyLink.searchParams.get('redirect_to') ?? '')
    assert.ok(target?.origin === portal && target.pathname === '/admin/set-password', 'Recovery redirect was not accepted by Auth')
    assert.equal(target.searchParams.get('organisationId'), organisation)
    const recoveryToken = verifyLink.searchParams.get('token')
    assert.ok(recoveryToken, 'Recovery token missing')
    const invitee = connect(api, anonKey)
    const verified = await invitee.auth.verifyOtp({ token_hash: recoveryToken, type: 'recovery' })
    assert.ok(!verified.error, JSON.stringify(safeInvitationDiagnostic(verified.error)))
    assert.equal(verified.data.user.id, userId)
    const changed = await invitee.auth.updateUser({ password })
    assert.ok(!changed.error, JSON.stringify(safeInvitationDiagnostic(changed.error)))
    const recipientSession = connect(api, anonKey)
    const signedIn = await recipientSession.auth.signInWithPassword({ email: recipient, password })
    assert.ok(!signedIn.error, JSON.stringify(safeInvitationDiagnostic(signedIn.error)))
    assert.equal(signedIn.data.user.id, userId)
    const empty = await recipientSession.rpc('list_my_delegated_assignments', { p_organisation: organisation })
    assert.ifError(empty.error)
    assert.deepEqual(empty.data, [])
    const assignment = await browser.rpc('set_participant_representative_assignment', {
        p_organisation: organisation, p_user: userId, p_club: club, p_assigned: true,
    })
    assert.ifError(assignment.error)
    const ownAssignments = await recipientSession.rpc('list_my_delegated_assignments', { p_organisation: organisation })
    assert.ifError(ownAssignments.error)
    assert.deepEqual(ownAssignments.data, [{ club_id: club, participant_name: 'Assigned participant' }])
    const otherAssignments = await recipientSession.rpc('list_my_delegated_assignments', { p_organisation: otherOrganisation })
    assert.ifError(otherAssignments.error)
    assert.deepEqual(otherAssignments.data, [])
    if (process.env.THQ_DISPOSABLE_ACCEPTANCE === '1') {
        const freshEmail = 'release-worker-invited@example.invalid'
        const endpoint = api + '/functions/v1/invite-admin-user'
        const request = sessionToken => fetch(endpoint, {
            method: 'POST',
            redirect: 'error',
            headers: {
                apikey: anonKey,
                'Content-Type': 'application/json',
                ...(sessionToken && { Authorization: 'Bearer ' + sessionToken }),
            },
            signal: AbortSignal.timeout(15000),
            body: JSON.stringify({
                organisationId: organisation, role: 'delegated_admin',
                email: freshEmail, fullName: 'Worker invitee',
            }),
        })
        await assertInvitationStatus(await request(), 401, [])
        await assertInvitationStatus(await request(signedIn.data.session.access_token), 403, [])
        assert.equal(sql(`SELECT count(*) FROM auth.users WHERE email = '${freshEmail}';`), '0')
        await assertInvitationStatus(await request(token), 200, [])
        assert.equal(sql(`
            SELECT count(*) FROM auth.users u JOIN public.profiles p ON p.id = u.id
            JOIN public.organisation_memberships m ON m.user_id = u.id
            JOIN public.portal_invitations i ON i.user_id = u.id AND i.organisation_id = m.organisation_id
            WHERE u.email = '${freshEmail}' AND p.active AND m.active AND m.role = 'delegated_admin'
              AND m.organisation_id = '${organisation}' AND i.send_count = 1;
        `), '1', 'Worker must persist one active membership and one recorded delivery')
        let captured = false
        for (let attempt = 0; attempt < 20 && !captured; attempt++) {
            const inbox = await fetch('http://127.0.0.1:54324/api/v1/messages', {
                redirect: 'error', signal: AbortSignal.timeout(5000),
            })
            assert.ok(inbox.ok, 'Disposable Mailpit inbox unavailable')
            captured = (await inbox.json()).messages.some(message =>
                message.To?.some(address => address.Address === freshEmail))
            if (!captured) await new Promise(resolve => setTimeout(resolve, 500))
        }
        assert.ok(captured, 'Real worker setup mail was not captured by disposable Mailpit')

        // The reconstructed baseline lacks Data API grants. Keep this fixture
        // separate from RLS checks and explicitly preserve caller restrictions.
        sql('ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;')
        assert.equal(sql(`SELECT count(*) FROM pg_class WHERE relrowsecurity
            AND oid IN ('public.organisations'::regclass, 'public.organisation_memberships'::regclass,
                        'public.profiles'::regclass, 'public.platform_admins'::regclass);`), '4')
        sql('GRANT SELECT ON public.organisations, public.organisation_memberships, public.profiles, public.platform_admins TO authenticated;')
        const { chromium } = await import('playwright')
        const instance = await chromium.launch()
        try {
            const page = await instance.newPage()
            const origin = 'http://127.0.0.1:4173'
            await page.route('**/*', route => {
                const requestOrigin = new URL(route.request().url()).origin
                return [origin, api].includes(requestOrigin) ? route.continue() : route.abort()
            })
            await page.goto(origin + '/admin')
            await page.getByRole('button', { name: 'Reject', exact: true }).click()
            await page.locator('input[type="email"]').fill(recipient)
            await page.locator('input[type="password"]').fill(password)
            await page.getByRole('button', { name: /^sign in$/i }).click()
            await page.getByRole('heading', { name: 'My assignments' }).waitFor()
            await page.getByText('Assigned participant', { exact: true }).waitFor()
            assert.equal(await page.getByRole('heading', { name: 'My assignments' }).count(), 1)

            const financeClub = 'f2000000-0000-4000-8000-000000000030'
            sql(`
                BEGIN;
                SET LOCAL request.jwt.claim.role = 'service_role';
                INSERT INTO public.organisations(id,name,slug,status,organisation_type,subscription_plan,subscription_status)
                VALUES ('${financeClub}','Release Finance Club','release-finance-club','active','club','enterprise','active');
                INSERT INTO public.organisation_memberships(organisation_id,user_id,role,active)
                VALUES ('${financeClub}','${ownerId}','super_admin',true);
                INSERT INTO public.platform_admins(user_id,active) VALUES ('${ownerId}',true);
                COMMIT;
            `)
            assert.equal(sql(`SELECT subscription_plan || ':' || subscription_status FROM public.organisations
                WHERE id='${financeClub}';`), 'enterprise:active', 'Finance fixture needs a billing-authorised club plan')
            const financePage = await instance.newPage()
            await financePage.route('**/*', route => [origin, api].includes(new URL(route.request().url()).origin)
                ? route.continue() : route.abort())
            await financePage.addInitScript(id => {
                if (!localStorage.getItem('tournamenthq-current-organisation')) {
                    localStorage.setItem('tournamenthq-current-organisation', id)
                }
            }, financeClub)
            await financePage.goto(origin + '/admin')
            await financePage.getByRole('button', { name: 'Reject', exact: true }).click()
            await financePage.locator('input[type="email"]').fill(owner)
            await financePage.locator('input[type="password"]').fill(password)
            await financePage.getByRole('button', { name: /^sign in$/i }).click()
            const workspaces = financePage.getByLabel('Active workspace')
            const finance = financePage.getByRole('button', { name: 'Club Finance', exact: true })
            await finance.waitFor()
            assert.equal(await workspaces.inputValue(), financeClub)
            await finance.click()
            await financePage.getByRole('heading', { name: 'Release Finance Club Finance' }).waitFor()
            await workspaces.selectOption('platform')
            await finance.waitFor({ state: 'hidden' })
            await financePage.reload()
            await workspaces.waitFor()
            assert.equal(await workspaces.inputValue(), 'platform')
            await workspaces.selectOption(organisation)
            await financePage.getByText('Competition Administration', { exact: true }).waitFor()
            assert.equal(await finance.count(), 0)
            await workspaces.selectOption(financeClub)
            await finance.waitFor()

            await financePage.setViewportSize({ width: 390, height: 844 })
            await finance.click()
            await financePage.getByRole('heading', { name: 'Release Finance Club Finance' }).waitFor()
            assert.ok(await financePage.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1),
                'The club Finance viewport must not scroll horizontally')

            sql(`
                UPDATE public.organisation_memberships SET role='match_official'
                WHERE organisation_id='${financeClub}' AND user_id='${ownerId}';
            `)
            await financePage.reload()
            await workspaces.waitFor()
            await financePage.getByText('Club Administration', { exact: true }).waitFor()
            assert.equal(await finance.count(), 0, 'Platform role alone must not expose Club Finance navigation')

            sql(`
                UPDATE public.platform_admins SET active=false WHERE user_id='${ownerId}';
                UPDATE public.organisation_memberships SET role='super_admin'
                WHERE organisation_id='${financeClub}' AND user_id='${ownerId}';
            `)
            await financePage.reload()
            await finance.waitFor()
            assert.equal(await financePage.getByLabel('Active workspace').count(), 0)


        } finally {
            await instance.close()
        }
    }

})
