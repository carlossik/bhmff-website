import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { createClient } from '@supabase/supabase-js'
import { chromium } from 'playwright'
import { createServer } from 'vite'

const url = 'http://127.0.0.1:57321'
const db = 'supabase_db_thq-academy-registration-uat'
const publicKey = process.env.VITE_SUPABASE_ANON_KEY
const adminKey = process.env.THQ_LOCAL_TEST_SERVICE_KEY
if (process.env.VITE_SUPABASE_URL !== url || !publicKey || !adminKey) {
    throw new Error('Run only against the isolated loopback Academy registration stack.')
}
const client = key => createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
const service = client(adminKey)
const suffix = randomUUID().slice(0, 8)
const pass = 'Synthetic-' + randomUUID()
const iso = id => {
    assert.match(id, /^[a-f0-9-]{36}$/)
    return "'" + id + "'"
}
function sql(text) {
    return execFileSync('docker', ['exec', db, 'psql', '-U', 'postgres', '-d', 'postgres', '-Atq', '-v', 'ON_ERROR_STOP=1', '-c', text], { encoding: 'utf8' }).trim()
}
async function account(label) {
    const email = `academy-uat-${label}-${suffix}@example.invalid`
    const { data, error } = await service.auth.admin.createUser({ email, password: pass, email_confirm: true })
    if (error) throw new Error('Local synthetic account provisioning failed: ' + error.message)
    const enrolled = client(publicKey)
    const signed = await enrolled.auth.signInWithPassword({ email, password: pass })
    if (signed.error) throw signed.error
    return { id: data.user.id, email, client: enrolled }
}
async function rpc(user, name, params) {
    const result = await user.rpc(name, params)
    if (result.error) throw new Error(name + ' failed: ' + result.error.message)
    return result.data
}

