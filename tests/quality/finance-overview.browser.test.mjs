import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdir} from 'node:fs/promises'
import {chromium} from 'playwright'
import {createServer} from 'vite'
import tailwindcss from '@tailwindcss/vite'
import {withEvidence} from '../regression/evidence.mjs'

const modules={
    OrganisationContext:"export function useOrganisation(){return {currentOrganisation:{id:'club',name:'TournamentHQ Academy FC',currency:'GBP'}}}",
    communicationsService:`export const communicationsService=new Proxy({},{get(_,key){
        if(window.financeReviewFixture && key==='whatsAppAction')return async (org,action,params)=>{
            window.financeReviewCalls??=[];window.financeReviewCalls.push({org,action,params});
            if(action==='finance_whatsapp_review')return {recipientName:'Synthetic Guardian',recipientEnding:'0001',senders:[
                {model:'dedicated',label:'Synthetic club sender',senderEnding:'0020',reviewTicket:'dedicated-review'},
                {model:'managed_shared',label:'TournamentHQ shared sender',senderEnding:'',reviewTicket:'managed-review'},
            ]};
            if(action==='finance_whatsapp_reminder')return {accepted:1};
            throw Error('Unexpected WhatsApp action');
        };
        window.providerCalled=true;window.effects.provider++;throw Error('No provider calls')
    }})`,
    supabaseClient:"export const supabase={auth:{onAuthStateChange(fn){fn();return {data:{subscription:{unsubscribe(){}}}}}},rpc:async(n,p)=>{if(n==='finance_category'){window.category=p;return {data:'new-category'}}if(n==='finance_issue_methods'){if(window.effects)window.effects.reads++;return {data:[{kind:'cash',details:{instructions:'Quote your reference at training'}},...(window.availableInstructions||[])]}}if(n==='finance_manual_methods'){if(p.p_action==='save'){window.attempts=(window.attempts||0)+1;if(window.linkError==='offline')throw Error('offline');if(window.linkError)return {error:window.linkError};window.methods=[{...p.p_data,id:'manual',revision:(p.p_data.revision??0)+1}]}return {data:window.methods??[]}}if(window.effects){if(n==='finance_request_preview')window.effects.reads++;else window.effects.otherRpc++}if(n==='finance_request_preview'||n==='reissue_finance_request')return {data:{pending:window.block==='claim',club:'Sample',player:'Player',currency:'GBP',amount:30,title:'Subscription',due:'2027-01-01',history:n==='reissue_finance_request'?[{at:'2027-01-01',reason:p.p_reason,actor:'actor',balance:p.p_balance,version:p.p_version}]:[],replacement:{version:'version',route:'route',provider:'Bank',host:'bank.example',label:'Fees'},issue:window.block==='stale'?'old':'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',reference:'THQ-1234567890ABCDEF',eligible:window.block==='revoked'?0:1}};if(n==='private_finance_request')return {data:p.p_issue.startsWith('a')?{club:'Synthetic',reference:'THQ-0001',title:'Subscription',player:'Sample',amount:30,currency:'GBP',due:'2027-01-01'}:null};if(n!=='finance_links'||p.p_org!=='club')throw Error('Unexpected call');(window.linkCalls??=[]).push(p.p_action);return {data:{routes:window.emptyRoutes?[]:[{id:'r',host:'bank.example',provider:'Bank',amount:null,currency:'GBP'}],links:p.p_action==='list'?[]:[{id:'v',label:p.p_data.label,state:'pending',created_at:'2026-10-01',expires_at:'2027-10-01',fixed_amount:null,currency:'GBP'}]}}},from:()=>{if(window.effects)window.effects.direct++;throw Error('Network access excluded')}}",
    clubFinanceService:`
    const team={id:'team',name:'Under 15s',seasonIds:['season'],seasonId:'season'}
    const member={id:'player',playerId:'player',teamId:team.id,seasonId:team.seasonId,fullName:'Sample Player',active:true}
    const summary={currency:'GBP',totalCharged:14790,totalCollected:12450,outstandingTotal:2340,overdueTotal:420,overdueMembers:6,
        membersOwing:21,collectionRate:84.18,incomeThisMonth:2700,expensesThisMonth:795,unallocatedPayments:55,totalWaived:0}
    export const clubFinanceService={
        getReferenceData:async()=>({seasons:[{id:'season',name:'2026/27',label:'2026/27',status:'active'}],teams:[team],players:[member],
            fixtures:[],expenseCategories:[{id:'kit',active:true,name:'Equipment',systemDefined:true}],incomeCategories:[{id:'sponsor',name:'Sponsorship',active:true,systemDefined:true}],chargeTypes:[],accounts:[]}),
        getDashboard:async()=>({summary:location.search==='?mixed'?null:summary,currencyWarning:location.search==='?mixed'?'Mixed currencies':null,access:{role:location.search.slice(1)},operatingCurrency:'GBP',
            owing:[{playerName:member.fullName,playerId:'player',id:'fee',overdue:false,outstandingAmount:35,chargeType:'Monthly subscription',dueDate:'2027-01-05'}],
            trend:window.months||[1850,2750,2100,3050,2700].map((total_income,i)=>({month_start:'2026-'+String(i+8).padStart(2,'0')+'-01',total_income,member_income:total_income-50,other_income:50,expenses:[590,940,725,1130,795][i],net:total_income-[590,940,725,1130,795][i]})),
            recentExpenses:[]}), getReport:async(org,filters)=>window.finalReport??({period:{fromDate:filters.fromDate,toDate:filters.toDate},currency:'GBP',
            incomeByCategory:[{category:'=untrusted',amount:0.1}],expensesByCategory:[],
            outstandingBalances:[{playerName:'Synthetic',chargeType:'Fee',status:'due',outstandingAmount:3.71}],
            trend:[0.10,0.20].map((total_income,i)=>({month_start:'2026-'+(11+i)+'-01',total_income,
                member_income:total_income,other_income:0,expenses:0.01,net:total_income-0.01}))}),
        getIncome:async()=>[],getFeeRules:async()=>[], getCharges:async()=>window.fees||[],getPayments:async()=>window.payments||[],getExpenses:async()=>window.expenses||[...(window.moreExpenses||[]),{id:'equipment',status:'recorded',categoryName:'Equipment',description:'Cones',supplierName:'Sports shop',seasonId:'season',teamId:'team',
            currency:'GBP',amount:20,taxAmount:4,expenseDate:'2026-12-24',receiptPath:window.receiptPath}],
        uploadExpenseReceipt:async(org,file)=>{window.uploads=(window.uploads||0)+1;return org+'/'+file.name},
        attachExpenseReceipt:async(org,id,path)=>{window.attached=[org,id,path];window.receiptPath=path},
        correctExpenseReceipt:async(org,id,old,path)=>{
            const row=window.expenses.find(item=>item.id===id)
            if(window.failed||org!=='club'||row.receiptPath!==old)throw Error('Conflict')
            row.receiptPath=path
            window.edits=(window.edits||0)+1
        },
        createExpense:async input=>{window.created=[...(window.created||[]),input]}
    }`,
    entry:`import {createRoot} from 'react-dom/client'
        import {createElement as h} from 'react'
        import {ClubFinanceDashboard} from '/src/components/admin/ClubFinance/ClubFinanceDashboard'
        import {RequestPreview,PrivateFinanceRequest} from '/src/components/admin/ClubFinance/PrivateFinanceRequest'
        import '/src/styles.css'
        createRoot(document.querySelector('main')).render(location.search==='?preview'?h(RequestPreview,{club:'Test club',team:'U15',charge:{id:'fee',organisationId:'club',playerName:'Sample',description:'Subscription',currency:'GBP',outstandingAmount:30,dueDate:'2027-01-05'}}):h(location.search==='?private'?PrivateFinanceRequest:ClubFinanceDashboard))`
}
function financeJourney(name,label,journey){
    test(name,async()=>{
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
                await withEvidence(page,label+'-'+width,async()=>{
                    const errors=[]
                    page.on('pageerror',e=>{errors.push(e.message);console.error(e.message)})
                    await page.route('**/*',r=>r.request().url().startsWith(base+'/')?r.continue():r.abort())
                    await page.goto(base+'/fixture?treasurer')
                    await journey({page,width,base})
                    assert.deepEqual(errors,[])            })
                await page.close()
            }
        }finally{await browser?.close();await server.close()}
    })
}

