import {execFileSync,spawnSync} from 'node:child_process'
import {mkdirSync,readFileSync,existsSync} from 'node:fs'
import {resolve} from 'node:path'
import {createRequire} from 'node:module'
import {inventory,cucumberResult} from './inventory.mjs'
import {chromium,firefox,webkit} from 'playwright'
import checks from './catalogue.mjs'
import {report} from './report.mjs'
const args=process.argv.slice(2)
const run=args.includes('--run')
if(run&&args.includes('--plan'))throw Error('Choose plan or run')
const only=args.find(x=>x.startsWith('--only='))?.slice(7).split(',')
if(args.some(x=>!['--plan','--run'].includes(x)&&!x.startsWith('--only='))||only?.some(id=>!checks.some(c=>c.id===id)))throw Error('Unknown flag or check')
if(process.env.THQ_ACCEPTANCE_PRODUCTION)throw Error('Production excluded')
const git=(...a)=>execFileSync('git',a,{encoding:'utf8'}).trim()
const base=Object.fromEntries(Object.entries(process.env).filter(([k])=>/^(PATH|PATHEXT|HOME|USERPROFILE|APPDATA|LOCALAPPDATA|TEMP|TMP|TMPDIR|SYSTEMROOT|WINDIR|COMSPEC|LANG|PLAYWRIGHT_CHROME|PLAYWRIGHT_BROWSERS_PATH|DENO_DIR)$/i.test(k)))
const started=new Date().toISOString()
const root=resolve('test-results/regression',started.replace(/[:.]/g,'-'))
const meta={commit:git('rev-parse','HEAD'),tree:git('status','--porcelain')?'modified':'clean',environment:'synthetic-local',mode:run?'execution':'plan',started,node:process.version,platform:process.platform+'-'+process.arch,playwright:createRequire(import.meta.url)('playwright/package.json').version,browser:'chromium'}
if(run&&checks.some(c=>(!only||only.includes(c.id))&&(c.type==='basketball'||c.type==='cucumber'||String(c.target).includes('.browser.')))){
    // Capture the installed version without starting a test or opening the network.
    const manifest=resolve(createRequire(import.meta.url).resolve('playwright-core/package.json'),'..','browsers.json')
    if(existsSync(manifest))meta.chromiumBuild=JSON.parse(readFileSync(manifest,'utf8')).browsers.find(b=>b.name==='chromium')?.browserVersion??'unknown'
    meta.browserSource=base.PLAYWRIGHT_CHROME?'configured executable where supported':'Playwright default'
}
const plan=inventory(checks)
const results=[]
mkdirSync(root,{recursive:true})
const save=()=>report(root,meta,checks,results,plan)
const read=f=>existsSync(f)?readFileSync(f,'utf8'):''
const shell=(exe,argv,env=base)=>spawnSync(exe,argv,{env,encoding:'utf8',timeout:240000,maxBuffer:12*1024*1024})
function execute(c){
    const dir=resolve(root,c.id)
    const env={...base,THQ_ACCEPTANCE_ARTIFACTS:dir,THQ_SYNTHETIC_EVIDENCE:dir,THQ_ACCEPTANCE_BROWSER:c.browser??'chromium'}
    const block=reason=>({status:'blocked',reason})
    if(c.gate==='season'&&!read('tests/acceptance/club-parity.feature').includes('@club-setup'))return block('Awaiting 0967d9f')
    if(c.gate==='fcfs'){
        const src=read('tests/security/rec-staff-auth.test.ts')
        if(!src.includes('--'+c.target)||(c.target==='claims'&&!src.includes('club_finance_recalculate_charge')))return block('Pending '+(c.target==='claims'?'14bb865':'FCFS integration'))
    }
    if(c.gate==='sport'&&!read('tests/multi-sport-auth.cjs').includes('--browser'))return block('Awaiting 9edf38f')
    if(c.gate && c.gate!=='season'){
        if(process.env.THQ_DISPOSABLE_READY!=='1')return block('Disposable fixtures require explicit readiness')
        const [stack,port]=['finance','fcfs'].includes(c.gate)?['thq-rec-auth-080',59321]:c.gate==='sport'?['thq-contest-060-uat',58321]:['thq-academy-registration-uat',57321]
        if(shell('docker',['inspect','--format','{{.State.Running}}','supabase_db_'+stack]).stdout?.trim()!=='true')return block('Missing local '+stack)
        if(c.gate==='finance')env.THQ_FINANCE_FIXTURES='synthetic-080'
        if(c.gate==='sport')env.THQ_LOCAL_BASKETBALL='1'
        if(!['academy','finance'].includes(c.gate)){
            const prefix='THQ_'+(c.gate==='academy-api'?'ACADEMY':c.gate.toUpperCase())+'_'
            const url='http://127.0.0.1:'+port
            const anon=process.env[prefix+'ANON_KEY'], service=process.env[prefix+'SERVICE_ROLE_KEY']
            if(!anon||!service||process.env[prefix+'URL']!==url)return block('Check local '+prefix+' inputs')
            delete env.THQ_SYNTHETIC_EVIDENCE
            if(c.gate==='academy-api')Object.assign(env,{VITE_SUPABASE_URL:url,VITE_REGISTRATION_PREVIEW_BACKEND_ORIGIN:url,VITE_SUPABASE_ANON_KEY:anon,THQ_LOCAL_TEST_SERVICE_KEY:service,THQ_LOCAL_FULL_STACK:'1'})
            else if(c.gate==='sport')Object.assign(env,{API_URL:url,ANON_KEY:anon,SERVICE_ROLE_KEY:service})
            else Object.assign(env,{SUPABASE_URL:url,SUPABASE_ANON_KEY:anon,SUPABASE_SERVICE_ROLE_KEY:service})
        }
    }
    if(c.type==='auth'){
        const marker={claims:"to_regprocedure('public.reconcile_club_waiver()') is not null and to_regprocedure('public.protect_manual_payment_origin()')",seasons:"to_regprocedure('public.check_new_season_link()')",officials:"to_regprocedure('public.club_staff_reference_check()')",calendar:"to_regprocedure('public.training_attendance_summary(uuid,uuid,uuid)')"}[c.target]
        const sql='select '+marker+' is not null'
        const present=shell('docker',['exec','supabase_db_thq-rec-auth-080','psql','-XqAt','-U','supabase_admin','-d','postgres','-c',sql])
        if(present.stdout?.trim()!=='t')return block('Missing disposable schema prerequisite for '+c.target)
    }
    if(c.type==='cucumber'&&c.target==='@local-squad-import')env.THQ_LOCAL_SQUAD_IMPORT='1'
    const browser=c.type==='basketball'||(c.type==='node'&&c.target.includes('.browser.'))||(c.type==='cucumber'&&!['registration-db','communications','finance-db'].includes(c.id))
    if(browser&&!existsSync(c.browser?({firefox,webkit})[c.browser].executablePath():env.PLAYWRIGHT_CHROME||chromium.executablePath()))return block((c.browser||'Chromium')+' unavailable')
    mkdirSync(dir,{recursive:true})
    let r,tests
    if(c.type==='cucumber'){
        env.THQ_ACCEPTANCE_TAGS=c.target
        r=shell(process.execPath,['node_modules/@cucumber/cucumber/bin/cucumber.js'],env)
        const json=read(resolve(dir,'cucumber.json'))
        if(!json)return r.status===0||r.error?block('Missing Cucumber output'):{status:'failed',reason:'Cucumber process failed'}
        return cucumberResult(JSON.parse(json),plan.scenarios.filter(s=>s.groups.includes(c.id)),r.status)
    }
    if(c.type==='typecheck'){
        const r=shell('deno',['check','--no-lock','--node-modules-dir=none',...c.target],env)
        return r.status===0?{status:'passed'}:{status:'failed',reason:'Run deno check --no-lock --node-modules-dir=none '+c.target.join(' ')}
    }
    if(c.type==='acl'){
        const response=shell('python',[c.target],env)
        if(response.error)return block('Disposable ACL runner unavailable')
        const passed=response.stdout?.match(/rollback passed/g)?.length??0
        return {status:response.status===0&&passed===3?'passed':'failed',tests:{passed},reason:'080 rollback-only ACL comparison'}
    }
    if(c.type==='race'){
        const response=shell('python',[c.target],env)
        if(response.error)return block('Race runner unavailable')
        return response.status===0&&['read committed','repeatable read'].every(i=>response.stdout.includes(i+' one committed, one denied'))
            ?{status:'passed',tests:{passed:2}}:{status:'failed',reason:'Expected both isolation levels'}
    }
    if(c.type==='node'){
        if(!existsSync(c.target))return block('Missing test module')
        r=shell(process.execPath,['--test','--test-reporter=tap',c.target],env)
        const n=label=>Number(r.stdout?.match(new RegExp('^# '+label+' ([0-9]+)','m'))?.[1]??0)
        tests={passed:n('pass'),failed:n('fail'),skipped:n('skipped')+n('todo'),cancelled:n('cancelled')}
        if(tests.cancelled)return {status:'failed',tests,reason:'Cancelled assertions'}
        if(r.status===0&&tests.skipped)return {status:'skipped',tests,reason:'Partial Node run'}
        if(r.status===0&&!/# pass [1-9]/.test(r.stdout))return block('No passing Node assertions')
    }else{
        const local=c.type==='auth'
        r=shell('deno',['test','--no-lock',c.id==='signed-handler'?'--node-modules-dir=none':'--node-modules-dir=manual','--allow-env',...(local?['--allow-net=127.0.0.1:59321','tests/security/rec-staff-auth.test.ts','--','--'+c.target,...(c.target==='claims'?['--private-requests','--manual-origin']:[])]:c.target)],env)
        const clean=(r.stdout??'').replace(/\x1b\[[0-9;]*m/g,'')
        const count=label=>Number(clean.match(new RegExp('([0-9]+) '+label))?.[1]??0)
        tests={passed:count('passed'),failed:count('failed'),skipped:count('ignored')+count('filtered out')}
        if(r.status===0&&tests.skipped)return {status:'skipped',tests,reason:'Deno tests excluded'}
        if(r.status===0&&!tests.passed)return block('No Deno results')
    }
    if(r.error)return block(r.error.code||'Runner unavailable')
    return r.status===0?{status:'passed',tests}:{status:'failed',tests,reason:'Exit '+r.status+' · repeat only '+c.id+' locally'}
}
console.log(root)
save()
if(run)for(const c of checks){
    if(only&&!only.includes(c.id))continue
    const t=Date.now()
    let result
    try{result=execute(c)}catch{result={status:'blocked',reason:'Runner or evidence error'}}
    results.push({id:c.id,...result,ms:Date.now()-t})
    console.log(c.id,result.status,result.reason||'')
    save()
}
const counts=save()
console.log(counts)
if(run&&(counts.blocked||counts.failed||counts.skipped||(!only&&counts.unexecuted)))process.exitCode=1
