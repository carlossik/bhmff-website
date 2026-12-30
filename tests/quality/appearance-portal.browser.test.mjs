import {test} from 'node:test'
import assert from 'node:assert/strict'
import {chromium} from 'playwright'
import axe from 'axe-core'
import {workspaceServer} from './workspaceServer.mjs'

test('THQ-74 / THQ-66 workspace appearance and selector contrast', async () => {
    const server=await workspaceServer({appearance:true})
    let browser
    try {
        await server.listen()
        const base='http://127.0.0.1:'+server.httpServer.address().port
        browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROME})
        const page=await browser.newPage({hasTouch:true})
        page.setDefaultTimeout(15000)
        const errors=[]
        page.on('pageerror',e=>errors.push(e.message))
        await page.route('**/*',r=>r.request().url().startsWith(base+'/')?r.continue():r.abort())
        const show=async kind=>{
            await page.goto(base+'/test?fixture='+encodeURIComponent(JSON.stringify({kind})))
            await page.locator('#admin').waitFor()
            await page.addScriptTag({content:axe.source})
        }
        const shot=async name=>{
            if(process.env.THQ_OUT)await page.screenshot({path:process.env.THQ_OUT+'/'+name+'.png'})
        }
        const issues=[]
        let scans=0
        const scan=async name=>{
            // Measure the settled theme, after any existing button transitions.
            await page.evaluate(()=>Promise.all(document.getAnimations()
                .filter(a=>a instanceof CSSTransition).map(a=>a.finished.catch(()=>{}))))
            const failures=await page.evaluate(async()=>{
                const results=await window.axe.run('#admin',{runOnly:['color-contrast','button-name','select-name','aria-valid-attr-value']})
                return results.violations.flatMap(v=>v.nodes.map(n=>[v.id,n.html.slice(0,68),n.any[0]?.data?.contrastRatio]))
            })
            scans++
            if(failures.length)issues.push([name,failures.slice(0,6)])
        }
        const nav=page.getByRole('navigation',{name:'Administration modules'})
        const route=async name=>{
            const closed=nav.locator('button[aria-expanded=false]')
            while(await closed.count())await closed.first().click()
            await nav.locator('[data-module="'+name+'"]').click()
            await page.evaluate(()=>scrollTo(0,0))
        }
        const menu=page.locator('.thq-appearance')
        const trigger=menu.locator('summary')
        const isOpen=()=>menu.evaluate(el=>el.open)
        const radio=name=>menu.getByRole('radio',{name,exact:true})
        const setMode=async (label,mode,mobile)=>{
            const press=async element=>mobile?element.tap():element.click()
            await press(trigger)
            assert.ok(await isOpen())
            await press(radio(label))
            await page.locator('#admin[data-thq-appearance="'+mode+'"]').waitFor()
            assert.equal(await isOpen(),false)
            assert.ok(await trigger.evaluate(el=>el===document.activeElement))
        }
        const modes=[['TournamentHQ Classic','classic'],['Dark mode','dark'],['High contrast','contrast'],
            ['System default','dark'],['Light mode','light']]
        for(const kind of ['club','tournament','platform']){
            await page.setViewportSize({width:1400,height:940})
            await page.emulateMedia({colorScheme:'dark'})
            await show(kind)
            if(kind==='platform')await page.getByText('TournamentHQ Internal Operations').waitFor()
            if(kind==='club'){
                await route('Club Profile & Website')
                await page.getByText('Offline',{exact:true}).waitFor()
            }
            for(const mobile of [false,true]){
                const size=mobile?'mobile':'desktop'
                await page.setViewportSize(mobile?{width:390,height:844}:{width:1400,height:940})
                for(const [label,mode] of modes){
                    await setMode(label,mode,mobile)
                    if(label==='System default'){
                        await page.emulateMedia({colorScheme:'light'})
                        await page.locator('#admin[data-thq-appearance="light"]').waitFor()
                        await page.emulateMedia({colorScheme:'dark'})
                        await page.locator('#admin[data-thq-appearance="dark"]').waitFor()
                    }
                    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),kind+' '+size)
                    if(label!=='System default')await scan(kind+' '+size+' '+mode)
                    if(kind==='club' || mode==='light')await shot(kind+'-'+size+'-'+mode)
                }
                await trigger.focus()
                await page.keyboard.press('Enter')
                await page.keyboard.press('Tab')
                assert.ok(await radio('Light mode').evaluate(el=>document.activeElement===el))
                await page.keyboard.press('Escape')
                assert.equal(await isOpen(),false)
                assert.ok(await trigger.evaluate(el=>el===document.activeElement))
                await page.keyboard.press('Space')
                await page.keyboard.press('Tab')
                await page.keyboard.press('Enter')
                assert.equal(await isOpen(),false)
                assert.ok(await trigger.evaluate(el=>el===document.activeElement))
                await trigger.click()
                await trigger.click()
                assert.equal(await isOpen(),false)
                await trigger.click()
                await menu.locator('legend').click()
                assert.ok(await isOpen())
                await scan(kind+' '+size+' open')
                await shot(kind+'-'+size+'-open')
                const bell=page.locator('.admin-notification-bell')
                if(await bell.count()){
                    if(mobile)await bell.tap()
                    else await bell.click()
                    await page.locator('.admin-notification-panel').waitFor()
                    await bell.click()
                } else await page.locator('.wn-toolbar').first().click({position:{x:2,y:2}})
                assert.equal(await isOpen(),false)
                assert.equal(await page.locator('#admin').getAttribute('data-thq-appearance'),'light')
            }
            if(kind!=='club')continue
            await page.setViewportSize({width:1400,height:940})
            await page.evaluate(()=>{window.syntheticLive=true})
            await route('Dashboard')
            await route('Club Profile & Website')
            await page.getByRole('button',{name:'Take Website Offline'}).click()
            await page.getByRole('dialog').waitFor()
            await scan('confirmation')
            await page.keyboard.press('Escape')
            await page.getByRole('dialog').waitFor({state:'hidden'})
            const accent=page.getByLabel('Accent colour hex value')
            await accent.fill('#071006')
            await page.getByText(/Check website contrast/).waitFor()
            assert.equal(await accent.inputValue(),'#071006')
            await route('Squad')
            const team=page.getByRole('combobox',{name:/Team/})
            await team.waitFor()
            const season=page.getByRole('combobox',{name:/^Season/})
            await season.selectOption('winter')
            await team.locator('option',{hasText:'No teams'}).waitFor({state:'attached'})
            assert.ok(await team.isDisabled())
            await season.selectOption('summer')
            await team.locator('option[value=United]').waitFor({state:'attached'})
            for(const [label,mode] of modes){
                await setMode(label,mode,false)
                const scheme=await team.evaluate(el=>getComputedStyle(el).colorScheme)
                assert.equal(scheme,mode==='light'?'light':'dark')
                await team.selectOption('United')
                await scan('Team '+mode)
                await team.focus()
                await page.keyboard.press('ArrowDown')
                assert.equal(await team.inputValue(),'Rovers')
                await page.waitForFunction(()=>window.squadRead?.[2]==='Rovers')
                assert.deepEqual(await page.evaluate(()=>window.squadRead),['club','summer','Rovers'])
                // Native OS popups cannot be captured by Playwright. Check the actual option styles.
                for(const option of await team.or(season).locator('option').all()){
                    const pair=await option.evaluate(el=>{
                        const style=getComputedStyle(el)
                        return [style.color,style.backgroundColor]
                    })
                    const [fg,bg]=pair.map(value=>{
                        const color=new axe.commons.color.Color()
                        color.parseString(value)
                        return color
                    })
                    assert.ok(axe.commons.color.getContrast(bg,fg)>=4.5,pair.join(' / '))
                }
            }
            await shot('squad')
            await page.setViewportSize({width:390,height:844})
            await team.tap({trial:true})
            await team.selectOption('United')
            await shot('squad-mobile')
            await scan('Team mobile')
            await page.setViewportSize({width:1400,height:940})
            await route('Sponsors')
            await page.getByRole('table').waitFor()
            for(const [label,mode] of modes){
                await setMode(label,mode,false)
                await scan('table '+mode)
            }
        }
        console.log(scans,'focused axe scans across three workspaces, including selector, dialog and table states')
        assert.deepEqual(errors,[])
        assert.equal(issues.length,0,JSON.stringify(issues))
    } finally {await browser?.close();await server.close()}
})
