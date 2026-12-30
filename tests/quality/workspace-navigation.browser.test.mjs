import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync,mkdirSync} from 'node:fs'
import {chromium} from 'playwright'
import {workspaceServer} from './workspaceServer.mjs'

// Real portal, header, selector, access matrix, plan rules and workspace context.
// Replace network services and leaf modules so opening an action never executes it.
const out=process.env.NAV_OUTPUT
if(out)mkdirSync(out,{recursive:true})
const baseline=JSON.parse(readFileSync('tests/quality/navigation-baseline.json','utf8'))
const cases={club:{},tournament:{kind:'tournament'},platform:{kind:'platform'},limited:{role:'content_editor'},official:{role:'match_official'},organiser:{kind:'tournament',role:'competition_manager'},expired:{expired:true},starter:{kind:'tournament',plan:'starter'}}
test('NAV-01 to NAV-13 scoped navigation',async()=>{
    const server=await workspaceServer()
    let browser
    try{
        await server.listen()
        const base='http://127.0.0.1:'+server.httpServer.address().port
        browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROME})
        const page=await browser.newPage({hasTouch:true,viewport:{width:1440,height:960}})
        page.setDefaultTimeout(4000)
        const errors=[]
        page.on('console',m=>{if(m.type()==='error')console.log(m.text().slice(0,110))});page.on('pageerror',e=>{errors.push(e.message);console.log(e.message)})
        await page.route('**/*',r=>r.request().url().startsWith(base+'/')?r.continue():r.abort())
        const go=async fixture=>{
            await page.goto(base+'/test?fixture='+encodeURIComponent(JSON.stringify(fixture)))
            await page.locator('#admin').waitFor()
        }
        const shot=async name=>{if(out)await page.screenshot({path:out+'/'+name+'.png'})}
        const size=width=>page.setViewportSize({width,height:width<800?844:960})
        const nav=page.getByRole('navigation',{name:'Administration modules'})
        const inventory={}
        const button=(name,root=page)=>root.getByRole('button',{name,exact:true})
        const route=(id,scope=nav)=>scope.locator('[data-module="'+id+'"]')
        const openAll=async()=>{const closed=nav.locator('button[aria-expanded=false]');while(await closed.count())await closed.first().click()}
        const normal={'Communications Centre':'Communications','Tournament Communications':'Communications','Platform Communications':'Customer Communications'}
        const fit=async()=>assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),page.url())
        for(const [key,fixture] of Object.entries(cases)){
            await go(fixture)
            await openAll()
            inventory[key]=await nav.locator('button[data-module]').evaluateAll(nodes=>nodes.map(n=>n.dataset.module))
            assert.deepEqual(inventory[key].sort(),baseline[key].map(id=>normal[id]||id).sort(),key)
            await fit()
        }
        console.log('NAV-01 unchanged inventory',Object.entries(inventory).map(([key,v])=>key+' '+v.length).join(', '))
        const modal=page.locator('#wn-dialog[open]')
        const search=modal.getByRole('combobox')
        const results=modal.getByRole('option')
        const current=async id=>assert.equal(await route(id).getAttribute('aria-current'),'page',id)
        const escape=()=>page.keyboard.press('Escape')
        const find=async term=>{await button('Find a feature').click();await search.fill(term)}
        const switcher=page.getByRole('button',{name:/^Switch workspace,/})
        // THQ-70: the same eight authorised routes in two independent Club groups.
        const content='Content & Commercial', settings='Club Settings'
        const moved=[
            ['Club Profile & Website','Articles','Media','Sponsors','Enquiries'],
            ['Seasons','User Access','WhatsApp Setup'],
        ]
        const titles=()=>nav.locator('.wn-section').allTextContents()
        const expanded=async title=>button(title,nav).getAttribute('aria-expanded')
        await page.evaluate(()=>localStorage.clear())
        await go({})
        assert.deepEqual(await titles(),['People & Membership','Club Operations',content,settings])
        for(const title of [content,settings])await button(title,nav).click()
        await button(content,nav).click()
        assert.equal(await expanded(settings),'true')
        await button(content,nav).click()
        await button(settings,nav).click()
        assert.equal(await expanded(content),'true')
        await button(settings,nav).click()
        assert.deepEqual(await nav.locator('section').evaluateAll(nodes=>nodes.slice(-2).map(n=>
            [...n.querySelectorAll('[data-module]')].map(item=>item.dataset.module))),moved)
        for(const id of moved.flat()){
            await route(id).click()
            await current(id)
            const main=await page.locator('main').innerText()
            assert.ok(main.trim()&&!/access denied/i.test(main),id)
        }
        for(const id of ['Sponsors','Seasons','WhatsApp Setup']){
            await find(id)
            assert.ok((await results.first().innerText()).startsWith(id))
            await search.press('Enter')
            await current(id)
        }
        await button('Collapse navigation').click()
        for(const [index,title] of [content,settings].entries()){
            await button(title,nav).click()
            assert.deepEqual(await modal.locator('[data-module]').evaluateAll(nodes=>nodes.map(n=>n.dataset.module)),moved[index])
            await route(moved[index][0],modal).click()
            assert.equal(await button(title,nav).getAttribute('data-active'),'true')
        }
        await button('Expand navigation').click()
        await size(390)
        for(const id of ['Articles','Seasons']){
            await button('Open menu').tap()
            await route(id,modal).tap()
            await modal.waitFor({state:'hidden'})
            await fit()
        }
        await size(1440)
        await current('Seasons')
        await go(cases.limited)
        assert.deepEqual(await titles(),[content])
        assert.equal(await nav.locator('[data-module="Seasons"]').count(),0)
        await go(cases.tournament)
        assert.deepEqual(await titles(),['Competition Management','Match Operations','Communications','Content & Commercial','Administration'])
        await go(cases.platform)
        assert.deepEqual(await titles(),['Customer Management','Operations & Support'])
        console.log('THQ-70 relocation, search, independent sections, rail, touch and role boundaries passed')
        for(const [kind,group,id,term] of [
            ['club','People & Membership','Registrations','enrolment'],
            ['tournament','Match Operations','Fixtures','schedule'],
            ['platform','Operations & Support','Customer Support Centre','support']
        ]){
            await page.evaluate(()=>localStorage.clear())
            await go({kind,foreign:kind==='platform'})
            assert.equal(await switcher.count(),0)
            await shot(kind+'-dashboard')
            await route(id).click()
            await current(id)
            await page.locator('main').getByText(({club:'Registrations',tournament:'Fixtures',platform:'Customer Support Centre'})[kind],{exact:true}).first().waitFor()
            await shot(kind+'-expanded')
            await page.keyboard.press('Control+k')
            await search.press('ArrowDown')
            assert.equal(await search.getAttribute('aria-activedescendant'),'thq-result-1')
            await search.press('ArrowUp')
            await search.fill('no-match-ever')
            await modal.getByRole('status').waitFor()
            await button('Clear search').click()
            assert.equal(await results.count(),inventory[kind].length)
            await escape()
            await current(id)
            await route('Dashboard').click()
            await find(term)
            await shot(kind+'-search')
            await search.press('Enter')
            await current(id)
            await find(kind==='club'?'registration':kind==='platform'?'dues':'registration')
            if(kind==='platform')assert.equal(await results.count(),0)
            else assert.match(await results.first().innerText(),kind==='club'?/Registrations/:/Competition Teams/)
            await escape()
            assert.ok(await button('Find a feature').evaluate(n=>n===document.activeElement))
            await button('Collapse navigation').click()
            assert.equal(await button(group).getAttribute('data-active'),'true')
            await shot(kind+'-rail')
            await page.reload()
            await button(group).click()
            await shot(kind+'-flyout')
            await route(id,modal).click()
            await button('Expand navigation').click()
            await current(id)
            await openAll()
            const routes=kind==='club'?['Club Finance','WhatsApp Setup','Communications']:
                kind==='platform'?['Organisations','Platform Operations','Customer Communications']:
                ['Competition Teams','Tournament Rules','Auto Fixture Generator','AI Tournament Director','Fixtures','Results','Communications']
            if(kind==='tournament')await page.locator('.wn-toolbar select').selectOption('b')
            for(const target of routes){
                await route(target).click()
                await current(target)
                assert.doesNotMatch(await page.locator('main').innerText(),/access denied/i)
            }
            if(kind==='tournament'){
                assert.equal(await page.locator('.wn-toolbar select').inputValue(),'b')
                assert.equal(await route('Clubs').innerText(),'Schools')
            }
            await shot(kind+'-comms')
            await page.evaluate(()=>{location.hash='saved'})
            await page.goBack();await page.goForward()
            assert.ok(page.url().endsWith('#saved'))
            await current(routes.at(-1))
            await route(id).click()
            if(kind==='tournament')await page.locator('main').getByText('Academy Invitational',{exact:true}).first().waitFor()
            await page.emulateMedia({reducedMotion:'reduce'})
            for(const width of [768,720,390]){
                await size(width)
                await fit()
                if(width===390)await shot(kind+'-compact')
                await button('Open menu').tap()
                await button('Close menu').focus()
                await page.keyboard.press('Shift+Tab')
                assert.ok(await modal.evaluate(n=>n.contains(document.activeElement)))
                assert.equal(await page.evaluate(()=>document.body.style.overflow),'hidden')
                await escape()
                await modal.waitFor({state:'hidden'})
                assert.ok(await button('Open menu').evaluate(n=>n===document.activeElement))
            }
            await button('Open menu').click()
            await page.mouse.click(380,300)
            await modal.waitFor({state:'hidden'})
            await button('Open menu').click()
            await button('Close menu').click()
            await button('Open menu').tap()
            await route(id,modal).scrollIntoViewIfNeeded()
            await shot(kind+'-drawer')
            await route(id,modal).tap()
            await modal.waitFor({state:'hidden'})
            await button('Open menu').click()
            await find(term)
            await results.first().tap()
            await modal.waitFor({state:'hidden'})
            await size(1440)
            await current(id)
            console.log(kind,'keyboard, rail, touch, drawer, history and module selection passed')
        }
        await go({})
        await button('People & Membership').click()
        await page.reload()
        assert.equal(await button('People & Membership').getAttribute('aria-expanded'),'false')
        await go({id:'someone-else'})
        assert.equal(await button('People & Membership').getAttribute('aria-expanded'),'true')
        await go({long:true,id:'someone-else'})
        await fit()
        await size(390);await fit();await size(1440)
        await route('Registrations').click()
        await find('dues')
        await page.evaluate(()=>window.show({role:'content_editor'}))
        await modal.waitFor({state:'hidden'})
        await openAll()
        await shot('limited')
        for(const term of ['dues','whatsapp','support','enrolment']){
            await find(term)
            assert.equal(await results.count(),0)
            await escape()
        }
        await page.evaluate(()=>window.show({revoked:true}))
        await page.getByText(/Access denied for/).waitFor()
        assert.equal(await nav.count(),0)
        await go({kind:'platform',multi:true})
        await page.evaluate(()=>localStorage.clear())
        await switcher.click()
        await shot('switcher')
        assert.equal(await modal.locator('.wn-row').count(),3)
        await modal.getByText('Summer Cup Organisers').click()
        await route('Competitions').waitFor()
        await current('Dashboard')
        await switcher.click()
        await modal.getByText('Academy FC').click()
        await route('Registrations').waitFor()
        await current('Dashboard')
        assert.equal(await route('Competitions').count(),0)
        assert.deepEqual(errors,[])
    }finally{await browser?.close();await server.close()}
})
