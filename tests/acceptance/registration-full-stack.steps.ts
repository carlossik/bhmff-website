import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { createClient } from '@supabase/supabase-js'
import { chromium, firefox, webkit, devices } from 'playwright'
import { createServer } from 'vite'
import { Before, After, Given, When, Then } from '@cucumber/cucumber'

const origin = 'http://127.0.0.1:57321'
const container = 'supabase_db_thq-academy-registration-uat'
const syntheticName = 'Synthetic Guardian'
const medicalDetails = 'Synthetic asthma management plan'
const phone = '+447400123456'
const changedPhone = '+447400123457'
const lostEdit = 'Cancelled Synthetic Guardian'
const quoted = (id: string) => {
    assert.match(id, /^[0-9a-f-]{36}$/)
    return "'" + id + "'"
}

function sql(statement: string) {
    const result = spawnSync('docker', ['exec','-i',container,'psql','-U','postgres','-XqAt','-v','ON_ERROR_STOP=1'], {
        input:statement,encoding:'utf8',timeout:30000,
    })
    assert.equal(result.status,0,'Local fixture database operation failed')
    return result.stdout.trim()
}

const client = (key: string) => createClient(origin,key,{auth:{persistSession:false,autoRefreshToken:false}})
async function rpc(user, name: string, args) {
    const result = await user.rpc(name,args)
    assert.equal(result.error,null,name+' failed: '+(result.error?.code ?? ''))
    return result.data
}
async function account(service,key: string,label: string) {
    const email='academy-closure-'+label+'-'+randomUUID()+'@example.invalid'
    const password=randomUUID()
    const {data,error}=await service.auth.admin.createUser({email,password,email_confirm:true})
    assert.equal(error,null,'Synthetic local account creation failed')
    const user=client(key)
    assert.equal((await user.auth.signInWithPassword({email,password})).error,null,'Local Auth sign-in failed')
    return {id:data.user.id,email,user}
}

Before({tags:'@local-api'},function () {
    assert.equal(process.env.VITE_SUPABASE_URL,origin,'Require the pinned disposable loopback stack')
    assert.equal(process.env.VITE_REGISTRATION_PREVIEW_BACKEND_ORIGIN,origin)
    assert.equal(process.env.THQ_LOCAL_FULL_STACK,'1','Require explicit disposable stack opt-in')
    assert.ok(process.env.VITE_SUPABASE_ANON_KEY && process.env.THQ_LOCAL_TEST_SERVICE_KEY)
    assert.equal(sql("select to_regprocedure('public.reconcile_registration_outcome_claims(text)') is not null"),'t')
})