financeJourney('FIN-UAT-004 Report scope and decimal totals distinguish category dates, recent months and current balance','report',async({page,width,base})=>{
    await page.getByRole('button',{name:'Reports',exact:true}).click()
    await page.getByLabel('From',{exact:true}).fill('2026-01-01')
    await page.getByLabel('To',{exact:true}).fill('2026-01-31')
    await page.getByRole('button',{name:'Generate report'}).click()
    await page.getByText(/Generated .* UTC/).waitFor()
    assert.match(await page.locator('body').innerText(),/Current outstanding\s+[^0-9]*3\.71/)
    const [download]=await Promise.all([page.waitForEvent('download',{timeout:6500}),page.getByRole('button',{name:'Download Report (CSV)'}).click()])
    const csv=await (await import('node:fs/promises')).readFile(await download.path(),'utf8')
    for(const expected of ['TournamentHQ Academy FC','Club-wide','Season','Generated (UTC)','2026-01-31',
        '"Recent-month total","0.30","0.00","0.30","0.02","0.28"','"Current outstanding (at generation)","3.71"',"'=untrusted"])assert.ok(csv.includes(expected),expected)
})

financeJourney('FIN-UAT-002 Receipt capture, review, removal and existing expense association','receipts',async({page,width,base})=>{
    await page.getByRole('button',{name:'Expenses & receipts',exact:true}).click()
    const camera=page.getByLabel('Upload receipt file')
    assert.equal(await page.getByText('Scan receipt').count(),0)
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
    await page.getByRole('button',{name:'Log expense',exact:true}).last().click()
    await page.getByText('Receipt (optional)',{exact:true}).waitFor()
    await page.getByRole('button',{name:'Cancel'}).click()
})

