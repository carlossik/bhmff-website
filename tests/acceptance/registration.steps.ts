import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { After, AfterAll, Before, BeforeAll, Given, Then, When, World, setDefaultTimeout } from '@cucumber/cucumber'
import { buildMultiSportReport } from '../quality/multi-sport-report.mjs'

const evidence = resolve(process.env.THQ_ACCEPTANCE_ARTIFACTS || 'test-results/registration-acceptance')
const profile = process.env.THQ_ACCEPTANCE_BROWSER || 'chromium'
const selectedTags = process.env.THQ_ACCEPTANCE_TAGS || ''
const commit = execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim()
const checks = new Map<string, { check: { id: string; scope: string; module: string; defects: string[] }; status: string }>()
setDefaultTimeout(150_000)

BeforeAll(() => {
    assert.ok(['chromium','firefox','webkit'].includes(profile),'Use chromium, firefox or webkit')
    mkdirSync(evidence,{recursive:true})
    const feature = ['registration','registration-full-stack','squad-import'].map(name=>readFileSync('tests/acceptance/'+name+'.feature','utf8')).join('\n')
    for (const match of feature.matchAll(/^ *(?<tags>@[^\n]+)\n *Scenario: (?<scenario>[^\n]+)/gm)) {
        const id = match.groups!.scenario.trim()
        const module = match.groups!.tags.includes('@communications-parity') ? 'Communications' : match.groups!.tags.includes('@CR-007') ? 'Squad' : 'Registration'
        checks.set(id,{check:{id,scope:'shared',module,defects:match.groups!.tags.match(/(?:REG|CR)-\d+/g) ?? []},status:'unexecuted'})
    }
})

Before(function ({ pickle }) {
    this.evidence = resolve(evidence,pickle.name.toLowerCase().replace(/[^a-z]+/g,'-'))
    mkdirSync(this.evidence,{recursive:true})
})

Given('the synthetic acceptance environment is ready', function () {
    assert.ok(!process.env.THQ_ACCEPTANCE_PRODUCTION,'Production is excluded from this suite')
})

function run(world: World, executable: string, args: string[], input?: string) {
    const result = spawnSync(executable,args,{
        encoding:'utf8',input,timeout:125_000,
        env:{...process.env,REGISTRATION_WEBKIT:profile==='webkit'?'1':'0',REGISTRATION_FIREFOX:profile==='firefox'?'1':'0',THQ_BROWSER_EVIDENCE:world.evidence},
    })
    // Test logs may contain a failed request or capability. Only attach structured process metadata.
    const browser = result.stdout?.match(/Playwright browser (Chromium|Firefox|WebKit) ([0-9.]+)/)
    world.attach(JSON.stringify({profile,browserVersion:browser?.[2],commit,selection:selectedTags,exit:result.status,signal:result.signal,attempts:1}), 'application/json')
    assert.equal(result.status,0,result.error?.code || 'The focused assertion suite failed. See local diagnostics.')
    world.assertionsPassed = true
}

When('youth, adult and veterans applicants complete their journeys using the selected browser', function () {
    run(this,process.execPath,['--test','tests/quality/registration-age-journeys.browser.test.mjs'])
})
When('staff open the Communications composer for registration and correction links', function () {
    run(this,process.execPath,['--test','tests/quality/registration-distribution.browser.test.mjs'])
})
When('registration outcome dispatch is exercised with mocked providers', function () {
    run(this,process.execPath,['--test','tests/quality/registration-outcome-dispatch.test.mjs'])
})
When('the reconciled Communications implementation is checked for production parity', function () {
    run(this,process.execPath,['--test','tests/quality/communications-v94-parity.test.mjs'])
    run(this,'deno',['test','--no-lock','--node-modules-dir=none','--allow-env',
        ...['webhookEndpoint','endpointAccess','readinessDetail','clubWhatsApp','reusableTemplateCore']
            .map(name=>'tests/whatsapp/'+name+'.test.ts')])
})
When('submissions, review decisions and deliveries are exercised in a rollback-only database transaction', function () {
    const migrations = readdirSync('supabase/migrations').filter(name => /^2026122000(58|61|63|64|65|66|67)00_/.test(name))
    assert.equal(migrations.length,7)
    const files = migrations.map(name => 'supabase/migrations/'+name).concat([
        'tests/security/registration_communications_scope_smoke.sql','tests/security/registration_age_review_smoke.sql',
        'tests/security/registration_outcome_dispatch_smoke.sql',
    ])
    const installed = spawnSync('docker',['exec','-i','supabase_db_thq-academy-registration-uat',
        'psql','-U','postgres','-XqAt','-c',"select to_regprocedure('public.reconcile_registration_outcome_claims(text)') is not null"],{encoding:'utf8'})
    assert.equal(installed.status,0,'Cannot inspect the disposable database')
    const fixtureFiles = installed.stdout.trim()==='t' ? files.slice(migrations.length) : files
    const sql = 'begin;\n'+fixtureFiles.map(file=>readFileSync(file,'utf8').replace(/^\s*(begin|commit);\s*$/gmi,'')).join('\n')+'\nrollback;'
    // Fixed disposable local container only. No linked CLI, production URL or network database credentials.
    run(this,'docker',['exec','-i','supabase_db_thq-academy-registration-uat','psql','-U','postgres','-Xq','-v','ON_ERROR_STOP=1'],sql)
})