Given('a synthetic Academy invitation and authenticated guardian', async function () {
    const key=process.env.VITE_SUPABASE_ANON_KEY!
    this.service=client(process.env.THQ_LOCAL_TEST_SERVICE_KEY!)
    this.anon=client(key)
    ;[this.staff,this.guardian,this.other]=await Promise.all(['staff','guardian','other'].map(name=>account(this.service,key,name)))
    this.org=randomUUID()
    this.team=randomUUID()
    this.season=randomUUID()
    this.rival=randomUUID()
    this.previousPilot=sql('select organisation_id::text || chr(58) || enabled::text from public.club_registration_pilot where singleton;')
    sql(`begin;
select set_config('request.jwt.claim.role','service_role',true);
insert into public.organisations(id,name,slug,organisation_type,status,subscription_status,subscription_plan,enabled_modules)
values(${quoted(this.org)},'Synthetic Closure Academy FC','closure-'||${quoted(this.org)},'club','active','active','professional',array['Squad','Communications','Calendar']),
(${quoted(this.rival)},'Synthetic Rival','closure-'||${quoted(this.rival)},'club','active','active','professional',array['Squad']);
insert into public.profiles(id,active) values (${quoted(this.staff.id)},true),(${quoted(this.other.id)},true)
on conflict(id) do update set active=true;
insert into public.organisation_memberships(organisation_id,user_id,role,active)
values(${quoted(this.org)},${quoted(this.staff.id)},'super_admin',true),(${quoted(this.rival)},${quoted(this.other.id)},'super_admin',true);
insert into public.teams(id,organisation_id,name,age_group) values(${quoted(this.team)},${quoted(this.org)},'Synthetic U15','U15');
insert into public.club_seasons(id,organisation_id,name,season_label,status) values(${quoted(this.season)},${quoted(this.org)},'Closure season','2026/27','active');
insert into public.club_team_seasons(organisation_id,team_id,season_id) values(${quoted(this.org)},${quoted(this.team)},${quoted(this.season)});
insert into public.club_registration_pilot(organisation_id,enabled) values(${quoted(this.org)},true)
on conflict(singleton) do update set organisation_id=excluded.organisation_id,enabled=true;
commit;`)
    this.declaration=await rpc(this.staff.user,'add_club_registration_declaration',{
        p_org:this.org,p_version:'Closure fixture',p_text:'I am authorised and confirm these synthetic details.',
    })
    const [invitation]=await rpc(this.staff.user,'issue_club_registration_link',{
        p_org:this.org,p_team:this.team,p_season:this.season,p_declaration:this.declaration,
        p_expires_at:new Date(Date.now()+3600000).toISOString(),p_invite_email:null,p_auto_register:false,
    })
    this.secret=invitation.secret
    const profile=process.env.THQ_ACCEPTANCE_BROWSER || 'chromium'
    const engine={chromium,firefox,webkit}[profile]
    assert.ok(engine)
    this.browser=await engine.launch()
    const reviewPreview={
        name:'synthetic-closure-review',
        configureServer(vite) { vite.middlewares.use('/__closure_review',async (_request,response)=>{
            const html='<main id="root"></main><script type="module" src="/__closure-review.mjs"></script>'
            response.setHeader('Content-Type','text/html')
            response.end(await vite.transformIndexHtml('/__closure_review',html))
        }) },
        resolveId: id=>id==='/__closure-review.mjs'?'\0closure-review':undefined,
        load: id=>id==='\0closure-review'?[
            "import {createElement} from 'react'",
            "import {createRoot} from 'react-dom/client'",
            "import {ClubRegistrations} from '/src/components/admin/Registrations/ClubRegistrations.tsx'",
            "import '/src/styles.css'",
            "createRoot(document.getElementById('root')).render(createElement(ClubRegistrations,{organisationId:"+JSON.stringify(this.org)+"}))",
        ].join('\n'):undefined,
    }
    this.server=await createServer({server:{host:'127.0.0.1',port:0},logLevel:'error',plugins:[reviewPreview]})
    await this.server.listen()
    const app='http://127.0.0.1:'+this.server.httpServer.address().port
    this.app=app
    this.page=await this.browser.newPage({...profile==='webkit'?devices['iPhone 13']:{viewport:{width:1280,height:900}},
        recordVideo:{dir:this.evidence}})
    // Keep all provider and external traffic outside the browser. Loopback requests continue unchanged.
    await this.page.route('**/*',route => {
        const target=new URL(route.request().url()).origin
        return target===origin || target===app ? route.continue() : route.abort()
    })
    const session=(await this.guardian.user.auth.getSession()).data.session
    assert.equal(session?.user.email,this.guardian.email)
    await this.page.addInitScript(session=>{
        if(!localStorage.getItem('sb-127-auth-token'))localStorage.setItem('sb-127-auth-token',JSON.stringify(session))
    },session)
    await this.page.goto(app+'/register/player#token='+this.secret)
    await this.page.getByRole('heading',{name:'Synthetic Closure Academy FC',exact:true}).waitFor()
    this.attach(JSON.stringify({browser:profile,version:this.browser.version(),viewport:this.page.viewportSize(),organisation:this.org,team:this.team,season:this.season}),'application/json')
})

const next = page => page.getByRole('button',{name:'Continue',exact:true}).click()
When('the guardian records player details and attaches a private photograph',async function() {
    const page=this.page
    await page.getByRole('button',{name:'Start registration'}).click()
    await page.getByLabel('First name').fill('Synthetic')
    await page.getByLabel('Last name').fill('Closure Player')
    await page.getByLabel('Prefer not to say').check()
    const birth=new Date()
    birth.setUTCFullYear(birth.getUTCFullYear()-14)
    await page.getByLabel('Date of birth').fill(birth.toISOString().slice(0,10))
    await page.getByLabel('Postcode',{exact:true}).fill('SW1A 1AA')
    await page.getByLabel('Address line 1').fill('1 Synthetic Lane')
    await page.getByLabel('Town or city').fill('London')
    const jpeg=await page.evaluate(()=>{
        const canvas=document.createElement('canvas')
        canvas.width=canvas.height=48
        const drawing=canvas.getContext('2d')!
        drawing.fillStyle='#285f40'
        drawing.fillRect(0,0,48,48)
        return canvas.toDataURL('image/jpeg').split(',')[1]
    })
    await page.locator('input[type=file]').first().setInputFiles({name:'synthetic.jpg',mimeType:'image/jpeg',buffer:Buffer.from(jpeg,'base64')})
    await page.getByRole('button',{name:'Use cropped photograph'}).click()
    await next(page)
})