financeJourney('FCFS-06/13 Finance dashboard displays synthetic totals and limits operations','finance',async({page,width,base})=>{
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
    await page.getByRole('button',{name:'Payment methods'}).click()
    await page.getByText(/Advanced .*verified collection routes/).click()
    await page.getByRole('button',{name:'+ Add link'}).click()
    await page.getByText('Set up a club payment destination').waitFor()
    assert.equal(await page.getByLabel('Verified destination').count(),0)
    assert.equal(await page.getByRole('button',{name:'Submit for review'}).count(),0)
    await page.getByText('Online collection unavailable').waitFor()
    await page.evaluate(()=>{window.emptyRoutes=false})
    await page.getByRole('button',{name:'Refresh verified destinations'}).click()
    await page.getByText('Set up a club payment destination').waitFor({state:'detached'})
    assert.deepEqual(await page.evaluate(()=>window.linkCalls),['list','list'])
    await page.getByRole('button',{name:'+ Add link'}).click()
    await page.getByText('Verified destination available').waitFor()
    await page.getByLabel('Link name').fill('Season fees')
    await page.getByRole('button',{name:'Submit for review'}).click()
    await page.getByText('Pending independent link review').waitFor()
    await page.getByText('Waiting for another reviewer').waitFor()
    assert.equal(await page.getByRole('button',{name:'Approve',exact:true}).count(),0)
    await page.goto(base+'/fixture?team_manager')
    await page.getByText(/Outstanding fees.*2,340/).waitFor()
    assert.equal(await page.getByText('Net income').count(),0)
    assert.equal(await page.getByRole('button',{name:/new payment request/i}).count(),0)
    assert.equal(await page.getByRole('button',{name:'Payment methods'}).count(),0)
    await page.getByText(/Contact your club treasurer/).waitFor()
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
    assert.deepEqual(counters,{provider:0,otherRpc:0,direct:0,reads:6})
    assert.deepEqual(external,[])
    console.log('FIN-008',width,'open, preview, refresh and close: 6 reads, zero other RPCs, direct table calls, provider calls or external requests')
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
    await page.getByText('Quote your reference at training').waitFor()
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
    await page.goto(base+'/fixture?private#'+'b'.repeat(36))
    await page.getByText(/Request unavailable/).waitFor()
    assert.equal(await page.getByText('THQ-0001').count(),0)
})

financeJourney('FIN-UAT-002 New receipt posts only after explicit expense submission','new-receipt',async({page})=>{
    await page.getByRole('button',{name:'Expenses & receipts',exact:true}).click()
    await page.getByLabel('Upload receipt file').setInputFiles({name:'new.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4 synthetic')})
    await page.getByText('Preview PDF',{exact:true}).waitFor()
    await page.getByLabel('Description',{exact:true}).fill('Synthetic hall hire')
    await page.getByLabel('Amount',{exact:true}).fill('12.34')
    assert.equal(await page.evaluate(()=>window.uploads),undefined)
    await page.getByRole('button',{name:'Log expense',exact:true}).last().click()
    await page.getByText('Expense logged successfully.').waitFor()
    const posted=await page.evaluate(()=>window.created)
    assert.equal(posted.length,1)
    assert.equal(posted[0].amount,12.34)
    assert.equal(posted[0].receiptPath,'club/new.pdf')
    assert.equal(await page.evaluate(()=>window.attached),undefined)
})

async function capture(page,width,name,locator){
    const dir=process.env.THQ_INC2_CAPTURE
    if(!dir)return
    await mkdir(dir,{recursive:true})
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
    await (locator??page).screenshot({path:dir+'/'+name+'-'+width+'.png',...(locator?{}:{fullPage:true})})
}