Then(/^the (review, safeguarding, amendment and photograph|composer, recipient restrictions and copy|consent, idempotency and provider|isolation, eligibility, enrolment and recovery|live routes, permissions and provider contract) assertions pass$/, function (_assertionGroup: string) {
    assert.equal(this.assertionsPassed,true)
})

After(function ({ pickle, result, willBeRetried }) {
    const status = result?.status
    const item = checks.get(pickle.name)
    if (item) item.status = status==='PASSED' ? 'passed' : status==='SKIPPED' ? 'skipped' : status==='FAILED' ? 'failed' : 'blocked'
    if (status!=='FAILED') return
    this.attach(JSON.stringify({scenario:pickle.name,defects:pickle.tags.map(tag=>tag.name).filter(tag=>tag.startsWith('@REG-')),profile,commit,willBeRetried}), 'application/json')
    for (const name of readdirSync(this.evidence)) {
        if (name.endsWith('.png')) this.attach(readFileSync(resolve(this.evidence,name)), 'image/png')
        if (name.endsWith('.json')) this.attach(readFileSync(resolve(this.evidence,name),'utf8'),'application/json')
        if (name.endsWith('.zip') || name.endsWith('.webm')) this.attach(name,'text/plain')
    }
})

AfterAll(() => {
    const entries=[...checks.values()]
    const report=buildMultiSportReport({
        catalogue:entries.map(item=>item.check),
        results:entries.map(item=>({id:item.check.id,status:item.status})),
        sports:[],
    })
    writeFileSync(resolve(evidence,'quality.json'),JSON.stringify({commit,profile,environment:'synthetic-local',...report},null,2))
})

When('staff review a synthetic squad CSV', function () {
    run(this,process.execPath,['--test','tests/quality/club-squad-import.test.mjs'])
})

When('staff use the template and online assistant to prepare and confirm a roster', function () {
    run(this,process.execPath,['--test','--test-name-pattern=CR-007','tests/quality/squad-registration.browser.test.mjs'])
})

Then('the workbook and import browser assertions pass',function () {
    assert.equal(this.assertionsPassed,true)
})

Then('authorised imports preserve sibling links and identifier values and reject invalid batches atomically', function () {
    const paths = [
        'supabase/migrations/20261220006800_player_external_identifiers.sql',
        'supabase/migrations/20261220007100_club_squad_atomic_import.sql',
        'tests/security/club_squad_atomic_import.sql',
    ]
    const args=['exec','-i','supabase_db_thq-academy-registration-uat','psql','-Xq','-v','ON_ERROR_STOP=1','-U','supabase_admin','-d','postgres']
    const existing=spawnSync('docker',[...args,'-At','-c',"select to_regclass('public.player_external_identifiers') is not null"],{encoding:'utf8'})
    assert.equal(existing.status,0,'The pinned disposable Academy stack is required')
    const files=existing.stdout.trim()==='t'?paths.slice(1):paths
    const statements=files.map(file=>readFileSync(file,'utf8').replace(/^\s*(begin|commit|rollback);\s*$/gmi,'')).join('\n')
    run(this,'docker',args,'begin;\n'+statements+'\nrollback;')
})