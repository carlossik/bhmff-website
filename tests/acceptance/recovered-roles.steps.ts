import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { After, AfterAll, When, Then } from '@cucumber/cucumber'
import { chromium } from 'playwright'
import { createServer } from 'vite'
import { buildMultiSportReport } from '../quality/multi-sport-report.mjs'

const roles = {
    club: ['Dashboard','Club Profile & Website','Teams','Squad','Fixtures','Trial Centre'],
    organiser: ['Dashboard','Competitions','Teams','Fixtures','Results'],
}
const results = new Map<string,string>()
const mocks = {
    OrganisationContext: `export const useOrganisation = () => ({
        currentOrganisation:{ id:'synthetic',organisation_type:location.search==='?club'?'club':'competition_organiser' },
        organisationAccess:[]
    })`,
    supabaseClient: 'export const supabase = {}',
    CompetitionSelector: 'export const CompetitionSelector=()=>null',
    'role-entry': `import {createRoot} from 'react-dom/client'
        import {createElement as h} from 'react'
        import {AdminHeader} from '/src/components/admin/AdminHeader'
        import {canAccessModule} from '/src/services/accessControl'
        const org = location.search==='?club'?'club':'competition_organiser'
        window.allowed = (module,role) => canAccessModule(role,module,false,org,'professional')
        window.logouts=0
        createRoot(document.querySelector('main')).render(h(AdminHeader,{
            profile:{id:'synthetic',role:'super_admin',full_name:'Synthetic administrator'},
            onLogout:()=>window.logouts++
        }))`,
}

When('I inspect the local {string} administrator header and entitlements', async function(workspace:string) {
    assert.ok(Object.hasOwn(roles,workspace))
    this.workspace=workspace
    this.server=await createServer({configFile:false,logLevel:'error',server:{host:'127.0.0.1',port:0},
        plugins:[{name:'role-fixture',enforce:'pre',
            resolveId(source){
                const name=source.split('/').at(-1)!
                if(Object.hasOwn(mocks,name))return '\0role:'+name
            },
            load(id){if(id.startsWith('\0role:'))return mocks[id.slice(6) as keyof typeof mocks]},
            configureServer(server){server.middlewares.use((req,res,next)=>{
                if(!req.url?.startsWith('/roles?'))return next()
                res.setHeader('content-type','text/html')
                res.end('<main></main><script type="module" src="/role-entry"></script>')
            })}
        }]})
    await this.server.listen()
    const base='http://127.0.0.1:'+this.server.httpServer.address().port
    this.browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROME})
    this.page=await this.browser.newPage({viewport:{width:workspace==='club'?390:1366,height:844}})
    this.page.setDefaultTimeout(10000)
    this.errors=[]
    this.page.on('pageerror',(err:Error)=>this.errors.push(err.name))
    await this.page.route('**/*',route=>route.request().url().startsWith(base+'/')?route.continue():route.abort())
    await this.page.goto(base+'/roles?'+workspace)
    await this.page.getByText(workspace==='club'?'Club Administrator':'Organisation Administrator',{exact:true}).waitFor()
})
Then('the expected staff modules are allowed and platform tools are denied',async function(){
    const modules=roles[this.workspace as keyof typeof roles]
    const checks=await this.page.evaluate(names=>({
        allowed:names.filter(name=>window.allowed(name,'super_admin')),
        denied:['Platform Operations','Organisations','Customer Communications'].every(name=>!window.allowed(name,'super_admin')),
        delegated:window.allowed('Teams','delegated_admin')
    }),modules)
    assert.deepEqual(checks,{allowed:modules,denied:true,delegated:false})
})
Then('Logout calls the session handler once without uncaught browser errors',async function(){
    await this.page.getByRole('button',{name:'Logout',exact:true}).click()
    assert.equal(await this.page.evaluate(()=>window.logouts),1)
    assert.deepEqual(this.errors,[])
})
After({tags:'@REC-006'},async function({pickle,result}){
    try {await this.browser?.close()} finally {await this.server?.close()}
    results.set(pickle.name,result?.status==='PASSED'?'passed':result?.status==='FAILED'?'failed':'blocked')
})
AfterAll(function(){
    if(!results.size)return
    const catalogue=Object.keys(roles).map(role=>({id:'REC-006 '+role+' administrator controls',
        scope:'shared',module:'Administration',defects:['REC-006']}))
    const report=buildMultiSportReport({catalogue,results:Array.from(results,([id,status])=>({id,status})),sports:[]})
    writeFileSync(join(process.env.THQ_ACCEPTANCE_ARTIFACTS||'test-results/registration-acceptance','rec-006.json'),
        JSON.stringify({commit:execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),
            environment:'synthetic-local',profile:'chromium',...report},null,2))
})