financeJourney('THQ-30 validation, exact destination, acknowledgement, disable and re-enable','links',async({page,width})=>{
    const button=name=>page.getByRole('button',{name,exact:true})
    await button('Payment methods').click()
    const form=page.locator('form').filter({has:button('Save payment link')})
    const label=page.getByLabel('Display name')
    const url=page.getByLabel('Public HTTPS payment link')
    const save=button('Save payment link')
    const enable=button('Enable payment link')
    const ack=page.getByRole('checkbox',{name:/I have checked/})
    await save.click()
    assert.ok(await label.evaluate(el=>el===document.activeElement&&el.getAttribute('aria-invalid')==='true'))
    await label.fill('Monthly dues')
    await page.getByLabel('Payment provider').selectOption('Other')
    await save.click()
    await page.getByText('Enter the payment provider name.').waitFor()
    await page.getByLabel('Payment provider').selectOption('Barclays')
    for(const value of ['','javascript:alert(1)','https://name@pay.example/unsafe','https://pay.example/%0a','www.example']){
        await url.fill(value)
        await save.click()
        assert.ok(await url.evaluate(el=>el===document.activeElement&&document.getElementById(el.getAttribute('aria-describedby'))?.textContent))
        assert.equal(await url.inputValue(),value)
        assert.equal(await page.getByRole('link',{name:'Open payment link'}).count(),0)
    }
    assert.equal(await page.evaluate(()=>window.attempts),undefined)
    await capture(page,width,'validation',form)
    const destination='https://pay.example/club?type=test&scope=monthly'
    await url.fill(destination)
    assert.equal(await url.getAttribute('aria-invalid'),'false')
    const link=page.getByRole('link',{name:'Open payment link'})
    assert.equal(await link.getAttribute('href'),destination)
    assert.equal(await link.getAttribute('rel'),'noopener noreferrer')
    assert.equal(await link.getAttribute('referrerpolicy'),'no-referrer')
    await page.context().route(destination,route=>route.fulfill({body:'Synthetic payment page',contentType:'text/html'}))
    const [popup]=await Promise.all([page.waitForEvent('popup'),link.click()])
    await popup.waitForLoadState()
    assert.deepEqual(await popup.evaluate(()=>[location.href,window.opener,document.referrer]),[destination,null,''])
    await popup.close()
    await save.click()
    await page.getByText(/Saved. This payment link is inactive/).waitFor()
    assert.equal(await page.evaluate(()=>window.methods[0].enabled),false)
    assert.ok(await enable.isDisabled())
    await capture(page,width,'destination',form)
    await ack.check()
    await url.fill(destination+'2')
    assert.ok(await enable.isDisabled())
    await url.fill(destination)
    assert.ok(await enable.isDisabled())
    await ack.check()
    await enable.click()
    await page.getByText('Active payment link',{exact:true}).waitFor()
    await label.fill('Monthly dues payment')
    await save.click()
    await page.getByText(/Saved. This payment link is active/).waitFor()
    assert.equal(await page.evaluate(()=>window.methods[0].enabled),true)
    await url.fill(destination+'2')
    await save.click()
    await page.getByText('Inactive payment link',{exact:true}).waitFor()
    assert.ok(await enable.isDisabled())
    await ack.check()
    await enable.click()
    const disable=button('Disable payment link')
    await disable.click()
    const modal=page.getByRole('dialog')
    assert.ok(await modal.getByRole('button',{name:'Cancel'}).evaluate(el=>el===document.activeElement))
    await capture(page,width,'disable',modal)
    const before=await page.evaluate(()=>window.attempts)
    await modal.getByRole('button',{name:'Cancel'}).click()
    assert.equal(await page.evaluate(()=>window.attempts),before)
    await disable.click()
    await modal.getByRole('button',{name:'Disable payment link'}).evaluate(el=>{el.click();el.click()})
    await page.getByText('Inactive payment link',{exact:true}).waitFor()
    assert.equal(await page.evaluate(()=>window.attempts),before+1)
    await button('Reload saved methods').click()
    await ack.check()
    await enable.click()
    await page.getByText('Active payment link',{exact:true}).waitFor()
    await button('Reload saved methods').click()
    await page.getByText('Active payment link',{exact:true}).waitFor()
    assert.equal(await url.inputValue(),destination+'2')
    assert.deepEqual(await page.evaluate(()=>window.linkCalls),['list'])
})

financeJourney('THQ-30 safe RPC errors retain input and do not claim success','link-errors',async({page})=>{
    await page.getByRole('button',{name:'Payment methods'}).click()
    await page.getByLabel('Display name').fill('Fixture')
    const url=page.getByLabel('Public HTTPS payment link')
    await url.fill('https://pay.example/fixture')
    for(const [error,pattern] of [[{code:'42501'},/Access denied/],[{code:'P0001'},/server rejected/],
            [{code:'P0001',message:'Refresh payment methods'},/changed elsewhere/],['offline',/Check your connection/]]){
        await page.evaluate(e=>window.linkError=e,error)
        await page.getByRole('button',{name:'Save payment link'}).click()
        await page.getByRole('alert').filter({hasText:pattern}).waitFor()
        assert.equal(await url.inputValue(),'https://pay.example/fixture')
        assert.equal(await page.getByText(/Saved. This payment/).count(),0)
    }
    assert.ok(await page.getByRole('button',{name:'Save payment link'}).isDisabled())
    await page.evaluate(()=>window.linkError=null)
    await page.getByRole('button',{name:'Reload saved methods'}).click()
    await page.getByText(/Draft restored/).waitFor()
    assert.equal(await url.inputValue(),'https://pay.example/fixture')
    await page.getByRole('button',{name:'Save payment link'}).click()
    await page.getByText(/Saved. This payment link is inactive/).waitFor()
    assert.equal(await page.evaluate(()=>window.methods.length),1)
})

