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
insert into public.profiles(id,active) values (${iso(staff.id)},true),(${iso(other.id)},true)
on conflict(id) do update set active=true;
insert into public.organisation_memberships(organisation_id,user_id,role,active) values
(${iso(org)},${iso(staff.id)},'super_admin',true),(${iso(rival)},${iso(other.id)},'super_admin',true);
insert into public.teams(id,organisation_id,name,age_group) values(${iso(team)},${iso(org)},'Test Team A','U15'),(${iso(adultTeam)},${iso(org)},'Synthetic Veterans','Veterans');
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
const staffReviewedInvitation = await issue(guardian.email,false)
const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROME ? { executablePath: process.env.PLAYWRIGHT_CHROME } : {})
const server = await createServer({ server:{ host:'127.0.0.1', port:0 }, logLevel:'error' })
try {
    await server.listen()
    const app = 'http://127.0.0.1:' + server.httpServer.address().port
    const page = await browser.newPage({viewport:{width:390,height:844}})
    page.setDefaultTimeout(20000)
    await page.addInitScript(() => { Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { value: async () => { throw new DOMException('Fixture camera denial', 'NotAllowedError') } }) })
    const jpeg = await page.evaluate(() => {
        const canvas = document.createElement('canvas')
        canvas.width = 48
        canvas.height = 48
        canvas.getContext('2d').fillRect(0,0,48,48)
        return canvas.toDataURL('image/jpeg').split(',')[1]
    })
    async function submit(link, first, withPhoto) {
        await page.goto(app+'/register/player#token='+link.secret)
        if (await page.getByRole('button',{name:'Continue with this account'}).count() === 0) {
            await Promise.race([
                page.getByRole('button',{name:'Continue with this account'}).waitFor(),
                page.getByRole('button',{name:'Sign in',exact:true}).waitFor(),
            ])
        }
        if (await page.getByRole('button',{name:'Sign in',exact:true}).isVisible()) {
            await page.getByLabel('Account email').fill(guardian.email)
            await page.getByLabel('Password',{exact:true}).fill(pass)
            await page.getByRole('button',{name:'Sign in',exact:true}).click()
        }
        await page.getByRole('button',{name:'Continue with this account'}).click()
        await page.getByRole('heading',{name:/Step 1 of 4/}).waitFor()
        await page.getByLabel('First name').fill(first)
        await page.getByLabel('Last name').fill('Synthetic')
        await page.getByLabel('Date of birth').fill('2013-04-03')
        await page.getByLabel('Prefer not to say').check()
        if (withPhoto) {
            await page.getByRole('button', { name: 'Use front camera or webcam' }).click()
            await page.getByRole('alert').getByText(/Camera unavailable/).waitFor()
        }
        if (withPhoto) await page.getByLabel('Choose a photo file').setInputFiles({
            name:'synthetic.jpg', mimeType:'image/jpeg', buffer:Buffer.from(jpeg,'base64'),
        })
        if (withPhoto) await page.getByRole('button',{name:'Use cropped photograph'}).click()
        await page.getByRole('button',{name:'Continue'}).click()
        await page.getByLabel('Guardian full name').fill('Synthetic Test Guardian')
        await page.getByLabel('Parent or guardian email address').fill(guardian.email)
        await page.getByRole('textbox',{name:/^Mobile number/}).fill('+44 7400 123456')
        await page.getByLabel('Relationship to player').selectOption('parent')
        await page.getByRole('button',{name:'Continue'}).click()
        await page.getByRole('button',{name:'Continue'}).click()
        await page.getByLabel('I am authorised to register this child and confirm the details are accurate.').check()
        await page.getByLabel('Type your full name to sign').fill('Synthetic Test Guardian')
        const request = page.waitForRequest(req => req.url().endsWith('/rpc/submit_individual_registration_with_participant_sex') && req.method()==='POST')
        await page.getByRole('button',{name:'Submit application'}).click()
        const receipt = page.getByRole('region',{name:'Submission receipt'})
        await receipt.waitFor()
        return { payload:(await request).postDataJSON(), text:await receipt.innerText() }
    }

    const reviewed = await submit(staffReviewedInvitation,'Review',true)
    assert.match(reviewed.text,/Application submitted/)
    const mismatchedIdentity = await guardian.client.rpc('submit_individual_registration_with_participant_sex', {
        ...reviewed.payload, p_applicant_email: other.email,
    })
    assert.equal(mismatchedIdentity.error?.code, '42501')
    const submission = await rpc(guardian.client, 'submit_individual_registration_with_participant_sex', reviewed.payload)
    const duplicate = await guardian.client.rpc('submit_individual_registration_with_participant_sex',{...reviewed.payload,p_request:randomUUID()})
    assert.equal(duplicate.error?.code,'42501')
    let inbox = await rpc(staff.client,'list_club_registration_workspace',{p_org:org})
    const item = inbox.submissions.find(entry => entry.id===submission)
    assert.equal(item.approved_at,null)
    assert.ok(item.photo_path)
    assert.equal(sql(`select count(*) from public.club_squad_members where organisation_id=${iso(org)}`),'0')
    const owningDownload = await staff.client.storage.from('club-registration-photos').download(item.photo_path)
    assert.equal(owningDownload.error,null)
    assert.ok(owningDownload.data.size>0)
    const crossDownload = await other.client.storage.from('club-registration-photos').download(item.photo_path)
    assert.ok(crossDownload.error)
    const publicDownload = await fetch(url+'/storage/v1/object/public/club-registration-photos/'+item.photo_path)
    assert.equal(publicDownload.ok,false)
    const crossInbox = await other.client.rpc('list_club_registration_workspace',{p_org:org})
    assert.equal(crossInbox.error?.code,'42501')
    const member = await rpc(staff.client,'approve_club_registration',{p_org:org,p_submission:submission})
    assert.equal(await rpc(staff.client,'approve_club_registration',{p_org:org,p_submission:submission}),member)

    const squadRegistration = await rpc(staff.client,'get_squad_digital_registration',{p_org:org,p_member:member})
    assert.equal(squadRegistration.photoPath,item.photo_path)
    assert.equal(await rpc(other.client,'get_squad_digital_registration',{p_org:org,p_member:member}),null)
    const individual = await issue(guardian.email,true)
    assert.equal(await rpc(other.client,'get_club_registration_context',{p_secret:individual.secret}),null)
    const automatic = await submit(individual,'Sibling',false)
    assert.match(automatic.text,/Registration complete/)
    assert.equal(sql(`select count(*) from public.club_squad_members where organisation_id=${iso(org)}`),'2')
    assert.equal(sql(`select count(distinct g.contact_id) from public.club_calendar_guardians g
        join public.club_players p on p.id=g.player_id where p.organisation_id=${iso(org)} and g.revoked_at is null`),'1')
    const reviewLink = await issue(null,false)
    const flagged = await rpc(guardian.client,'submit_individual_registration_with_participant_sex',{
        ...reviewed.payload,p_secret:reviewLink.secret,p_request:randomUUID(),p_first:'Needs correction',
    })
    const review = { p_org:org,p_submission:flagged,p_decision:'correction_requested',p_reason:'Synthetic correction reason' }
    const crossDecision = await other.client.rpc('record_club_registration_review',review)
    assert.equal(crossDecision.error?.code,'42501')
    await rpc(staff.client,'record_club_registration_review',review)
    let decisions = await rpc(staff.client,'list_club_registration_workspace',{p_org:org})
    assert.equal(decisions.submissions.find(row=>row.id===flagged).review_state,'correction_requested')
    const matchedGuardian = decisions.submissions.find(row=>row.id===flagged).guardian_matches[0].id
    const cannotApprove = await staff.client.rpc('approve_club_registration',{p_org:org,p_submission:flagged,p_existing_guardian:matchedGuardian})
    assert.equal(cannotApprove.error?.code,'22023')
    const correction = (await rpc(staff.client,'issue_club_registration_correction',{p_org:org,p_submission:flagged}))[0]
    assert.equal(await rpc(client(publicKey),'can_start_registration_account',{p_secret:correction.secret,p_email:other.email}),false)
    assert.equal(await rpc(client(publicKey),'can_start_registration_account',{p_secret:correction.secret,p_email:guardian.email}),true)
    const corrected = await rpc(guardian.client,'submit_individual_registration_with_participant_sex',{
        ...reviewed.payload,p_secret:correction.secret,p_request:randomUUID(),p_first:'Needs correction',
    })
    assert.notEqual(corrected,flagged)
    assert.equal(await rpc(guardian.client,'get_club_registration_receipt',{p_receipt:corrected}),'submitted')
    const afterCorrection = await staff.client.rpc('issue_club_registration_correction',{p_org:org,p_submission:flagged})
    assert.equal(afterCorrection.error?.code,'22023')
    await rpc(staff.client,'record_club_registration_review',{...review,p_decision:'rejected',p_reason:'Synthetic rejection'})
    decisions = await rpc(staff.client,'list_club_registration_workspace',{p_org:org})
    assert.equal(decisions.submissions.find(row=>row.id===flagged).review_state,'rejected')
    assert.equal(sql(`select count(*) from public.club_squad_members where organisation_id=${iso(org)}`),'2')
    const issueAdult = async (teamId, min, cutoff) => staff.client.rpc('issue_club_registration_with_eligibility', {
        p_org:org,p_team:teamId,p_season:season,p_declaration:declaration,p_expires_at:new Date(Date.now()+3600000).toISOString(),
        p_invite_email:null,p_auto_register:false,p_registration_mode:'adult',p_minimum_age:min,p_maximum_age:null,p_age_cutoff:cutoff,
    })
    assert.equal((await issueAdult(team,null,null)).error?.code,'22023')
    const adultOptions = await issueAdult(adultTeam,null,null)
    assert.equal(adultOptions.error,null)
    const adultPayload = {...reviewed.payload,p_secret:adultOptions.data[0].secret,p_request:randomUUID(),
        p_first:'Adult local player',p_dob:null,p_relationship:'self',p_guardian:'Adult Synthetic'}
    const minor = await guardian.client.rpc('submit_individual_registration_with_participant_sex',{...adultPayload,p_dob:'2013-04-03'})
    assert.equal(minor.error?.code,'22023')
    const adultReceipt = await rpc(guardian.client,'submit_individual_registration_with_participant_sex',adultPayload)
    const adultMember = await rpc(staff.client,'approve_club_registration',{p_org:org,p_submission:adultReceipt})
    assert.equal(sql(`select p.squad_age_classification from public.club_players p join public.club_squad_members sm
        on sm.player_id=p.id where sm.id=${iso(adultMember)} and sm.team_id=${iso(adultTeam)}`),'adult')
    const veterans = await issueAdult(adultTeam,35,'2026-12-01')
    assert.equal(veterans.error,null)
    const restricted = {...adultPayload,p_secret:veterans.data[0].secret,p_first:'Veteran local player',p_request:randomUUID()}
    assert.equal((await guardian.client.rpc('submit_individual_registration_with_participant_sex',restricted)).error?.code,'22023')
    assert.equal((await guardian.client.rpc('submit_individual_registration_with_participant_sex',{...restricted,p_dob:'2001-01-01'})).error?.code,'22023')
    assert.ok(await rpc(guardian.client,'submit_individual_registration_with_participant_sex',{...restricted,p_dob:'1985-01-01'}))
    const contactOptions = {...restricted,p_dob:'1985-01-01',p_first:'Another Veteran',p_request:randomUUID(),
        p_alternative_whatsapp:'07700 900188',p_preferred_channel:'whatsapp'}
    const separateApplicant = await account('preferences')
    const changed = await rpc(separateApplicant.client,'submit_individual_registration_with_participant_sex',{...contactOptions,p_applicant_email:separateApplicant.email})
    const snapshot = await rpc(staff.client,'list_club_registration_workspace',{p_org:org})
    const application = snapshot.submissions.find(row=>row.id===changed)
    assert.equal(application.preferred_channel,'whatsapp')
    assert.equal(application.alternative_whatsapp,'+447700900188')
    assert.equal(await rpc(staff.client,'club_registration_approval_default',{p_org:org,p_policy:'review'}),'review')
    const individualReviewOnly = await issue(separateApplicant.email,true)
    const awaitingReview = await rpc(separateApplicant.client,'submit_individual_registration_with_participant_sex',{
        ...reviewed.payload,p_applicant_email:separateApplicant.email,p_secret:individualReviewOnly.secret,p_request:randomUUID(),p_first:'Policy review fixture',
    })
    assert.equal(await rpc(separateApplicant.client,'get_club_registration_receipt',{p_receipt:awaitingReview}),'submitted')
    const crossPolicy = await other.client.rpc('club_registration_approval_default',{p_org:org,p_policy:'verified_individual'})
    assert.equal(crossPolicy.error?.code,'42501')
    console.log('Additional signed-in checks passed: correction resubmission, verified-account email matching and review-only club defaults.')
    console.log('Additional local acceptance passed: camera fallback, correction request, rejection, adult without DOB, youth denial and veterans cutoff.')
    console.log('Signed-in local Academy acceptance passed: club review, individual auto-enrolment, duplicate protection, verified sibling reuse, private photo, cross-tenant denial.')
} finally {
    await browser.close()
    await server.close()
}
