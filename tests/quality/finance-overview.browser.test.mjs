import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdir} from 'node:fs/promises'
import {chromium} from 'playwright'
import {createServer} from 'vite'
import tailwindcss from '@tailwindcss/vite'
import {withEvidence} from '../regression/evidence.mjs'

const modules={
    OrganisationContext:"export function useOrganisation(){return {currentOrganisation:{id:'club',name:'TournamentHQ Academy FC',currency:'GBP'}}}",
    communicationsService:"export const communicationsService=new Proxy({},{get(){window.providerCalled=true;window.effects.provider++;throw Error('No provider calls')}})",
    supabaseClient:"export const supabase={auth:{onAuthStateChange(fn){fn();return {data:{subscription:{unsubscribe(){}}}}}},rpc:async(n,p)=>{if(window.effects){if(n==='finance_request_preview')window.effects.reads++;else window.effects.otherRpc++}if(n==='finance_request_preview'||n==='reissue_finance_request')return {data:{pending:window.block==='claim',club:'Sample',player:'Player',currency:'GBP',amount:30,title:'Subscription',due:'2027-01-01',history:n==='reissue_finance_request'?[{at:'2027-01-01',reason:p.p_reason,actor:'actor',balance:p.p_balance,version:p.p_version}]:[],replacement:{version:'version',route:'route',provider:'Bank',host:'bank.example',label:'Fees'},issue:window.block==='stale'?'old':'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',reference:'THQ-1234567890ABCDEF',eligible:window.block==='revoked'?0:1}};if(n==='private_finance_request')return {data:p.p_issue.startsWith('a')?{club:'Synthetic',reference:'THQ-0001',title:'Subscription',player:'Sample',amount:30,currency:'GBP',due:'2027-01-01'}:null};if(n!=='finance_links'||p.p_org!=='club')throw Error('Unexpected call');(window.linkCalls??=[]).push(p.p_action);return {data:{routes:window.emptyRoutes?[]:[{id:'r',host:'bank.example',provider:'Bank',amount:null,currency:'GBP'}],links:p.p_action==='list'?[]:[{id:'v',label:p.p_data.label,state:'pending',created_at:'2026-10-01',expires_at:'2027-10-01',fixed_amount:null,currency:'GBP'}]}}},from:()=>{if(window.effects)window.effects.direct++;throw Error('Network access excluded')}}",
    clubFinanceService:`
    const team={id:'team',name:'Under 15s',seasonIds:['season'],seasonId:'season'}
    const member={id:'player',playerId:'player',teamId:team.id,seasonId:team.seasonId,fullName:'Sample Player',active:true}
    const summary={currency:'GBP',totalCharged:14790,totalCollected:12450,outstandingTotal:2340,overdueTotal:420,overdueMembers:6,
        membersOwing:21,collectionRate:84.18,incomeThisMonth:2700,expensesThisMonth:795,unallocatedPayments:55,totalWaived:0}
    export const clubFinanceService={
        getReferenceData:async()=>({seasons:[{id:'season',name:'2026/27',label:'2026/27',status:'active'}],teams:[team],players:[member],
            fixtures:[],expenseCategories:[],incomeCategories:[],chargeTypes:[],accounts:[]}),
        getDashboard:async()=>({summary:location.search==='?mixed'?null:summary,currencyWarning:location.search==='?mixed'?'Mixed currencies':null,access:{role:location.search.slice(1)},operatingCurrency:'GBP',
            owing:[{playerName:member.fullName,playerId:'player',id:'fee',overdue:false,outstandingAmount:35,chargeType:'Monthly subscription',dueDate:'2027-01-05'}],
            trend:[1850,2750,2100,3050,2700].map((total_income,i)=>({month_start:'2026-'+String(i+8).padStart(2,'0')+'-01',total_income,member_income:total_income-50,other_income:50,expenses:[590,940,725,1130,795][i],net:total_income-[590,940,725,1130,795][i]})),
            recentExpenses:[]}), getReport:async(org,filters)=>({period:{fromDate:filters.fromDate,toDate:filters.toDate},currency:'GBP',
            incomeByCategory:[{category:'=untrusted',amount:0.1}],expensesByCategory:[],
            outstandingBalances:[{playerName:'Synthetic',chargeType:'Fee',status:'due',outstandingAmount:3.71}],
            trend:[0.10,0.20].map((total_income,i)=>({month_start:'2026-'+(11+i)+'-01',total_income,
                member_income:total_income,other_income:0,expenses:0.01,net:total_income-0.01}))}),
        getFeeRules:async()=>[], getPayments:async()=>[],getExpenses:async()=>[{id:'equipment',description:'Cones',supplierName:'Sports shop',seasonId:'season',teamId:'team',
            currency:'GBP',amount:20,taxAmount:4,expenseDate:'2026-12-24',receiptPath:window.receiptPath}],
        uploadExpenseReceipt:async(org,file)=>{window.uploads=(window.uploads||0)+1;return org+'/'+file.name},
        attachExpenseReceipt:async(org,id,path)=>{window.attached=[org,id,path];window.receiptPath=path},
        createExpense:async()=>{window.created=true}
    }`,
    entry:`import {createRoot} from 'react-dom/client'
        import {createElement as h} from 'react'
        import {ClubFinanceDashboard} from '/src/components/admin/ClubFinance/ClubFinanceDashboard'
        import {RequestPreview,PrivateFinanceRequest} from '/src/components/admin/ClubFinance/PrivateFinanceRequest'
        import '/src/styles.css'
        createRoot(document.querySelector('main')).render(location.search==='?preview'?h(RequestPreview,{club:'Test club',team:'U15',charge:{id:'fee',organisationId:'club',playerName:'Sample',description:'Subscription',currency:'GBP',outstandingAmount:30,dueDate:'2027-01-05'}}):h(location.search==='?private'?PrivateFinanceRequest:ClubFinanceDashboard))`
}
test('FIN-UAT-004 Report scope and decimal totals distinguish category dates, recent months and current balance',async()=>{
    const server=await createServer({configFile:false,envFile:false,esbuild:{jsx:'automatic'},logLevel:'error',
        server:{host:'127.0.0.1',port:0},plugins:[tailwindcss(),{name:'fixture',enforce:'pre',
            resolveId(source){const key=source.split('/').pop(); if(Object.hasOwn(modules,key))return '\0mock-'+key},
            load(id){if(id.startsWith('\0mock-'))return modules[id.slice(6)]},
            configureServer(vite){vite.middlewares.use((req,res,next)=>{
                if(!req.url.startsWith('/fixture?'))return next()
                res.setHeader('content-type','text/html')
                res.end('<meta name="viewport" content="width=device-width"><body style="background:#060e09;color:white"><main id="admin"></main><script type="module" src="/entry"></script>')
            })}
        }]})
    let browser
    try{
        await server.listen()
        const base='http://127.0.0.1:'+server.httpServer.address().port
        browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROME})
        for(const width of [1440,390]){
            const page=await browser.newPage({viewport:{width,height:width===390?844:960}})
            page.setDefaultTimeout(6500)
            await withEvidence(page,'report-'+width,async()=>{
                const errors=[]
                page.on('pageerror',e=>{errors.push(e.message);console.error(e.message)})
                await page.route('**/*',r=>r.request().url().startsWith(base+'/')?r.continue():r.abort())
                await page.goto(base+'/fixture?treasurer')
                await page.getByRole('button',{name:'Reports',exact:true}).click()
                await page.getByLabel('From',{exact:true}).fill('2026-01-01')
                await page.getByLabel('To',{exact:true}).fill('2026-01-31')
                await page.getByRole('button',{name:'Generate report'}).click()
                await page.getByText(/Generated .* UTC/).waitFor()
                assert.match(await page.locator('body').innerText(),/Current outstanding\s+[^0-9]*3\.71/)
                const [download]=await Promise.all([page.waitForEvent('download',{timeout:6500}),page.getByRole('button',{name:'CSV'}).click()])
                const csv=await (await import('node:fs/promises')).readFile(await download.path(),'utf8')
                for(const expected of ['TournamentHQ Academy FC','Club-wide','Season','Generated (UTC)','2026-01-31',
                    '"Recent-month total","0.30","0.00","0.30","0.02","0.28"','"Current outstanding (at generation)","3.71"',"'=untrusted"])assert.ok(csv.includes(expected),expected)
                assert.deepEqual(errors,[])
            })
            await page.close()
        }
    }finally{await browser?.close();await server.close()}
})