financeJourney('THQ-30 private reminder preview checks balance, reference and eligibility without dispatch','preview-link',async({page,width,base})=>{
    await page.goto(base+'/fixture?preview')
    await page.evaluate(()=>{window.effects={provider:0,otherRpc:0,direct:0,reads:0}})
    await page.getByRole('button',{name:'Request details'}).click()
    const composer=page.getByRole('region',{name:'Finance email preview'})
    const frame=page.frameLocator('iframe')
    await frame.getByText('Subscription').waitFor()
    assert.equal(await frame.locator('[href]').count(),0)
    await composer.getByRole('button',{name:'Plain text'}).click()
    const text=await composer.innerText()
    for(const expected of ['Sample','Subscription','30.00','1 January 2027','THQ-1234567890ABCDEF','[Private sign-in link]'])assert.ok(text.includes(expected),expected)
    assert.equal(await composer.getByRole('button',{name:/send/i}).count(),0)
    await capture(page,width,'preview',composer)
    await page.evaluate(()=>window.block='revoked')
    await composer.getByText('Refresh preview').click()
    await composer.getByText(/Preview unavailable/).waitFor()
    assert.deepEqual(await page.evaluate(()=>window.effects),{provider:0,otherRpc:0,direct:0,reads:4})
})

financeJourney('WA-08/10 both WhatsApp payment previews use the existing private request without provider calls','whatsapp-payment-preview',async({page,width,base})=>{
    await page.goto(base+'/fixture?preview')
    await page.evaluate(()=>{window.effects={provider:0,otherRpc:0,direct:0,reads:0}})
    await page.getByRole('button',{name:'Request details'}).click()
    const composer=page.getByRole('region',{name:'Finance email preview'})
    await page.frameLocator('iframe').getByText('Subscription').waitFor()
    const before=await page.evaluate(()=>window.effects.reads)
    for(const [model,sender] of [['TournamentHQ-managed','TournamentHQ'],['Customer-owned','Sample']]){
        await composer.getByRole('button',{name:model+' WhatsApp',exact:true}).click()
        const preview=page.getByLabel('Payment reminder preview')
        const draft=preview.getByLabel('WhatsApp message draft')
        assert.equal(await draft.locator('header strong').textContent(),sender)
        await draft.getByText(/Sample has an outstanding payment of .*30.00/).waitFor()
        await preview.getByRole('status').getByText(/no verified sender or approved template/i).waitFor()
        assert.equal(await preview.locator('[href]').count(),0)
        assert.equal(await preview.getByRole('button',{name:/send/i}).count(),0)
        assert.doesNotMatch(await preview.innerText(),/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa|https:\/\//)
        await capture(page,width,model,preview)
    }
    assert.deepEqual(await page.evaluate(()=>window.effects),{provider:0,otherRpc:0,direct:0,reads:before})
    await page.evaluate(()=>window.block='claim')
    await composer.getByText('Refresh preview').click()
    await composer.getByText(/Preview unavailable/).waitFor()
    assert.equal(await page.getByLabel('Payment reminder preview').count(),0)
})

financeJourney('Finance WhatsApp launch requires a reviewed recipient, explicit sender and consent','finance-whatsapp-launch',async({page,base})=>{
    await page.goto(base+'/fixture?preview')
    await page.evaluate(()=>{window.financeReviewFixture=true;window.effects={provider:0,otherRpc:0,direct:0,reads:0}})
    await page.getByRole('button',{name:'Request details'}).click()
    const review=page.getByRole('region',{name:'Private payment WhatsApp reminder'})
    assert.equal(await page.evaluate(()=>window.financeReviewCalls),undefined)
    await review.getByRole('button',{name:'Review WhatsApp reminder'}).click()
    await review.getByText(/Synthetic Guardian · WhatsApp ending 0001/).waitFor()
    const send=review.getByRole('button',{name:'Send WhatsApp reminder'})
    assert.equal(await send.isDisabled(),true)
    await review.getByRole('combobox').selectOption('dedicated')
    await review.getByRole('checkbox').check()
    await review.getByRole('combobox').selectOption('managed_shared')
    assert.equal(await send.isDisabled(),true)
    await review.getByRole('checkbox').check()
    await send.click()
    await review.getByRole('status').getByText(/accepted the reminder/).waitFor()
    const calls=await page.evaluate(()=>window.financeReviewCalls)
    assert.deepEqual(calls.map(call=>call.action),['finance_whatsapp_review','finance_whatsapp_reminder'])
    assert.equal(calls[1].params.whatsappSenderModel,'managed_shared')
    assert.equal(calls[1].params.reviewTicket,'managed-review')
    assert.equal(calls[1].params.whatsappConsentConfirmed,true)
    assert.equal(await review.getByRole('button',{name:'Send WhatsApp reminder'}).count(),0)
})

financeJourney('THQ-30 private request refresh shows only current instructions','payer-link',async({page,width,base})=>{
    await page.addInitScript(()=>{
        if(sessionStorage.visible!=='off')window.availableInstructions=[{kind:'link',details:{provider:'Synthetic bank',label:'Club fee',url:'https://pay.example/fee'}}]
    })
    await page.goto(base+'/fixture?private#'+'a'.repeat(36))
    const link=page.getByRole('link',{name:/Club fee/})
    await link.waitFor()
    await capture(page,width,'payer',page.locator('article'))
    await page.evaluate(()=>sessionStorage.visible='off')
    await page.reload()
    await page.getByText('Quote your reference at training').waitFor()
    assert.equal(await link.count(),0)
    assert.match(await page.locator('article').innerText(),/30.00/)
    await page.evaluate(()=>sessionStorage.visible='on')
    await page.reload()
    await link.waitFor()
    await page.goto(base+'/fixture?private#'+'b'.repeat(36))
    await page.getByText(/unavailable/i).first().waitFor()
    assert.equal(await link.count(),0)
})

financeJourney('THQ-31 and THQ-67 combined ledger, scoped attachment and custom categories','ledger',async({page,width})=>{
    await page.evaluate(()=>window.moreExpenses=[80,45].map((amount,i)=>({id:String(i),description:i?'Training bibs':'Court hire',supplierName:i?'Sports supplier':'Sports centre',amount,taxAmount:0,status:'recorded',currency:'GBP',expenseDate:'2026-12-22',receiptPath:'club/sample'+i})))
    await page.getByRole('button',{name:'Expenses & receipts'}).click()
    const ledger=page.locator('section').filter({has:page.getByRole('heading',{name:'Expenses & receipts'})}).last()
    await ledger.getByText(/149.00/).waitFor()
    await capture(page,width,'expenses',ledger)
    await ledger.getByRole('button',{name:'Missing receipts'}).click()
    assert.equal(await ledger.locator('article').count(),1)
    await ledger.getByRole('button',{name:'Add receipt'}).click()
    assert.ok(await page.getByRole('button',{name:'Attach receipt',exact:true}).isDisabled())
    await page.getByLabel('Attach file').setInputFiles({name:'sample.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4 synthetic')})
    await page.getByRole('button',{name:'Attach receipt',exact:true}).click()
    await ledger.getByText('No matching expenses.').waitFor()
    assert.equal(await page.evaluate(()=>window.created),undefined)
    await ledger.getByRole('button',{name:'Log expense'}).click()
    await page.getByLabel('Category',{exact:true}).selectOption('kit')
    await page.getByLabel('Description',{exact:true}).fill('Training equipment')
    await page.getByLabel('Amount',{exact:true}).fill('25.00')
    await page.getByLabel('Payment method',{exact:true}).selectOption('cash')
    const modal=page.locator('div.max-w-2xl').filter({has:page.getByLabel('Attach file')}).last()
    await modal.evaluate(el=>el.scrollTop=0)
    const title=await modal.getByRole('heading',{name:'Log expense'}).boundingBox()
    const close=await modal.getByRole('button',{name:'Close finance window'}).boundingBox()
    assert.ok(title.x+title.width<=close.x)
    await capture(page,width,'expense-form',modal)
    await modal.getByText('Drop an image or PDF here',{exact:false}).scrollIntoViewIfNeeded()
    await capture(page,width,'expense-attachment',modal)
    await page.getByRole('button',{name:'Add category'}).click()
    await page.getByLabel('New category name').fill('Training aids')
    await page.getByRole('button',{name:'Save category'}).click()
    await page.getByRole('button',{name:'Archive category'}).waitFor()
    await page.getByRole('button',{name:'Log expense',exact:true}).last().click()
    await page.getByText('Expense logged successfully.').waitFor()
    const [row]=await page.evaluate(()=>window.created)
    assert.equal(row.categoryId,'new-category')
    assert.equal(row.paymentMethod,'cash')
    assert.equal(row.receiptPath,null)
})

