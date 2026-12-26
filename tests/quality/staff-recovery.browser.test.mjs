import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chromium } from 'playwright'
import { createServer } from 'vite'
import tailwindcss from '@tailwindcss/vite'

const mocks = {
    OrganisationContext: "export const useOrganisation=()=>({currentOrganisation:{id:'club',name:'Synthetic'}})",
    clubFixtureService: "export const clubFixtureService={getSeasons:async()=>[],getTeamOptions:async()=>[]}",
    trialistService: `export const trialistService={
        list:async()=>[{id:'trial',organisation_id:'club',team_id:'team',guardian_email:'guardian@example.invalid',
            first_name:'Trial',last_name:'One',status:'draft',trial_type:'training',eligible_for_match_trial:false}],
        getAssessment:async()=>null,
        setGuardianVerification:async(org,row,verified)=>window.calls.push([org,row.id,verified])
    }`,
    entry: `import { createRoot } from 'react-dom/client'
        import { createElement as h } from 'react'
        import { TrialCentreManager } from '/src/components/admin/TrialCentre/TrialCentreManager'
        import { PaymentRequestDraft } from '/src/components/admin/ClubFinance/PaymentRequestDraft'
        import '/src/styles.css'
        window.calls=[]
        createRoot(document.querySelector('main')).render(location.search==='?trial'?h(TrialCentreManager):
            h(PaymentRequestDraft,{organisationName:'Synthetic',currency:'GBP',paid:0,charged:0,outstanding:0,overdue:0,
                recipients:[{id:'one',name:'Player One'},{id:'two',name:'Player Two'}],
                createRequest:async(ids,request)=>window.calls.push({ids,request})}))`
}

test('REC-001 and REC-003 desktop and mobile staff actions use selected subjects only',async()=>{
    const server=await createServer({configFile:false,esbuild:{jsx:'automatic'},logLevel:'error',server:{host:'127.0.0.1',port:0},
        plugins:[tailwindcss(),{name:'recovery-fixture',enforce:'pre',
            resolveId(source){
                const key=source.split('/').pop()
                if(Object.hasOwn(mocks,key))return '\0mock-'+key
            },
            load(id){if(id.startsWith('\0mock-'))return mocks[id.slice(6)]},
            configureServer(vite){vite.middlewares.use((req,res,next)=>{
                if(!req.url.startsWith('/recovery?'))return next()
                res.setHeader('content-type','text/html')
                res.end('<main id="admin"></main><script type="module" src="/entry"></script>')
            })}
        }]})
    let browser
    try{
        await server.listen()
        const base='http://127.0.0.1:'+server.httpServer.address().port
        browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROME})
        for(const width of [390,1366]){
            const page=await browser.newPage({viewport:{width,height:844}})
            page.setDefaultTimeout(10000)
            const errors=[]
            page.on('pageerror',e=>{errors.push(e.message);console.error(e.message)})
            await page.route('**/*',route=>route.request().url().startsWith(base+'/')?route.continue():route.abort())
            await page.goto(base+'/recovery?trial')
            const button=name=>page.getByRole('button',{name})
            await button('Review').click()
            page.once('dialog',dialog=>dialog.accept())
            await button('Record verified guardian').click()
            await button('Remove verification').click()
            assert.deepEqual(await page.evaluate(()=>window.calls),[['club','trial',true],['club','trial',false]])
            await page.goto(base+'/recovery?finance')
            await button(/New payment request/).click()
            await page.getByLabel('Request title').fill('Training')
            await page.getByLabel('Amount (GBP)').fill('10.50')
            await page.getByLabel('Due date').fill('2099-05-01')
            const save=button('Record payment requests')
            assert.ok(await save.isDisabled())
            await page.getByLabel('Player Two').check()
            await save.click()
            await page.getByText('Payment requests recorded.').waitFor()
            const calls=await page.evaluate(()=>window.calls)
            assert.equal(calls.length,1)
            assert.deepEqual(calls[0].ids,['two'])
            assert.equal(calls[0].request.amount,10.5)
            assert.ok(await save.isDisabled())
            assert.deepEqual(errors,[])
            await page.close()
        }
    } finally {await browser?.close();await server.close()}
})