When('the guardian records contact, medical and media choices',async function() {
    const page=this.page
    await page.getByLabel('Parent or guardian full name').fill(syntheticName)
    await page.getByLabel('Relationship to player').selectOption('parent')
    await page.getByRole('radio',{name:'Email',exact:true}).check()
    await page.getByLabel('Email address').fill(this.guardian.email)
    await page.getByLabel('Mobile or telephone',{exact:true}).fill(phone)
    await page.getByLabel('I agree to receive operational email').check()
    await next(page)
    await page.getByRole('heading',{name:'Emergency contacts',exact:true}).waitFor()
    await next(page)
    await page.getByRole('radio',{name:'Yes',exact:true}).check()
    await page.getByLabel('Medical details and precautions').fill(medicalDetails)
    await next(page)
    const choices=await page.getByRole('region',{name:'Media permission choices'}).getByRole('group').all()
    for (const choice of choices) await choice.getByText('No',{exact:true}).click()
    await choices[0].getByText('Yes',{exact:true}).click()
    await page.getByRole('button',{name:'Continue to review'}).click()
})

When('the guardian saves a review edit and cancels another',async function() {
    const page=this.page
    await page.getByText(medicalDetails,{exact:true}).waitFor()
    await page.getByRole('button',{name:'Edit Parent or guardian details'}).click()
    await page.getByLabel('Mobile or telephone',{exact:true}).fill(changedPhone)
    await page.getByRole('button',{name:'Save and return to review'}).click()
    await page.getByText(changedPhone,{exact:true}).first().waitFor()
    await page.getByRole('button',{name:'Edit Parent or guardian details'}).click()
    await page.getByLabel('Parent or guardian full name').fill(lostEdit)
    await page.getByRole('button',{name:/Cancel and return to review/}).click()
    assert.equal(await page.getByText(lostEdit,{exact:true}).count(),0)
    await page.getByRole('img',{name:/player photograph/i}).waitFor()
})

When('the guardian signs the declaration and submits',async function() {
    const page=this.page
    await page.getByLabel(/I confirm I am authorised/).check()
    await page.getByLabel('Electronic signature').fill(syntheticName)
    const photograph=page.waitForResponse(response=>response.url().endsWith('/functions/v1/club-registration-photo') && response.request().method()==='POST')
    const received=page.waitForResponse(response=>response.url().endsWith('/rpc/submit_public_registration_with_participant_sex'))
    await page.getByRole('button',{name:'Submit application'}).click()
    const photoResponse=await photograph
    assert.ok(photoResponse.ok(),'Photo upload returned HTTP '+photoResponse.status())
    const response=await received
    if (!response.ok()) {
        const failure=await response.json()
        assert.fail('Submission returned HTTP '+response.status()+' ('+failure.code+'): '+failure.message)
    }
    const request=response.request().postDataJSON()
    this.requestId=request.p_request
    this.submission=await response.json()
    await page.getByRole('heading',{name:'Application submitted'}).waitFor()
    this.attach(JSON.stringify({submission:this.submission,request:this.requestId,apiStatus:response.status()}),'application/json')
})

Then('the verified submission can be claimed and held without sending',async function() {
    const args={p_secret:this.secret,p_request:this.requestId,p_submission:this.submission}
    const challenge=await rpc(this.service,'issue_public_registration_email_challenge',args)
    assert.ok(challenge?.code,'Local challenge generation failed')
    // A synthetic test sink uses the code directly. No SMTP or provider is contacted.
    assert.equal(await rpc(this.guardian.user,'verify_public_registration_email',{...args,p_code:challenge.code}),true)
    sql(`insert into public.communication_settings(organisation_id,email_enabled,whatsapp_enabled)
values(${quoted(this.org)},true,false) on conflict(organisation_id) do update set email_enabled=true,whatsapp_enabled=false;`)
    const job=await rpc(this.service,'claim_registration_outcome_delivery',{p_channel:'email'})
    assert.equal(job?.submission_id,this.submission)
    assert.equal(await rpc(this.service,'finish_leased_registration_outcome',{
        p_delivery:job.id,p_claimed_at:job.claimed_at,p_status:'blocked',p_detail:'Synthetic acceptance provider disabled',
    }),true)
    this.delivery=job.id
})