financeJourney('THQ-67 Income defaults and archive preserve the draft','income-category',async({page})=>{
    await page.getByRole('button',{name:'Income',exact:true}).click()
    await page.getByRole('button',{name:'Add income'}).last().click()
    const category=page.getByRole('combobox',{name:'Category',exact:true})
    await category.selectOption('sponsor')
    await page.getByRole('button',{name:'Add category'}).click()
    await page.getByLabel('New category name').fill('Community grants')
    await page.getByRole('button',{name:'Save category'}).click()
    page.once('dialog',dialog=>dialog.accept())
    await page.getByRole('button',{name:'Archive category'}).click()
    await page.getByRole('button',{name:'Archive category'}).waitFor({state:'detached'})
    assert.equal(await category.inputValue(),'')
    assert.equal(await page.evaluate(()=>window.category.p_group),'income')
})

financeJourney('THQ-68 empty, unpaid, break-even and matched records','empty-briefing',async({page,width})=>{
    await page.addInitScript(()=>{
        const unpaid=!!sessionStorage.unpaid
        window.expenses=[]
        window.months=[{month_start:'2026-12-01',net:0,total_income:unpaid?20:0,expenses:unpaid?20:0,member_income:0,other_income:unpaid?20:0}]
        window.fees=unpaid?[{amountDue:50,waivedAmount:0,amountPaid:0,outstandingAmount:50,status:'due',currency:'GBP'}]:[]
        window.payments=unpaid?[{amount:20,allocatedAmount:20,unallocatedAmount:0,currency:'GBP',status:'recorded'}]:[]
    })
    const assistant=page.getByRole('region',{name:'Intelligent Finance Assistant'})
    async function open(){
        await page.reload()
        await page.getByRole('button',{name:'Intelligent Finance',exact:true}).click()
        await assistant.getByText('Your financial briefing').waitFor()
        return assistant.innerText()
    }
    const empty=await open()
    for(const text of ['No fees due','N/A','No recorded payments','No activity'])assert.ok(empty.includes(text),text)
    assert.doesNotMatch(empty,/positive|matched|Recommended actions/i)
    await capture(page,width,'empty',assistant)
    await page.evaluate(()=>sessionStorage.unpaid='yes')
    const due=await open()
    assert.match(due,/0%/)
    assert.match(due,/Break-even/)
    assert.match(due,/All recorded payments matched/)
})