test('FIN-UAT-002 Receipt capture, review, removal and existing expense association',async()=>{
    const server=await createServer({configFile:false,envFile:false,esbuild:{jsx:'automatic'},logLevel:'error',
        server:{host:'127.0.0.1',port:0},plugins:[tailwindcss(),{name:'fixture',enforce:'pre',
            resolveId(source){const key=source.split('/').pop(); if(Object.hasOwn(modules,key))return '\0mock-'+key},
            load(id){if(id.startsWith('\0mock-'))return modules[id.slice(6)]},
            configureServer(vite){vite.middlewares.use((req,res,next)=>{
                if(!req.url.startsWith('/fixture?'))return next()
                res.setHeader('content-type','text/html')
                res.end('<meta name="viewport" content="width=device-width"><body style="background:#060e09;color:white"><main id="admin"></main><script type="module" src="/entry"></script>')
            })}
        }]})
    let browser
    try{
        await server.listen()
        const base='http://127.0.0.1:'+server.httpServer.address().port
        browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROME})
        for(const width of [1440,390]){
            const page=await browser.newPage({viewport:{width,height:width===390?844:960}})
            page.setDefaultTimeout(6500)
            await withEvidence(page,'receipts-'+width,async()=>{
                const errors=[]
                page.on('pageerror',e=>{errors.push(e.message);console.error(e.message)})
                await page.route('**/*',r=>r.request().url().startsWith(base+'/')?r.continue():r.abort())
                await page.goto(base+'/fixture?treasurer')
                await page.getByRole('button',{name:'Receipts',exact:true}).click()
                const camera=page.getByLabel('Camera receipt file')
                assert.equal(await camera.getAttribute('capture'),'environment')
                await camera.setInputFiles({name:'synthetic.png',mimeType:'image/png',buffer:await page.screenshot()})
                await page.getByAltText('Selected receipt preview').waitFor()
                await page.getByRole('button',{name:'Remove receipt'}).click()
                assert.equal(await page.getByLabel('Associate receipt with').count(),0)
                await page.getByRole('button',{name:'Cancel'}).click()
                assert.equal(await page.evaluate(()=>window.uploads),undefined)
                await page.getByLabel('Upload receipt file').setInputFiles({name:'kit.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4 synthetic')})
                await page.getByText('Preview PDF',{exact:true}).waitFor()
                await page.getByLabel('Associate receipt with').selectOption('equipment')
                await page.getByText('No additional expense will be created.').waitFor()
                assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
                await page.getByRole('button',{name:'Attach receipt',exact:true}).click()
                await page.getByRole('button',{name:'View receipt'}).waitFor()
                assert.deepEqual(await page.evaluate(()=>window.attached),['club','equipment','club/kit.pdf'])
                assert.equal(await page.evaluate(()=>window.created),undefined)
                assert.equal(await page.evaluate(()=>window.uploads),1)
                await page.getByRole('button',{name:'Log expense manually'}).click()
                await page.getByText('Receipt (optional)',{exact:true}).waitFor()
                await page.getByRole('button',{name:'Cancel'}).click()
                assert.deepEqual(errors,[])
            })
            await page.close()
        }
    }finally{await browser?.close();await server.close()}
})