Then('staff can review, approve and find exactly one enrolment',async function() {
    const workspace=await rpc(this.staff.user,'list_club_registration_workspace',{p_org:this.org})
    this.application=workspace.submissions.find(row=>row.id===this.submission)
    assert.ok(this.application?.photo_path)
    const rejected=await this.other.user.rpc('approve_verified_public_registration',{p_org:this.org,p_submission:this.submission,p_authority_reviewed:true})
    assert.ok(rejected.error,'Cross-tenant staff unexpectedly approved an application')
    const approval={p_org:this.org,p_submission:this.submission,p_existing_guardian:null,p_authority_reviewed:true}
    const staffSession=(await this.staff.user.auth.getSession()).data.session
    this.staffPage=await this.browser.newPage({viewport:{width:1280,height:900}})
    await this.staffPage.route('**/*',route => {
        const target=new URL(route.request().url()).origin
        return target===origin || target===this.app ? route.continue() : route.abort()
    })
    await this.staffPage.addInitScript(session=>localStorage.setItem('sb-127-auth-token',JSON.stringify(session)),staffSession)
    await this.staffPage.goto(this.app+'/__closure_review')
    await this.staffPage.getByRole('button',{name:/Synthetic Closure Player/}).click()
    await this.staffPage.getByText('Emergency contacts',{exact:true}).waitFor()
    await this.staffPage.getByLabel(/I checked guardian authority/).check()
    const approved=this.staffPage.waitForResponse(response=>/\/rpc\/approve_(staff_reviewed|club)_registration$/.test(response.url()))
    await this.staffPage.getByRole('button',{name:'Approve and register player'}).click()
    const response=await approved
    assert.ok(response.ok(),'Staff approval API returned HTTP '+response.status())
    this.member=await response.json()
    assert.equal(await rpc(this.staff.user,'approve_verified_public_registration',approval),this.member)
    const stored=JSON.parse(sql(`select to_jsonb(r) from public.club_registration_submissions r where id=${quoted(this.submission)};`))
    assert.equal(stored.member_id,this.member)
    assert.equal(stored.applicant_email,this.guardian.email)
    assert.equal(stored.guardian_name,syntheticName)
    assert.equal(stored.signature_name,syntheticName)
    assert.equal(stored.guardian_mobile,changedPhone)
    assert.equal(stored.public_intake_details.emergencyPrimary.phone,changedPhone)
    assert.equal(stored.public_intake_details.medical.details,medicalDetails)
    assert.equal(Object.values(stored.public_intake_details.media).filter(Boolean).length,1)
    assert.equal(sql(`select count(*) from public.club_squad_members
        where player_id=(select player_id from public.club_squad_members where id=${quoted(this.member)})
          and organisation_id=${quoted(this.org)} and team_id=${quoted(this.team)} and season_id=${quoted(this.season)};`),'1')
    this.attach(JSON.stringify({submission:this.submission,member:this.member,team:this.team,season:this.season}),'application/json')
})

Then('only authorised staff can retrieve its photograph',async function() {
    const profile=await rpc(this.staff.user,'get_squad_digital_registration',{p_org:this.org,p_member:this.member})
    assert.equal(profile.photoPath,this.application.photo_path)
    const result=await this.staff.user.storage.from('club-registration-photos').download(profile.photoPath)
    assert.ok(!result.error && result.data?.size>0,'Authorised private photo download failed')
    for (const user of [this.other.user,this.anon]) {
        assert.ok((await user.storage.from('club-registration-photos').download(profile.photoPath)).error,'Private photo was exposed')
    }
    this.attach(JSON.stringify({submission:this.submission,photoBytes:result.data.size,privateAccess:true}),'application/json')
})

Then('the submission and approval have outcome records with delivery held',async function() {
    const events=JSON.parse(sql(`select json_agg(outcome order by occurred_at) from public.club_registration_outcome_events where submission_id=${quoted(this.submission)};`))
    assert.deepEqual(events,['submitted','enrolled'])
    assert.equal(sql(`select status from public.club_registration_outcome_deliveries where id=${quoted(this.delivery)} and message_id is null;`),'blocked')
    // Manual creation of a reusable-link guardian preserves the club contact's messaging restrictions.
    assert.equal(await rpc(this.service,'claim_registration_outcome_delivery',{p_channel:'email'}),null)
    this.attach(JSON.stringify({submission:this.submission,events,delivery:this.delivery,status:'blocked',providerCalled:false}),'application/json')
})

After({tags:'@local-api'},async function({result}) {
    try {
        const video=this.page?.video()
        if (result?.status==='FAILED' && this.page) {
            const image=await (this.staffPage ?? this.page).screenshot({fullPage:true})
            this.attach(image,'image/png')
        }
        await this.page?.context().close()
        if (result?.status==='PASSED') await video?.delete()
    } finally {
        await this.browser?.close()
        await this.server?.close()
        if(this.org) {
            sql(`update public.communication_settings set email_enabled=false,whatsapp_enabled=false where organisation_id=${quoted(this.org)};`)
            const [org,enabled]=(this.previousPilot ?? '').split(':')
            if (org && ['true','false'].includes(enabled)) sql(`update public.club_registration_pilot set organisation_id=${quoted(org)},enabled=${enabled} where singleton;`)
        }
    }
})