financeJourney('THQ-69 scoped briefing handles partial refunds, waivers, overdue and read-only preview','briefing',async({page,width})=>{
    await page.evaluate(()=>{
        window.effects={otherRpc:0,provider:0,reads:0,direct:0}
        const fee={id:'fee',organisationId:'club',chargeType:'custom',dueDate:'2020-12-01',description:'Subscription',status:'part_paid',amountDue:110,waivedAmount:10,amountPaid:70,outstandingAmount:30,currency:'GBP'}
        window.fees=[fee,{...fee,status:'waived',amountDue:30,waivedAmount:10,amountPaid:20,outstandingAmount:0},{...fee,status:'cancelled',amountDue:700}]
        window.payments=[{status:'part_refunded',amount:100,allocatedAmount:70,unallocatedAmount:30,currency:'GBP'}]
    })
    await page.getByRole('button',{name:'Intelligent Finance',exact:true}).click()
    const assistant=page.getByRole('region',{name:'Intelligent Finance Assistant'})
    await assistant.getByText('75%',{exact:true}).waitFor()
    const text=await assistant.innerText()
    assert.match(text,/30.00 overdue/)
    assert.match(text,/8,270.00/)
    assert.match(text,/partial refunds/)
    assert.doesNotMatch(text,/All recorded payments matched/)
    await capture(page,width,'assistant',assistant)
    await assistant.getByText(/Payment reminder drafts/).click()
    await assistant.getByRole('button',{name:'Preview reminder'}).click()
    await page.frameLocator('iframe').getByText('Subscription').waitFor()
    assert.equal(await page.getByRole('button',{name:/send|reissue/i}).count(),0)
    await page.keyboard.press('Escape')
    assert.deepEqual(await page.evaluate(()=>window.effects),{reads:3,provider:0,direct:0,otherRpc:0})
    await assistant.getByRole('button',{name:/Complete expense records/}).click()
    await page.locator('button[aria-pressed=true]').filter({hasText:'Missing receipts'}).waitFor()
    await page.getByRole('button',{name:'Intelligent Finance',exact:true}).click()
    await assistant.getByRole('button',{name:/treasurer report/}).click()
    await page.getByRole('button',{name:'Generate report'}).waitFor()
})

financeJourney('Final Finance receipt camera stream, denied, cancelled and unsupported','capture',async({page,width})=>{
    const button=name=>page.getByRole('button',{name,exact:true})
    await button('Expenses & receipts').click()
    await page.evaluate(()=>{
        window.mode='denied'
        Object.defineProperty(navigator.mediaDevices,'getUserMedia',{configurable:true,value:async()=>{
            if(window.mode==='denied')throw new DOMException('Permission denied')
            const canvas=document.createElement('canvas')
            canvas.width=320
            canvas.height=240
            canvas.getContext('2d').fillText('Synthetic receipt',10,50)
            window.camera=canvas.captureStream(10)
            return window.camera
        }})
    })
    await button('Take receipt photo').click()
    await page.getByText('Camera unavailable. Use Upload receipt instead.').waitFor()
    await page.evaluate(()=>window.mode='allow')
    await button('Take receipt photo').click()
    await page.getByRole('dialog').getByRole('button',{name:'Cancel'}).click()
    await page.getByText(/Photo cancelled/).waitFor()
    await button('Take receipt photo').click()
    await button('Capture photo').click()
    await page.getByAltText('Selected receipt preview').waitFor()
    assert.equal(await page.evaluate(()=>window.camera.getTracks()[0].readyState),'ended')
    await button('Cancel').click()
    assert.equal(await page.evaluate(()=>window.uploads),undefined)
    await page.evaluate(()=>Object.defineProperty(navigator.mediaDevices,'getUserMedia',{value:undefined}))
    await button('Reports').click()
    await button('Expenses & receipts').click()
    assert.equal(await button('Take receipt photo').count(),0)
    await page.getByText(/Camera unavailable. Upload/).waitFor()
    await button('Upload receipt').waitFor()
})