test('FCFS-06/13 Finance dashboard displays synthetic totals and limits operations',async()=>{
    const server=await createServer({configFile:false,envFile:false,esbuild:{jsx:'automatic'},logLevel:'error',
        server:{host:'127.0.0.1',port:0},plugins:[tailwindcss(),{name:'fixture',enforce:'pre',
            resolveId(source){const key=source.split('/').pop(); if(Object.hasOwn(modules,key))return '\0mock-'+key},
            load(id){if(id.startsWith('\0mock-'))return modules[id.slice(6)]},
            configureServer(vite){vite.middlewares.use((req,res,next)=>{
                if(!req.url.startsWith('/fixture?'))return next()
                res.setHeader('content-type','text/html')
                res.end('<meta name="viewport" content="width=device-width"><body style="background:#060e09;color:white"><main id="admin"></main><script type="module" src="/entry"></script>')
            })}
        }]})
    let browser
    try{
        await server.listen()
        const base='http://127.0.0.1:'+server.httpServer.address().port
        browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROME})
        for(const width of [1440,390]){
            const page=await browser.newPage({viewport:{width,height:width===390?844:960}})
            page.setDefaultTimeout(6500)
            await withEvidence(page,'finance-'+width,async()=>{
                const errors=[]
                page.on('pageerror',e=>{errors.push(e.message);console.error(e.message)})
                await page.route('**/*',r=>r.request().url().startsWith(base+'/')?r.continue():r.abort())
                await page.goto(base+'/fixture?treasurer')
                await page.getByText('Net income',{exact:true}).first().waitFor()
                assert.match(await page.locator('body').innerText(),/8,270/)
                await page.getByRole('button',{name:/Aug 2026 income/}).click()
                await page.getByText(/Receipts after refunds.*1,800/).waitFor()
                if(process.env.THQ_DESIGN_CAPTURE){
                    const dir=process.env.THQ_DESIGN_CAPTURE
                    await mkdir(dir,{recursive:true})
                    await page.screenshot({path:dir+'/current-'+width+'.png'})
                    console.log('Captured synthetic dashboard',width)
                }
                assert.match(await page.locator('body').innerText(),/12,450/)
                await page.getByRole('button',{name:/new payment request/i}).first().waitFor()
                await page.evaluate(()=>{window.emptyRoutes=true})
                await page.getByRole('button',{name:'Payment links'}).click()
                await page.getByRole('button',{name:'+ Add link'}).click()
                await page.getByText('Set up a club payment destination').waitFor()
                assert.equal(await page.getByLabel('Verified destination').count(),0)
                assert.equal(await page.getByRole('button',{name:'Submit for review'}).count(),0)
                await page.evaluate(()=>{window.emptyRoutes=false})
                await page.getByRole('button',{name:'Refresh verified destinations'}).click()
                await page.getByText('Set up a club payment destination').waitFor({state:'detached'})
                assert.deepEqual(await page.evaluate(()=>window.linkCalls),['list','list'])
                await page.getByRole('button',{name:'+ Add link'}).click()
                await page.getByLabel('Link name').fill('Season fees')
                await page.getByRole('button',{name:'Submit for review'}).click()
                await page.getByText('Waiting for another reviewer').waitFor()
                assert.equal(await page.getByRole('button',{name:'Approve',exact:true}).count(),0)
                await page.goto(base+'/fixture?team_manager')
                await page.getByText(/Outstanding fees.*2,340/).waitFor()
                assert.equal(await page.getByText('Net income').count(),0)
                assert.equal(await page.getByRole('button',{name:/new payment request/i}).count(),0)
                assert.equal(await page.getByRole('button',{name:'Payment links'}).count(),0)
                await page.goto(base+'/fixture?mixed')
                await page.getByText('Mixed currencies').waitFor()
                assert.equal(await page.getByText('Net income').count(),0)
                const external=[]
                const outbound=request=>{
                    if(!request.url().startsWith(base+'/') || request.method()!=='GET')external.push(request.method())
                }
                page.on('request',outbound)
                await page.goto(base+'/fixture?preview')
                await page.evaluate(()=>{window.effects={provider:0,otherRpc:0,direct:0,reads:0}})
                await page.getByRole('button',{name:'Request details'}).click()
                const frame=page.frameLocator('iframe')
                await frame.getByText('Subscription').waitFor()
                assert.equal(await frame.locator('[href]').count(),0)
                const composer=page.getByRole('region',{name:'Finance email preview'})
                await composer.getByRole('button',{name:'Plain text'}).click()
                await composer.getByText(/Private sign-in link/).waitFor()
                assert.doesNotMatch(await composer.innerText(),/aaaaaaaa-aaaa/)
                assert.equal(await composer.getByRole('button',{name:/send/i}).count(),0)
                for(const reason of ['revoked','stale','claim']){
                    await page.evaluate(value=>window.block=value,reason)
                    await composer.getByText('Refresh preview').click()
                    await composer.getByText(/Preview unavailable/).waitFor()
                    assert.equal(await composer.locator('iframe').count(),0)
                }
                assert.equal(await page.evaluate(()=>!!window.providerCalled),false)
                await page.keyboard.press('Escape')
                await composer.waitFor({state:'detached'})
                const counters=await page.evaluate(()=>window.effects)
                assert.deepEqual(counters,{provider:0,otherRpc:0,direct:0,reads:5})
                assert.deepEqual(external,[])
                console.log('FIN-008',width,'open, preview, refresh and close: 5 reads, zero other RPCs, direct table calls, provider calls or external requests')
                page.off('request',outbound)
                await page.evaluate(()=>{window.block='';window.effects=null})
                await page.getByRole('button',{name:'Request details'}).click()
                await frame.getByText('Subscription').waitFor()
                const replace=page.getByRole('button',{name:'Reissue private link'})
                assert.ok(await replace.isDisabled())
                await page.getByLabel('Reason for reissue').fill('Verified replacement')
                await replace.click()
                await page.getByText(/New private link issued/).waitFor()
                await page.getByText('Reissue history (1)').click()
                await page.getByText(/Verified replacement/).waitFor()
                await page.goto(base+'/fixture?private#'+'a'.repeat(36))
                await page.getByText('THQ-0001').waitFor()
                assert.ok(await page.getByRole('button',{name:/Pay .*30/}).isDisabled())
                assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
                await page.goto(base+'/fixture?private#'+'b'.repeat(36))
                await page.getByText(/Request unavailable/).waitFor()
                assert.equal(await page.getByText('THQ-0001').count(),0)
                assert.deepEqual(errors,[])
            })
            await page.close()
        }
    }finally{await browser?.close();await server.close()}
})