const [staff, guardian, other] = await Promise.all(['staff','guardian','other'].map(account))
const org = randomUUID(), rival = randomUUID(), team = randomUUID(), adultTeam = randomUUID(), season = randomUUID()
sql(`begin;
select set_config('request.jwt.claim.role','service_role',true);
insert into public.organisations(id,name,slug,organisation_type,status,subscription_status,subscription_plan,enabled_modules)
values (${iso(org)},'Synthetic Academy FC','academy-${suffix}','club','active','active','professional',array['Squad','Calendar','Communications']),
(${iso(rival)},'Synthetic other club','other-${suffix}','club','active','active','professional',array['Squad','Calendar','Communications']);
update public.organisations set primary_colour='#0f766e' where id=${iso(org)};
insert into public.profiles(id,active) values (${iso(staff.id)},true),(${iso(other.id)},true)
on conflict(id) do update set active=true;
insert into public.organisation_memberships(organisation_id,user_id,role,active) values
(${iso(org)},${iso(staff.id)},'super_admin',true),(${iso(rival)},${iso(other.id)},'super_admin',true);
insert into public.teams(id,organisation_id,name,age_group) values(${iso(team)},${iso(org)},'Test Team A','U15'),(${iso(adultTeam)},${iso(org)},'Synthetic Veterans','Veterans');
update public.teams set eligibility_category='girls' where id=${iso(team)};
insert into public.club_seasons(id,organisation_id,name,season_label,status) values
(${iso(season)},${iso(org)},'Synthetic season','2026/27','active');
insert into public.club_team_seasons(organisation_id,season_id,team_id) values(${iso(org)},${iso(season)},${iso(team)}),(${iso(org)},${iso(season)},${iso(adultTeam)});
commit;`)
await assert.rejects(() => rpc(staff.client,'list_club_registration_workspace',{p_org:org}), /unavailable/)
sql(`insert into public.club_registration_pilot(organisation_id,enabled) values(${iso(org)},true)
on conflict(singleton) do update set organisation_id=excluded.organisation_id,enabled=excluded.enabled`)
await assert.rejects(() => rpc(other.client,'list_club_registration_workspace',{p_org:rival}), /unavailable/)
const declaration = await rpc(staff.client,'add_club_registration_declaration',{
    p_org:org,p_version:'Draft Academy UAT',p_text:'Synthetic acceptance declaration only.',
})
const issue = async (email, automatic) => (await rpc(staff.client,'issue_club_registration_link',{
    p_org:org,p_team:team,p_season:season,p_declaration:declaration,p_expires_at:new Date(Date.now()+3600000).toISOString(),
    p_invite_email:email,p_auto_register:automatic,
}))[0]
const reusable = await issue(null, false)
const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROME ? { executablePath: process.env.PLAYWRIGHT_CHROME } : {})
const reviewPreview = {
    name: 'registration-review-preview',
    resolveId(id) { if (id === 'virtual:registration-review-preview') return id },
    load(id) {
        if (id === 'virtual:registration-review-preview') return [
            "import {createElement} from 'react'",
            "import {createRoot} from 'react-dom/client'",
            "import '/src/styles.css'",
            "import {ClubRegistrations} from '/src/components/admin/Registrations/ClubRegistrations.tsx'",
            "import {SquadRegistrationSummary} from '/src/components/admin/Squad/SquadRegistrationSummary.tsx'",
            "const memberId = new URLSearchParams(location.search).get('member')",
            "if (memberId) createRoot(document.getElementById('root')).render(createElement(SquadRegistrationSummary,{organisationId:" + JSON.stringify(org) + ",memberId,name:\"First Fictional\",club:\"Synthetic Academy FC\",team:\"Test Team A\",season:\"2026/27\",ageGroup:\"U15\",status:\"Registered\",fee:0,feeStatus:\"Not due\",onBack:()=>{},onEdit:()=>{},onManageGuardian:()=>{}}))",
            "else createRoot(document.getElementById('root')).render(createElement(ClubRegistrations,{organisationId:" + JSON.stringify(org) + "}))",
        ].join('\n')
    },
    configureServer(vite) {
        vite.middlewares.use('/__registration_review_preview', async (_request, response) => {
            response.setHeader('Content-Type', 'text/html')
            response.end(await vite.transformIndexHtml('/__registration_review_preview', '<!doctype html><head></head><main id="root" class="mx-auto max-w-4xl bg-[#0b140e] p-6"></main><script type="module" src="/@id/virtual:registration-review-preview"></script>'))
        })
    },
}
const server = await createServer({ server: { host: '127.0.0.1', port: 0 }, logLevel: 'error', plugins: [reviewPreview] })
try {
    await server.listen()
    const app = 'http://127.0.0.1:' + server.httpServer.address().port
    const firstContext = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, colorScheme:'dark' })
    const secondContext = await browser.newContext({ viewport: { width: 1280, height: 900 } })
    const staffSession = (await staff.client.auth.getSession()).data.session
    assert.ok(staffSession)
    await firstContext.addInitScript(session => {
        if (!localStorage.getItem('sb-127-auth-token')) localStorage.setItem('sb-127-auth-token', JSON.stringify(session))
    }, staffSession)
    const enter = async (context, name, email) => {
        const page = await context.newPage()
        await page.goto(app + '/register/player#token=' + reusable.secret)
        await page.getByRole('heading', { name: 'Synthetic Academy FC', exact: true }).waitFor()
        assert.equal(await page.getByRole('button', { name: 'Sign in', exact: true }).count(), 0)
        const visualDirectory = process.env.THQ_PUBLIC_REGISTRATION_VISUALS
        const capture = async label => {
            if (visualDirectory && name === 'First') await page.screenshot({ path: visualDirectory + '/' + label + '.png', fullPage: true })
        }
        await capture('registration-welcome')
        const originalSession = await page.evaluate(() => localStorage.getItem('sb-127-auth-token'))
        await page.getByRole('button', { name: 'Start registration' }).click()
        await capture('registration-1-player')
        const progress = await page.getByRole('progressbar').locator('div').evaluate(el=>getComputedStyle(el).backgroundColor)
        const button = await page.getByRole('button',{name:'Continue',exact:true}).evaluate(el=>getComputedStyle(el).backgroundColor)
        assert.equal(progress,'rgb(15, 118, 110)')
        assert.equal(button,progress)
        if (name === 'First' && process.env.THQ_LOCAL_PHOTO_EDGE) {
            const edge = new URL(process.env.THQ_LOCAL_PHOTO_EDGE)
            assert.equal(edge.hostname, '127.0.0.1')
            await page.route('**/functions/v1/club-registration-photo', async route => {
                const request = route.request()
                const response = await fetch(edge, {
                    method: 'POST', body: request.postDataBuffer(),
                    headers: Object.fromEntries(Object.entries(request.headers()).filter(([key]) =>
                        ['authorization', 'apikey', 'content-type', 'x-registration-link', 'x-registration-request', 'x-registration-public'].includes(key))),
                })
                await route.fulfill({ status: response.status, contentType: 'application/json', body: await response.text() })
            })
            const image = await page.evaluate(() => {
                const canvas = document.createElement('canvas')
                canvas.width = canvas.height = 48
                const drawing = canvas.getContext('2d')
                drawing.fillStyle = '#314930'
                drawing.fillRect(0, 0, 48, 48)
                return canvas.toDataURL('image/jpeg').split(',')[1]
            })
            await page.locator('input[type=file]').first().setInputFiles({
                name: 'synthetic-photo.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(image, 'base64'),
            })
            await page.getByRole('button', { name: 'Use cropped photograph' }).click()
        }
        await page.getByLabel('First name').fill(name)
        await page.getByRole('radio',{name:'Female',exact:true}).check()
        await capture('participant-sex-player-details')
        await page.getByLabel('Last name').fill('Fictional')
        await page.getByLabel('Date of birth').fill('2013-04-03')
        await page.getByLabel('Postcode', { exact: true }).fill('SW1A 1AA')
        await page.getByLabel('Address line 1', { exact: true }).fill('12 Fictional Lane')
        await page.getByLabel('Town or city', { exact: true }).fill('Fictional Town')
        const next = () => page.getByRole('button', { name: 'Continue', exact: true }).click()
        await next()
        await capture('registration-2-contact')
        await page.getByLabel('Parent or guardian full name').fill('Fictional Guardian')
        await page.getByLabel('Relationship to player').selectOption('parent')
        await page.getByRole('radio', { name: 'Email', exact: true }).check()
        assert.equal(await page.getByLabel('Email address').inputValue(), '')
        await page.getByLabel('Email address').fill(email)
        await page.getByLabel('Mobile or telephone', { exact: true }).fill('+447400123458')
        if (name === 'First') await page.getByRole('checkbox', { name: 'I agree to receive operational email' }).check()
        await next()
        await page.getByRole('heading', { name: 'Emergency contacts' }).waitFor()
        await capture('registration-3-emergency')
        await next()
        await capture('registration-4-medical')
        await page.getByRole('radio', { name: 'No known relevant conditions' }).check()
        await next()
        await capture('registration-5-media')
        const choices = page.getByRole('region', { name: 'Media permission choices' }).getByRole('group')
        for (const choice of await choices.all()) await choice.getByText('No', {exact:true}).click()
        if (name === 'First') await choices.first().getByText('Yes', {exact:true}).click()
        await page.getByRole('button', { name: 'Continue to review', exact: true }).click()
        await capture('registration-6-review')
        await page.getByLabel(/I confirm I am authorised/).check()
        await page.getByLabel('Electronic signature').fill('Fictional Guardian')
        const submission = page.waitForRequest(request => request.url().endsWith('/rpc/submit_public_registration_with_participant_sex'))
        await page.getByRole('button', { name: 'Submit application' }).click()
        const payload = (await submission).postDataJSON()
        await page.getByRole('heading', { name: 'Application submitted' }).waitFor()
        assert.equal(await page.evaluate(() => localStorage.getItem('sb-127-auth-token')), originalSession)
        assert.ok(originalSession === null || JSON.parse(originalSession).user.id === staff.id)
        return payload
    }
    if (process.env.THQ_LOCAL_REGISTRATION_CONFIRMATIONS) {
        const preview = await rpc(client(publicKey), 'get_registration_share_preview', {p_link:reusable.link_id})
        assert.equal(preview.club,'Synthetic Academy FC')
        assert.equal('secret' in preview,false)
        assert.equal('applicant' in preview,false)
    }
    const firstPayload = await enter(firstContext, 'First', 'first-public-' + suffix + '@example.invalid')
    const secondPayload = await enter(secondContext, 'Second', 'second-public-' + suffix + '@example.invalid')
    const workspace = await rpc(staff.client, 'list_club_registration_workspace', { p_org: org })
    const submissions = workspace.submissions.filter(row => row.public_unverified)
    assert.equal(submissions.length, 2)
    assert.equal(submissions.every(row => row.verified_email === null && row.applicant_email !== staff.email && row.approved_at === null), true)
    assert.equal((await staff.client.rpc('approve_club_registration', { p_org: org, p_submission: submissions[0].id })).error?.code, '42501')
    const details = await rpc(staff.client, 'get_public_registration_review', { p_org: org, p_submission: submissions[0].id })
    assert.equal(details.media.promotion, false)
    assert.equal('medical' in details, false)
    assert.equal(await rpc(other.client, 'get_public_registration_review', { p_org: org, p_submission: submissions[0].id }), null)
    const browserReview = await firstContext.newPage()
    await browserReview.goto(app + '/__registration_review_preview')
    await browserReview.getByRole('navigation', { name: 'Registration sections' }).waitFor()
    if (process.env.THQ_PUBLIC_REGISTRATION_VISUALS) await browserReview.screenshot({
        path: process.env.THQ_PUBLIC_REGISTRATION_VISUALS + '/registration-admin-dashboard.png', fullPage: true,
    })
    await browserReview.getByRole('button', { name: /First Fictional/ }).click()
    await browserReview.getByText('Emergency contacts', { exact: true }).waitFor()
    if (process.env.THQ_PUBLIC_REGISTRATION_VISUALS) await browserReview.screenshot({
        path: process.env.THQ_PUBLIC_REGISTRATION_VISUALS + '/registration-admin-review.png', fullPage: true,
    })
    const anon = client(publicKey)
    if (process.env.THQ_LOCAL_PHOTO_EDGE) {
        await browserReview.getByRole('img', { name: 'Private player photograph', exact: true }).waitFor()
        const path = submissions.find(row => row.player_first_name === 'First').photo_path
        assert.ok(path)
        assert.ok((await other.client.storage.from('club-registration-photos').download(path)).error)
        assert.ok((await anon.storage.from('club-registration-photos').download(path)).error)
        assert.equal((await fetch(url + '/storage/v1/object/public/club-registration-photos/' + path)).ok, false)
        const expired = await issue(null, false)
        sql(`update public.club_registration_links set expires_at=now()-interval '1 minute' where id=${iso(expired.link_id)};`)
        const expiredResponse = await fetch(process.env.THQ_LOCAL_PHOTO_EDGE, {
            method: 'POST', body: 'synthetic invalid image',
            headers: {
                authorization: 'Bearer ' + publicKey, 'x-registration-link': expired.secret,
                'x-registration-request': randomUUID(), 'x-registration-public': 'true',
            },
        })
        assert.equal(expiredResponse.status, 403)
    }

    const reservationArgs = { p_secret: reusable.secret, p_request: randomUUID() }
    assert.equal((await anon.rpc('reserve_public_registration_photo', reservationArgs)).error?.code, '42501')
    const privatePath = await rpc(service, 'reserve_public_registration_photo', reservationArgs)
    assert.equal(await rpc(service, 'reserve_public_registration_photo', reservationArgs), privatePath)
    assert.equal((await anon.storage.from('club-registration-photos').download(privatePath)).error !== null, true)
    const replay = await rpc(anon, 'submit_public_registration_with_participant_sex', firstPayload)
    assert.ok(submissions.some(row => row.id === replay))
    assert.equal((await anon.rpc('submit_public_registration_with_participant_sex', { ...firstPayload, p_request: randomUUID(), p_details:{...firstPayload.p_details,includePhoto:false} })).error?.code, '23505')
    assert.equal((await anon.rpc('submit_public_registration_with_participant_sex', { ...secondPayload, p_request: randomUUID(), p_first: 'Third', p_details: {} })).error?.code, '22023')
    assert.equal((await anon.from('club_registration_submissions').select('*')).error?.code, '42501')
    assert.equal((await other.client.rpc('list_club_registration_workspace', { p_org: org })).error?.code, '42501')
    const individual = await issue(guardian.email, true)
    assert.equal((await rpc(anon, 'get_public_registration_context', { p_secret: individual.secret })).declarationId, null)
    assert.equal((await anon.rpc('submit_public_registration_with_participant_sex', { ...firstPayload, p_secret: individual.secret })).error?.code, '42501')
    const individualArgs = {
        p_sex:'prefer_not_to_say',p_applicant_email:guardian.email,p_secret:individual.secret,p_request:randomUUID(),
        p_declaration:declaration,p_first:'Individual',p_last:'Fictional',p_dob:'2013-04-03',p_guardian:'Fictional Guardian',
        p_mobile:'+447700900321',p_relationship:'parent',p_signature:'Fictional Guardian',p_authority:true,
        p_email_consent:false,p_whatsapp_consent:false,p_publicity:false,p_preferred_channel:'none',p_alternative_whatsapp:null,
    }
    assert.equal((await anon.rpc('submit_individual_registration_with_participant_sex',individualArgs)).error?.code,'42501')
    const individualReceipt = await rpc(guardian.client,'submit_individual_registration_with_participant_sex',individualArgs)
    assert.equal(sql(`select sex from public.club_registration_participant_sex where submission_id=${iso(individualReceipt)}`),'prefer_not_to_say')
    assert.equal((await rpc(anon,'get_registration_context_with_category',{p_secret:reusable.secret})).eligibilityCategory,'girls')
    const first = submissions.find(row => row.player_first_name === 'First')
    const second = submissions.find(row => row.player_first_name === 'Second')
    const verify = async (link, payload, id) => {
        const scope = { p_secret: link.secret, p_request: payload.p_request, p_submission: id }
        assert.equal((await anon.rpc('issue_public_registration_email_challenge', scope)).error?.code, '42501')
        const challenge = await rpc(service, 'issue_public_registration_email_challenge', scope)
        assert.equal(challenge.destination, payload.p_applicant_email)
        assert.equal(await rpc(anon,'verify_public_registration_email',{...scope,p_code:'0'.repeat(48)}),false)
        assert.equal(await rpc(anon,'verify_public_registration_email',{...scope,p_request:randomUUID(),p_code:challenge.code}),false)
        assert.equal(await rpc(anon,'verify_public_registration_email',{...scope,p_code:challenge.code}),true)
        assert.equal(await rpc(anon,'verify_public_registration_email',{...scope,p_code:challenge.code}),false)
    }
    const approve = (submission, guardianId = null) => rpc(staff.client,'approve_verified_public_registration',{
        p_org:org,p_submission:submission,p_existing_guardian:guardianId,p_authority_reviewed:true,
    })
    await verify(reusable,firstPayload,first.id)
    const member = await approve(first.id)
    assert.equal(await approve(first.id),member)
    assert.equal(await rpc(staff.client,'get_squad_participant_sex',{p_org:org,p_member:member}),'female')
    assert.equal(await rpc(other.client,'get_squad_participant_sex',{p_org:org,p_member:member}),null)
    assert.equal((await anon.from('club_player_sex').select('*')).error?.code,'42501')
    await rpc(staff.client,'set_squad_participant_sex',{p_org:org,p_member:member,p_sex:'prefer_not_to_say'})
    assert.equal(await rpc(staff.client,'get_squad_participant_sex',{p_org:org,p_member:member}),'prefer_not_to_say')
    assert.equal(sql(`select count(*) from public.club_player_sex_audit where organisation_id=${iso(org)}`),'1')
    if (process.env.THQ_LOCAL_REGISTRATION_CONFIRMATIONS) {
        const args = {p_org:org,p_submission:first.id,p_member:null}
        const notifications = await rpc(staff.client,'list_registration_confirmations',args)
        assert.deepEqual(notifications.map(({channel,status})=>({channel,status})),[{channel:'email',status:'queued'}])
        assert.deepEqual(await rpc(other.client,'list_registration_confirmations',args),[])
        assert.equal((await staff.client.rpc('claim_registration_confirmation',{p_submission:first.id})).error?.code,'42501')
        const claim = await rpc(service,'claim_registration_confirmation',{p_submission:first.id})
        assert.equal(claim.email,firstPayload.p_applicant_email)
        assert.equal(claim.club,'Synthetic Academy FC')
        assert.equal('medical' in claim,false)
        assert.equal('address' in claim,false)
        assert.equal(await rpc(service,'claim_registration_confirmation',{p_submission:first.id}),null)
        await rpc(service,'finish_registration_confirmation',{p_submission:first.id,p_status:'failed',p_provider_id:null})
        assert.equal((await rpc(staff.client,'list_registration_confirmations',args))[0].status,'failed')
        assert.equal(await approve(first.id),member)
        if (process.env.THQ_PUBLIC_REGISTRATION_VISUALS) {
            for (const [label,width,height] of [['mobile',390,844],['desktop',1280,950]]) {
                const context = await browser.newContext({viewport:{width,height},colorScheme:'dark'})
                await context.addInitScript(session=>localStorage.setItem('sb-127-auth-token',JSON.stringify(session)),staffSession)
                const page=await context.newPage()
                await page.goto(app+'/__registration_review_preview?member='+member)
                await page.getByText('Declaration Draft Academy UAT', {exact:false}).waitFor()
                await page.screenshot({path:process.env.THQ_PUBLIC_REGISTRATION_VISUALS+'/squad-profile-'+label+'.png',fullPage:true})
                await context.close()
            }
        }

    }

    if (process.env.THQ_LOCAL_PHOTO_EDGE) {
        const summary = await rpc(staff.client,'get_squad_digital_registration',{p_org:org,p_member:member})
        assert.equal(summary.photoPath, first.photo_path)
        const stored = await staff.client.storage.from('club-registration-photos').download(summary.photoPath)
        assert.equal(stored.error, null)
        assert.equal(stored.data.type, 'image/jpeg')
        const squad = await firstContext.newPage()
        await squad.goto(app + '/__registration_review_preview?member=' + member)
        const image = squad.getByRole('img', {name: 'Private player photograph', exact:true})
        await image.waitFor()
        await image.evaluate(element => element.decode())

        assert.equal(await rpc(other.client,'get_squad_digital_registration',{p_org:org,p_member:member}),null)
    }
    assert.deepEqual(await rpc(staff.client,'get_squad_residential_addresses',{p_org:org,p_member:member}),[])
    assert.equal((await staff.client.rpc('review_registration_safeguarding',{p_org:org,p_submission:first.id})).error?.code,'42501')
    sql(`insert into public.club_residential_address_staff(organisation_id,user_id) values(${iso(org)},${iso(staff.id)});
    insert into public.club_registration_safeguarding_staff(organisation_id,user_id) values(${iso(org)},${iso(staff.id)});`)
    assert.equal((await rpc(staff.client,'review_registration_safeguarding',{p_org:org,p_submission:first.id,p_clearance:'hold'})).participationClearance,'hold')
    assert.equal((await rpc(staff.client,'review_registration_safeguarding',{p_org:org,p_submission:first.id,p_clearance:'cleared'})).participationClearance,'cleared')
    const firstAddresses = await rpc(staff.client,'get_squad_residential_addresses',{p_org:org,p_member:member})
    assert.equal(firstAddresses.length,2)
    assert.ok(firstAddresses.every(row => row.address.line1==='12 Fictional Lane'))
    assert.deepEqual(await rpc(other.client,'get_squad_residential_addresses',{p_org:org,p_member:member}),[])

    const secondTeam = randomUUID(), secondSeason = randomUUID()
    sql(`insert into public.teams(id,organisation_id,name,age_group) values(${iso(secondTeam)},${iso(org)},'Youth Team B','U12');
    update public.teams set eligibility_category='girls' where id=${iso(team)};
insert into public.club_seasons(id,organisation_id,name,season_label,status) values(${iso(secondSeason)},${iso(org)},'Synthetic next season','2027/28','active');
    insert into public.club_team_seasons(organisation_id,season_id,team_id) values(${iso(org)},${iso(secondSeason)},${iso(secondTeam)});`)
    const [siblingLink] = await rpc(staff.client,'issue_club_registration_link',{
        p_org:org,p_team:secondTeam,p_season:secondSeason,p_declaration:declaration,
        p_expires_at:new Date(Date.now()+3600000).toISOString(),p_invite_email:null,p_auto_register:false,
    })
    const newAddress={...firstPayload.p_details.playerAddress,line1:'8 Fictional Avenue'}
    const siblingPayload = {...firstPayload,p_secret:siblingLink.secret,p_request:randomUUID(),p_first:'Sibling',
        p_dob:'2016-07-01',p_details:{...firstPayload.p_details,playerAddress:newAddress,guardianAddress:newAddress,includePhoto:false}}
    const siblingReceipt = await rpc(anon,'submit_public_registration_with_participant_sex',siblingPayload)
    const candidates = await rpc(staff.client,'list_public_registration_guardian_candidates',{p_org:org,p_submission:siblingReceipt})
    assert.equal(candidates.length,1)
    assert.equal(candidates[0].owner_team,'Test Team A')
    assert.equal(candidates[0].applicant_email_verified,false)
    assert.deepEqual(await rpc(other.client,'list_public_registration_guardian_candidates',{p_org:org,p_submission:siblingReceipt}),[])
    assert.equal((await staff.client.rpc('approve_verified_public_registration',{
        p_org:org,p_submission:siblingReceipt,p_existing_guardian:candidates[0].contact_id,p_authority_reviewed:true,
    })).error?.code,'42501')
    sql(`update public.club_registration_email_challenges set issued_at=now()-interval '3 minutes' where submission_id=${iso(first.id)};`)
    await verify(siblingLink,siblingPayload,siblingReceipt)
    const siblingMember = await approve(siblingReceipt,candidates[0].contact_id)
    assert.notEqual(siblingMember,member)
    if (process.env.THQ_LOCAL_RELEASE_CLOSURE) {
        const events = [randomUUID(), randomUUID()]
        const children = [[team, season, member], [secondTeam, secondSeason, siblingMember]]
        const contact = candidates[0].contact_id
        for (const [index, [eventTeam, eventSeason, participant]] of children.entries()) {
            const event = events[index]
            sql(`select set_config('request.jwt.claim.sub',${iso(staff.id)},true); insert into public.club_calendar_events(id,organisation_id,team_id,season_id,title,starts_at,ends_at,created_by)
                values(${iso(event)},${iso(org)},${iso(eventTeam)},${iso(eventSeason)},'Synthetic team event',
                    now()+interval '2 days',now()+interval '2 days 1 hour',${iso(staff.id)});
                insert into public.club_calendar_event_participants(event_id,squad_member_id,added_by)
                values(${iso(event)},${iso(participant)},${iso(staff.id)});`)
            assert.deepEqual(await rpc(service,'calendar_invitation_targets',{p_event:event,p_contact:contact,p_channel:'email'}),
                [{squad_member_id:participant}])
            assert.equal((await rpc(staff.client,'preview_calendar_roster_email',{p_event:event}))[0].status,'eligible')
            const queue = {p_event:event,p_participants:[participant],p_confirmed:true}
            assert.equal(await rpc(staff.client,'queue_calendar_roster_email',queue),1)
            assert.equal(await rpc(staff.client,'queue_calendar_roster_email',queue),0)
            assert.equal((await other.client.rpc('queue_calendar_roster_email',queue)).error?.code,'42501')
        }
        if (process.env.THQ_LOCAL_ROUTING_CHECKS) {
            const audience = await rpc(service,'list_academy_announcement_email_recipients',{p_org:org})
            assert.equal(audience.filter(recipient=>recipient.contactId===contact).length,1)
            assert.equal(audience.find(recipient=>recipient.contactId===contact).email,firstPayload.p_applicant_email)
            assert.equal(await rpc(service,'list_academy_announcement_email_recipients',{p_org:rival}),null)
            assert.equal((await other.client.rpc('list_academy_announcement_email_recipients',{p_org:org})).error?.code,'42501')
            for (const event of events) {
                sql(`select set_config('request.jwt.claim.sub',${iso(staff.id)},true);
                    update public.club_calendar_events set reminder_minutes=2880,starts_at=now()+interval '47 hours'
                    where id=${iso(event)};`)
            }
            assert.equal((await staff.client.rpc('claim_calendar_reminders_with_academy_guardians',{p_limit:50})).error?.code,'42501')
            const claims = await rpc(service,'claim_calendar_reminders_with_academy_guardians',{p_limit:50})
            for (const [index,[,,participant]] of children.entries()) {
                assert.equal(sql(`select count(*) from public.club_calendar_reminders where event_id=${iso(events[index])}
                    and squad_member_id=${iso(participant)} and contact_id=${iso(contact)} and channel='email';`).trim(),'1')
            }
            const repeat = await rpc(service,'claim_calendar_reminders_with_academy_guardians',{p_limit:50})
            assert.ok(claims.length >= 2)
            assert.ok(claims.every(claim=>!repeat.some(next=>next.job_id===claim.job_id)))
        }
        assert.deepEqual(await rpc(service,'calendar_invitation_targets',{p_event:events[1],p_contact:contact,p_channel:'whatsapp'}),[])
        assert.equal((await staff.client.rpc('preview_club_registration_retention',{p_org:org})).error?.code,'42501')
        assert.equal((await rpc(service,'preview_club_registration_retention',{p_org:org})).historicalAddressRows,0)
    }
    if (process.env.THQ_LOCAL_RELEASE_CLOSURE) {
        const article = randomUUID()
        const media = randomUUID()
        sql(`insert into public.articles(id,organisation_id,title,slug,category,status)
            values(${iso(article)},${iso(org)},'Synthetic news','synthetic-'||${iso(article)}::text,'Club Updates','published');
            insert into public.media(id,organisation_id,title,category,status)
            values(${iso(media)},${iso(org)},'Synthetic gallery','Photo Gallery','published');`)
        if (process.env.THQ_LOCAL_ROUTING_CHECKS) {
            const query = {p_org:org,p_submission:first.id,p_kind:'articles',p_search:'Synthetic news'}
            assert.ok((await rpc(staff.client,'search_registration_publication_content',query)).some(item=>item.id===article))
            assert.deepEqual(await rpc(other.client,'search_registration_publication_content',query),[])
            assert.deepEqual(await rpc(staff.client,'search_registration_publication_content',{...query,p_search:'%'}),[])
        }
        const link = {p_org:org,p_submission:first.id,p_kind:'articles',p_content:article,p_permission:'website'}
        assert.equal((await other.client.rpc('link_registration_publication',link)).error?.code,'42501')
        await rpc(staff.client,'link_registration_publication',link)
        await rpc(staff.client,'link_registration_publication',{...link,p_kind:'media',p_content:media})
        await rpc(staff.client,'withdraw_registration_media_permission',{
            p_org:org,p_submission:first.id,p_permission:'website',p_reason:'Synthetic documented withdrawal',
        })
        assert.equal((await service.from('articles').select('status').eq('id',article).single()).data?.status,'draft')
        assert.equal((await service.from('media').select('status').eq('id',media).single()).data?.status,'draft')
        assert.equal((await service.from('articles').update({status:'published'}).eq('id',article)).error?.code,'42501')
        assert.equal((await service.from('media').update({status:'published'}).eq('id',media)).error?.code,'42501')
    }
    let manualMember
    if (process.env.THQ_LOCAL_MANUAL_REVIEW) {
        const staffReviewedPayload = {...siblingPayload,p_first:'Manually reviewed',p_request:randomUUID(),
            p_applicant_email:'manual-conflict-' + suffix + '@example.invalid',p_guardian:'Different Fictional Guardian'}
        const applicationId = await rpc(anon,'submit_public_registration_with_participant_sex',staffReviewedPayload)
        const matches = await rpc(staff.client,'list_public_registration_guardian_candidates',{p_org:org,p_submission:applicationId})
        assert.ok(matches.some(match=>match.contact_id===candidates[0].contact_id && match.phone_matches && !match.email_matches))
        const correction = {p_org:org,p_submission:applicationId,p_changes:{mobile:'07700 900833'},
            p_reason:'Synthetic guardian confirmed the corrected telephone',p_confirmed_via:'telephone'}
        assert.equal((await other.client.rpc('correct_staff_reviewed_registration',correction)).error?.code,'42501')
        await rpc(staff.client,'correct_staff_reviewed_registration',correction)
        assert.equal(sql(`select count(*) from public.club_registration_staff_amendments
            where submission_id=${iso(applicationId)} and updated_values->>'mobile'='+447700900833';`).trim(),'1')
        const reviewed = {p_org:org,p_submission:applicationId,p_existing_guardian:candidates[0].contact_id,p_resolution:'retain',
            p_reason:'Synthetic staff confirmed guardian authority and retained existing contact.',p_confirmed:true}
        assert.equal((await other.client.rpc('approve_staff_reviewed_registration',reviewed)).error?.code,'42501')
        assert.equal((await staff.client.rpc('approve_staff_reviewed_registration',{...reviewed,p_confirmed:false})).error?.code,'42501')
        const approved = await rpc(staff.client,'approve_staff_reviewed_registration',reviewed)
        manualMember=approved
        assert.equal(await rpc(staff.client,'approve_staff_reviewed_registration',reviewed),approved)
        if (process.env.THQ_LOCAL_REGISTRATION_CONFIRMATIONS) {
            const notifications = await rpc(staff.client,'list_registration_confirmations',{p_org:org,p_submission:applicationId,p_member:null})
            assert.equal(notifications[0].status,'unavailable')
            assert.equal(await rpc(service,'claim_registration_confirmation',{p_submission:applicationId}),null)
        }

        assert.equal(sql(`select count(*) from public.club_registration_submissions r
            join public.club_squad_members sm on sm.id=r.member_id
            join public.club_calendar_guardians g on g.player_id=sm.player_id
            where r.id=${iso(applicationId)} and r.public_email_verified_at is null and g.email is null and g.whatsapp_phone is null
            and g.staff_reviewed_registration and g.contact_id=${iso(candidates[0].contact_id)};`).trim(),'1')
    }
    const linked = await rpc(staff.client,'get_squad_residential_addresses',{p_org:org,p_member:siblingMember})
    assert.equal(linked.length,process.env.THQ_LOCAL_MANUAL_REVIEW ? 4 : 3)
    assert.equal(linked.find(record=>record.subject_type==='guardian').address.line1,'12 Fictional Lane')
    assert.equal(linked.find(record=>record.display_name==='Sibling Fictional').address.line1,'8 Fictional Avenue')
    const selected = linked.filter(record => record.subject_type==='guardian' || record.display_name==='Sibling Fictional')
        .map(({subject_type,subject_id})=>({subject_type,subject_id}))
    const change = {p_org:org,p_member:siblingMember,p_subjects:selected,p_address:{...newAddress,line1:'15 Fictional Road'},
        p_effective_on:new Date().toISOString().slice(0,10),p_reason:'Synthetic household move',p_confirmed:true}
    assert.equal((await staff.client.rpc('change_squad_residential_addresses',{
        ...change,p_subjects:[...selected,{subject_type:'player',subject_id:randomUUID()}],
    })).error?.code,'42501')
    assert.equal((await rpc(staff.client,'get_squad_residential_addresses',{p_org:org,p_member:siblingMember}))
        .find(record=>record.subject_type==='guardian').address.line1,'12 Fictional Lane')
    assert.equal(await rpc(staff.client,'change_squad_residential_addresses',change),2)
    const moved = await rpc(staff.client,'get_squad_residential_addresses',{p_org:org,p_member:siblingMember})
    assert.equal(moved.find(record=>record.display_name==='First Fictional').address.line1,'12 Fictional Lane')
    assert.equal(moved.find(record=>record.display_name==='Sibling Fictional').address.line1,'15 Fictional Road')
    assert.equal(moved.find(record=>record.subject_type==='guardian').address.line1,'15 Fictional Road')
    assert.equal((await other.client.rpc('change_squad_residential_addresses',change)).error?.code,'42501')

    if (process.env.THQ_LOCAL_RELEASE_CLOSURE) {
        sql(`update public.club_residential_address_audit set changed_at=now()-interval '13 months'
            where organisation_id=${iso(org)} and action='change';
            insert into public.club_registration_retention_holds(organisation_id,subject_type,subject_id,reason,authorised_by)
            values(${iso(org)},'guardian',${iso(candidates[0].contact_id)},'Synthetic hold',${iso(staff.id)});`)
        const preview = await rpc(service,'preview_club_registration_retention',{p_org:org})
        assert.equal(preview.historicalAddressRows,1)
        assert.equal(preview.auditEvents,0)
        assert.equal(preview.activeHolds,1)
    }

    await rpc(staff.client,'record_club_registration_review',{
        p_org:org,p_submission:second.id,p_decision:'correction_requested',p_reason:'Synthetic address correction',
    })
    const [correction] = await rpc(staff.client,'issue_club_registration_correction',{p_org:org,p_submission:second.id})
    const correctedPayload={...secondPayload,p_secret:correction.secret,p_request:randomUUID(),
        p_details:{...secondPayload.p_details,playerAddress:{...newAddress,country:'IE',postcode:''},media:{...secondPayload.p_details.media,website:true}}}
    const corrected = await rpc(anon,'submit_public_registration_with_participant_sex',correctedPayload)
    assert.notEqual(corrected,second.id)
    assert.equal(await rpc(anon,'submit_public_registration_with_participant_sex',correctedPayload),corrected)
    assert.equal((await anon.rpc('submit_public_registration_with_participant_sex',{...correctedPayload,p_request:randomUUID()})).error?.code,'42501')
    await rpc(staff.client,'withdraw_registration_media_permission',{
        p_org:org,p_submission:corrected,p_permission:'website',p_reason:'Synthetic guardian request',
    })
    const withdrawn = await rpc(staff.client,'get_public_registration_review',{p_org:org,p_submission:corrected})
    assert.equal(withdrawn.media.website,false)
    assert.deepEqual(withdrawn.withdrawnMedia,['website'])

    if (manualMember && process.env.THQ_LOCAL_REGISTRATION_CONFIRMATIONS) {
        const beforeCorrection = await rpc(staff.client,'get_staff_registration_guardian_association',{p_org:org,p_member:manualMember})
        assert.equal(beforeCorrection[0].contact_id,candidates[0].contact_id)
        const correction={p_org:org,p_member:manualMember,p_previous:candidates[0].contact_id,p_next:null,
            p_reason:'Synthetic guardian identity checked independently.',p_confirmed:true}
        assert.equal((await other.client.rpc('correct_registered_guardian',correction)).error?.code,'42501')
        const replacement=await rpc(staff.client,'correct_registered_guardian',correction)
        assert.notEqual(replacement,candidates[0].contact_id)
        const otherChild=await rpc(staff.client,'get_staff_registration_guardian_association',{p_org:org,p_member:siblingMember})
        assert.equal(otherChild[0].contact_id,candidates[0].contact_id)
    }
    await rpc(staff.client, 'revoke_club_registration_link', { p_org: org, p_link: reusable.link_id })
    if (process.env.THQ_LOCAL_REGISTRATION_CONFIRMATIONS) {
        assert.equal(await rpc(anon,'get_registration_share_preview',{p_link:reusable.link_id}),null)
        assert.equal(await rpc(anon,'get_registration_share_preview',{p_link:individual.link_id}),null)
    }

    assert.equal(await rpc(anon, 'get_public_registration_context', { p_secret: reusable.secret }), null)
    const rivalTeam = randomUUID(), rivalSeason = randomUUID()
    sql(`begin;
    select set_config('request.jwt.claim.role','service_role',true);
    update public.organisations set name='Fictional Riverside FC',primary_colour='#8b245f' where id=${iso(rival)};
    insert into public.teams(id,organisation_id,name,age_group) values(${iso(rivalTeam)},${iso(rival)},'Riverside Youth','U16');
    update public.teams set eligibility_category='girls' where id=${iso(team)};
insert into public.club_seasons(id,organisation_id,name,season_label,status) values(${iso(rivalSeason)},${iso(rival)},'Synthetic season','2027/28','active');
    insert into public.club_team_seasons(organisation_id,season_id,team_id) values(${iso(rival)},${iso(rivalSeason)},${iso(rivalTeam)});
    update public.club_registration_pilot set organisation_id=${iso(rival)};
    commit;`)
    const rivalDeclaration = await rpc(other.client,'add_club_registration_declaration',{
        p_org:rival,p_version:'Draft Riverside UAT',p_text:'Synthetic acceptance declaration only.',
    })
    const [rivalLink] = await rpc(other.client,'issue_club_registration_link',{
        p_org:rival,p_team:rivalTeam,p_season:rivalSeason,p_declaration:rivalDeclaration,p_expires_at:new Date(Date.now()+3600000).toISOString(),
        p_invite_email:null,p_auto_register:false,
    })
    const alternateClub = await secondContext.newPage()
    await alternateClub.goto(app + '/register/player?organisation=' + org + '#token=' + rivalLink.secret)
    await alternateClub.getByRole('heading', { name: 'Fictional Riverside FC', exact: true }).waitFor()
    await alternateClub.getByText('Riverside Youth · U16 · 2027/28').waitFor()
    if (process.env.THQ_PUBLIC_REGISTRATION_VISUALS) await alternateClub.screenshot({
        path: process.env.THQ_PUBLIC_REGISTRATION_VISUALS + '/registration-alternative-club.png', fullPage: true,
    })
    if (process.env.THQ_LOCAL_PHOTO_EDGE) console.log('Guest JPEG upload passed through the Edge Function, including application and approved Squad preview, expired-link denial and private storage.')
    if (process.env.THQ_LOCAL_RELEASE_CLOSURE) console.log('Release closure passed: separate cross-team email queue entries, duplicate request suppression, consent, publication withdrawal and retention preview.')
    console.log('Public intake passed: mobile and desktop, two applicants on one link, administrator session preserved, unverified review hold, idempotency, duplicate and tenant denial, individual-link isolation and revocation.')
} finally {
    await browser.close()
    await server.close()
}