financeJourney('Final Finance corrections retain 58 expense, early payment, assistant and CSV totals','corrections',async({page,width})=>{
    await page.addInitScript(()=>{
        window.expenses=[{id:'equipment',description:'Equipment purchase',supplierName:'Example supplier',categoryName:'Equipment',
            status:'paid',amount:58,taxAmount:0,currency:'GBP',expenseDate:'2026-12-28',receiptPath:'club/old'}]
        window.fees=[{amountDue:20,amountPaid:20,waivedAmount:0,status:'paid',dueDate:'2099-01-10',currency:'GBP',outstandingAmount:0}]
        window.payments=[{amount:20,allocatedAmount:20,unallocatedAmount:0,currency:'GBP',status:'recorded'}]
        window.months=[{month_start:'2026-12-01',net:-38,total_income:20,expenses:58,member_income:20,other_income:0}]
        window.finalReport={period:{fromDate:'2026-07-01',toDate:'2026-12-28'},currency:'GBP',
            incomeByCategory:[],expensesByCategory:[{category:'Equipment',amount:58}],trend:window.months,outstandingBalances:[]}
    })
    await page.reload()
    const button=name=>page.getByRole('button',{name,exact:true})
    const ledger=page.locator('section').filter({has:page.getByRole('heading',{name:'Expenses & receipts'})}).last()
    const assistant=page.getByRole('region',{name:'Intelligent Finance Assistant'})
    const dialog=page.getByRole('dialog')
    const dialogButton=name=>dialog.getByRole('button',{name,exact:true})
    async function report(stage){
        await button('Reports').click()
        await page.getByLabel('From',{exact:true}).fill('2026-07-01')
        await page.getByLabel('To',{exact:true}).fill('2026-12-28')
        await button('Generate report').click()
        await page.getByText(/Generated .* UTC/).waitFor()
        const download=button('Download Report (CSV)')
        assert.ok(await download.evaluate(e=>e.scrollWidth<=e.clientWidth&&e.querySelector('svg')!==null))
        const [file]=await Promise.all([page.waitForEvent('download'),download.click()])
        const csv=await (await import('node:fs/promises')).readFile(await file.path(),'utf8')
        for(const expected of ['TournamentHQ Academy FC','Club-wide','2026-07-01','2026-12-28','Equipment','"Recent-month total","20.00","0.00","20.00","58.00","-38.00"','"Current outstanding (at generation)","0.00"'])assert.ok(csv.includes(expected),expected)
        if(stage==='after')await capture(page,width,'download',download.locator('xpath=ancestor::section[1]'))
    }
    await report('before')
    await button('Expenses & receipts').click()
    await button('View receipt').waitFor()
    await capture(page,width,'expense',ledger)
    for(const mode of ['Cancel','Close correction','Escape']){
        await button('Remove receipt').click()
        assert.ok(await dialogButton('Cancel').evaluate(e=>document.activeElement===e))
        if(mode==='Cancel')await capture(page,width,'remove')
        if(mode==='Escape')await page.keyboard.press('Escape')
        else await dialogButton(mode).click()
        await dialog.waitFor({state:'hidden'})
    }
    await button('Replace receipt').click()
    await dialogButton('Cancel').click()
    assert.equal(await page.evaluate(()=>window.edits),undefined)
    await button('Replace receipt').click()
    await dialog.getByLabel('Attach file').setInputFiles({name:'better.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4 fixture')})
    await dialog.getByText('Preview PDF').waitFor()
    await capture(page,width,'replace',dialog)
    await page.evaluate(()=>window.failed=true)
    await dialogButton('Replace receipt').click()
    await dialog.getByRole('alert').waitFor()
    assert.equal(await page.evaluate(()=>window.expenses[0].receiptPath),'club/old')
    await page.evaluate(()=>window.failed=false)
    await dialogButton('Replace receipt').click()
    await page.getByText('Receipt replaced. Expense unchanged.').waitFor()
    assert.equal(await page.evaluate(()=>window.expenses[0].receiptPath),'club/better.pdf')
    await button('Intelligent Finance').click()
    await assistant.getByText('100%',{exact:true}).waitFor()
    assert.match(await assistant.innerText(),/20.00 of .*20.00 after refunds/)
    assert.match(await assistant.innerText(),/includes early payments/)
    assert.match(await assistant.innerText(),/38.00/)
    await capture(page,width,'intelligent',assistant)
    await button('Expenses & receipts').click()
    await button('Remove receipt').click()
    await dialogButton('Remove receipt').click()
    await button('Add receipt').waitFor()
    assert.deepEqual(await page.evaluate(()=>window.expenses.map(row=>[row.id,row.amount,row.receiptPath])),[['equipment',58,null]])
    await button('With receipts').click()
    await ledger.getByText('No matching expenses.').waitFor()
    await button('Missing receipts').click()
    await button('Add receipt').waitFor()
    await button('All expenses').click()
    await capture(page,width,'detached',ledger)
    await button('Intelligent Finance').click()
    await assistant.getByText(/1 missing/).waitFor()
    await report('after')
})
