import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chromium } from 'playwright'
import { createServer } from 'vite'
import tailwindcss from '@tailwindcss/vite'

const mocks = {
    clubFinanceService: `export const clubFinanceService={getReport:async()=>{
        if(window.revoked)throw Error('Access revoked')
        return {period:{},currency:'KWD',incomeByCategory:[{category:'=unsafe',amount:1.235}],expensesByCategory:[],outstandingBalances:[]}
    }}`,
    supabaseClient: `let claims=[]
        export const supabase={
            auth:{getUser:async()=>({data:{user:{id:'staff'}}})},
            from:()=>({select(){return this},eq(){return this},order:async()=>({data:claims})}),
            rpc:async(name,p)=>{
                window.calls.push([name,p])
                if(name==='submit_manual_claim') claims=[{id:'test',submitted_by:'staff',charge_id:'fee',
                    amount:p.p_amount,currency:p.p_currency,status:'pending',method:p.p_method,reference:p.p_reference}]
                else claims=claims.map(r=>({...r,status:p.p_approve?'approved':'rejected',decision_note:p.p_note}))
                return {}
            }
        }
        if(location.search==='?review') claims=[{id:'test',charge_id:'fee',submitted_by:'other',
          amount:6,currency:'GBP',method:'cash',reference:'Cash 1',status:'pending'}]`,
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
        import { ManualClaims } from '/src/components/admin/ClubFinance/ManualClaims'
        import { PaymentRequestDraft } from '/src/components/admin/ClubFinance/PaymentRequestDraft'
        import '/src/styles.css'
        import {loadFinanceReport} from '/src/components/admin/ClubFinance/financeReport'
        window.exportFinance=async current=>loadFinanceReport('club',{},true,()=>current)
        window.calls=[]
        createRoot(document.querySelector('main')).render(location.search==='?trial'?h(TrialCentreManager):
            location.search==='?claims'||location.search==='?review'?h(ManualClaims,{org:'club',team:null,season:null,full:true,
              currency:'GBP',refresh:async()=>window.refreshed=true,
              charges:[{id:'fee',organisationId:'club',currency:'GBP',playerName:'Player One',outstandingAmount:10,description:'Training'}]}):
            h(PaymentRequestDraft,{organisationName:'Synthetic',currency:'GBP',paid:0,charged:0,outstanding:0,overdue:0,
                recipients:[{id:'one',name:'Player One',group:'a',groupLabel:'Team A'},{id:'two',name:'Player Two',group:'a',groupLabel:'Team A'}],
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
            await page.evaluate(()=>{
                window.csv=[]
                URL.createObjectURL=blob=>{window.csv.push(blob);return 'blob:synthetic'}
                HTMLAnchorElement.prototype.click=()=>{}
            })
            await page.evaluate(()=>window.exportFinance(true))
            const csv=await page.evaluate(()=>window.csv[0].text())
            assert.ok(csv.includes('1.235') && csv.includes("'=unsafe"))
            await page.evaluate(()=>window.exportFinance(false))
            await assert.rejects(page.evaluate(()=>{window.revoked=true;return window.exportFinance(true)}),/Access revoked/)
            assert.equal(await page.evaluate(()=>window.csv.length),1)
            await button(/New payment request/).click()
            await page.getByLabel('Request title').fill('Training')
            await page.getByLabel('Amount (GBP)').fill('10.50')
            await page.getByLabel('Due date').fill('2099-05-01')
            const save=button('Record payment requests')
            assert.ok(await save.isDisabled())
            await button(/Select team/).click()
            assert.ok(await page.getByLabel('Player Two').isChecked())
            await page.getByLabel('Player One').uncheck()
            await save.click()
            await page.getByText('Payment requests recorded.').waitFor()
            const calls=await page.evaluate(()=>window.calls)
            assert.equal(calls.length,1)
            assert.deepEqual(calls[0].ids,['two'])
            assert.equal(calls[0].request.amount,10.5)
            assert.ok(await save.isDisabled())
            await page.goto(base+'/recovery?claims')
            await page.getByLabel('Select an outstanding fee').selectOption('fee')
            await page.getByLabel('Receipt or transfer reference').fill('Cash 1')
            await button('Submit for review').click()
            await page.getByText(/Another authorised/).waitFor()
            assert.equal(await button('Review claim').count(),0)
            assert.equal(await page.evaluate(()=>window.calls[0][1].p_charge),'fee')
            for(const approve of [false,true]){
                await page.goto(base+'/recovery?review')
                await button('Review claim').click()
                await page.getByLabel('Review note').fill('Checked ledger')
                await button(approve?'Approve and record':'Reject').click()
                await page.getByText(approve?/Approved and matched/:/Claim rejected/).waitFor()
                await page.getByText('Claim history').click()
                await page.getByText('Checked ledger').waitFor()
                assert.equal(await page.evaluate(()=>window.calls[0][1].p_approve),approve)
                assert.equal(await page.evaluate(()=>Boolean(window.refreshed)),approve)
            }
            assert.deepEqual(errors,[])
            await page.close()
        }
    } finally {await browser?.close();await server.close()}
})
