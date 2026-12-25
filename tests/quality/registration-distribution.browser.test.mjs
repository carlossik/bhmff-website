import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { chromium } from 'playwright'
import { createServer } from 'vite'

test('manages Academy invitations without exposing saved link secrets or using native confirmation', async () => {
    const screenshotDir=process.env.REGISTRATION_INVITATION_SCREENSHOTS
    if (screenshotDir) await mkdir(screenshotDir,{recursive:true})
    const backend=`
      const active={id:'existing',club:'Synthetic Academy FC',team:'Test Team A',season:'2026/27',created_at:'2026-01-02',expires_at:'2099-01-01',revoked_at:null,used_at:null,individual:false,recipient:null,distributable:true}
      const expired={...active,id:'expired',team:'Expired Team',created_at:'2025-01-01',expires_at:'2025-12-31'}
      const history=[]
      const scopes=[{teamId:'team',seasonId:'season',label:'Test Team A · 2026/27'}]
      const adult={id:'adult',player_first_name:'Synthetic',player_last_name:'Adult',team:'Test Adult Team',
        submitted_at:'2026-01-02',date_of_birth:null,public_unverified:true,relationship_type:'self',guardian_name:'Synthetic Adult'}
      const youth={...adult,id:'youth',player_last_name:'Youth',relationship_type:'mother'}
      const veterans={...adult,id:'veterans',player_last_name:'Veterans'}
      const submissions=[adult,youth,veterans]
      export const supabase={
        rpc:async(name,args)=>{
          if(name==='list_club_registration_workspace') return {data:{scopes,declarations:[],links:[],submissions}}
          if(name==='staff_registration_guardian_options'||name==='list_registration_confirmations'||name==='search_registration_publication_content') return {data:[]}
          if(name==='get_public_registration_review') return {data:null}
          if(name==='registration_link_setup') return {data:{mode:'youth',declaration:'declaration',declarationVersion:'v1'}}
          if(name==='registration_review_age_policy') return {data:{}}
          if(name==='record_club_registration_review'){return {data:null}}
          if(name==='registration_review_requires_dob') return {data:args.p_submission!=='adult'}
          if(name==='approve_staff_reviewed_registration'){
            if (!args.p_confirmed || args.p_submission!=='adult') throw new Error('Unsafe approval attempted')
            adult.approved_at='2026-01-03'
            return {data:'member'}
          }
          if(name==='list_registration_link_management') return {data:[active,expired]}
          if(name==='club_registration_approval_default') return {data:'verified_individual'}
          if(name==='issue_configured_registration_link'){
            if(args.p_auto!==Boolean(args.p_email)) throw new Error('Individual automatic-enrolment choice not preserved')
            return {data:[{link_id:'issued-link',secret:'a'.repeat(64)}]}
          }
          if(name==='list_registration_distribution_history') return {data:history}
          if(name==='revoke_club_registration_link'){active.revoked_at='2026-01-03';return {data:null}}
          if(name==='prepare_registration_distribution'){
            history.unshift({id:args.p_request,channel:args.p_channel,recipient:args.p_recipient,staff_name:'Synthetic Staff',status:'prepared',created_at:'2026-01-03',completed:false})
            return {data:{linkId:'synthetic-child',individual:false,secret:'a'.repeat(64)}}
          }
          throw new Error('Unexpected fixture RPC')
        },
        from:()=>({select:()=>({eq:()=>({in:async()=>({data:[]})})})}),
        functions:{invoke:()=>{throw new Error('Live invocation was attempted')}},
      }
    `
    const server=await createServer({
        logLevel:'error', server:{host:'127.0.0.1',port:0},
        plugins:[{
            name:'registration-management-fixture',enforce:'pre',
            resolveId(source){
                if(source.endsWith('/lib/supabaseClient')) return '\0distribution-backend'
                if(source==='/distribution-fixture.tsx') return '\0distribution-fixture'
            },
            load(id){
                if(id==='\0distribution-backend') return backend
                if(id==='\0distribution-fixture') return `
                    import '/src/styles.css'
                    import React from 'react'
                    import {createRoot} from 'react-dom/client'
                    import {InternationalTelephoneInput} from '/src/components/common/InternationalTelephoneInput'
                    import {ClubRegistrations} from '/src/components/admin/Registrations/ClubRegistrations'
                    function TelephoneFixture() {
                        const [saved,setSaved]=React.useState('+233241234567')
                        const [legacy,setLegacy]=React.useState('0241234567')
                        const [empty,setEmpty]=React.useState('')
                        return React.createElement(React.Fragment, null,
                            React.createElement(InternationalTelephoneInput, {label:'Saved telephone', fieldClassName:'block', value:saved, onChange:setSaved, organisationCountry:'NG'}),
                            React.createElement(InternationalTelephoneInput, {label:'Legacy telephone', fieldClassName:'block', value:legacy, onChange:setLegacy, organisationCountry:'GH', preserveLegacy:true}),
                            React.createElement(InternationalTelephoneInput, {label:'New telephone', fieldClassName:'block', value:empty, onChange:setEmpty, organisationCountry:'NG'}),
                            React.createElement('output', {'data-testid':'canonical'}, empty))
                    }
                    createRoot(document.getElementById('root')).render(location.search
                        ? React.createElement(TelephoneFixture) : React.createElement(ClubRegistrations,{organisationId:'synthetic'}))
                `
            },
            configureServer(vite){
                vite.middlewares.use(async(request,response,next)=>{
                    if(!request.url?.startsWith('/distribution-test')) return next()
                    response.setHeader('Content-Type','text/html')
                    response.end(await vite.transformIndexHtml(request.url,'<meta name="viewport" content="width=device-width, initial-scale=1"><div id="root"></div><script type="module" src="/distribution-fixture.tsx"></script>'))
                })
            },
        }],
    })
    let browser
    try {
        await server.listen()
        browser=await chromium.launch(process.env.PLAYWRIGHT_CHROME?{executablePath:process.env.PLAYWRIGHT_CHROME}:{})
        const page=await browser.newPage({viewport:{width:390,height:880},colorScheme:'dark'})
        page.setDefaultTimeout(10000)
        const dialogs=[]
        page.on('dialog',async dialog=>{dialogs.push(dialog.type());await dialog.dismiss()})
        await page.route('**/.netlify/functions/telephone-region',route=>route.fulfill({json:{country:'GH'}}))
        const screenshot=async name=>{if(screenshotDir) await page.screenshot({path:resolve(screenshotDir,name+'.png'),fullPage:true})}
        await page.goto('http://127.0.0.1:'+server.httpServer.address().port+'/distribution-test')
        await page.getByRole('button',{name:'Registration links',exact:true}).click()
        await page.getByRole('button',{name:'Send via WhatsApp'}).waitFor()
        assert.equal(await page.getByText(/Expired Team/).count(),0)
        assert.equal(await page.getByLabel('Complete registration URL').count(),0)
        await page.getByLabel('Team and season').selectOption('0')
        await page.getByText('Club declaration: v1').waitFor()
        assert.equal(await page.getByLabel('Age cutoff date').count(),0)
        assert.equal(await page.getByLabel('Recipient email').count(),0)
        await page.getByRole('button',{name:'Prepare an individual invitation'}).click()
        await page.getByLabel('Recipient email').fill('verified-guardian@example.invalid')
        await page.getByRole('checkbox',{name:/Allow automatic enrolment for a previously verified guardian/}).check()
        await page.getByRole('button',{name:'Create link',exact:true}).last().click()
        await page.getByRole('region',{name:'Registration link created'}).waitFor()
        await page.getByRole('button',{name:'Use a reusable team link'}).click()
        assert.equal(await page.getByRole('checkbox',{name:/Allow automatic enrolment/}).count(),0)
        await page.getByRole('button',{name:'Create link',exact:true}).last().click()
        await screenshot('registration-links-mobile')
        await page.setViewportSize({width:1280,height:950})
        await screenshot('registration-links-desktop')
        await page.setViewportSize({width:390,height:880})
        await page.getByRole('button',{name:'Send via WhatsApp'}).click()
        await page.getByText(/Local numbers use \+233/).waitFor()
        await page.getByLabel('Recipient telephone',{exact:true}).fill('0241234567')
        await page.getByLabel('The recipient agreed to receive this registration invitation.').check()
        await page.getByRole('button',{name:'Prepare manual invitation'}).click()
        const whatsApp=await page.getByRole('link',{name:'Open in WhatsApp'}).getAttribute('href')
        assert.match(whatsApp,/^https:\/\/wa\.me\/233241234567\?text=/)
        assert.match(decodeURIComponent(whatsApp),/#token=a{64}/)
        await screenshot('whatsapp-invitation-mobile')
        const composer=page.getByRole('dialog',{name:'Send registration link'})
        assert.equal(await composer.evaluate(node=>node.scrollWidth<=node.clientWidth),true)
        await page.setViewportSize({width:1280,height:950})
        await screenshot('whatsapp-invitation-desktop')
        await page.setViewportSize({width:390,height:880})
        await page.keyboard.press('Escape')
        await page.getByRole('button',{name:'Send via SMS'}).click()
        await page.getByLabel('Recipient telephone',{exact:true}).fill('+234 802 123 4567')
        await page.getByLabel('The recipient agreed to receive this registration invitation.').check()
        await page.getByRole('button',{name:'Prepare manual invitation'}).click()
        assert.match(await page.getByRole('link',{name:'Open SMS composer'}).getAttribute('href'),/^sms:\+2348021234567\?body=/)
        await page.keyboard.press('Escape')
        await page.getByRole('button',{name:'Send via Email'}).click()
        await page.getByLabel('Recipient email').fill('synthetic@example.invalid')
        await page.getByLabel('The recipient agreed to receive this registration invitation.').check()
        await page.getByRole('button',{name:'Prepare manual invitation'}).click()
        await page.getByRole('link',{name:'Open email composer'}).waitFor()
        await page.keyboard.press('Escape')
        await page.getByRole('button',{name:'Revoke Link',exact:true}).click()
        const confirmation=page.getByRole('dialog',{name:'Revoke registration link?'})
        await confirmation.waitFor()
        await screenshot('registration-revocation-mobile')
        await confirmation.getByRole('button',{name:'Revoke Link'}).click()
        await page.getByText('No links match this filter.').waitFor()
        await page.getByLabel('Show links').selectOption('Revoked')
        await page.getByRole('heading',{name:'Test Team A · 2026/27',exact:true}).waitFor()
        assert.equal(await page.getByRole('button',{name:'Send via WhatsApp'}).count(),0)
        assert.deepEqual(dialogs,[])
        await page.getByRole('button',{name:'Applications',exact:true}).click()
        const approve=page.getByRole('button',{name:'Approve and register player'})
        for (const name of ['Youth','Veterans']) {
            await page.getByRole('button',{name:new RegExp('Synthetic '+name)}).click()
            await page.getByText('Record the player’s date of birth to check the registration age requirements.').waitFor()
            assert.equal(await approve.isDisabled(),true)
            await page.getByRole('button',{name:'Back to applications'}).click()
        }
        await page.getByRole('button',{name:/Synthetic Adult/}).click()
        await page.getByLabel('Review reason').fill('Synthetic correction request')
        await page.getByRole('button',{name:'Request correction',exact:true}).click()
        await page.getByRole('dialog',{name:'Request a correction?'}).waitFor()
        await screenshot('review-confirmation-mobile')
        await page.setViewportSize({width:1280,height:950})
        await screenshot('review-confirmation-desktop')
        await page.setViewportSize({width:390,height:880})
        await page.getByRole('button',{name:'Cancel',exact:true}).click()
        const eligibility=page.getByRole('checkbox',{name:/I confirmed the player is 18 or over/})
        await eligibility.waitFor()
        assert.equal(await approve.isDisabled(),true)
        await eligibility.check()
        await approve.click()
        await page.getByText('Synthetic Adult has been added to the Squad.').waitFor()
        const fallback=await browser.newPage({locale:'en'})
        await fallback.route('**/.netlify/functions/telephone-region',route=>route.fulfill({status:503}))
        await fallback.goto('http://127.0.0.1:'+server.httpServer.address().port+'/distribution-test?telephone')
        const saved=fallback.getByLabel('Saved telephone',{exact:true})
        assert.equal(await saved.inputValue(),'+233241234567')
        assert.match(await saved.getAttribute('placeholder'),/^\+233/)
        const legacy=fallback.getByLabel('Legacy telephone',{exact:true})
        await legacy.fill('0241234568')
        await legacy.blur()
        assert.equal(await legacy.evaluate(field=>field.validity.valid),false)
        await legacy.fill('+233 24 123 4568')
        await legacy.blur()
        assert.equal(await legacy.evaluate(field=>field.validity.valid),true)
        const empty=fallback.getByLabel('New telephone',{exact:true})
        assert.match(await empty.getAttribute('placeholder'),/^\+234/)
        await empty.fill('08021234567')
        await empty.blur()
        assert.equal(await fallback.getByTestId('canonical').textContent(),'+2348021234567')
        assert.equal(await saved.inputValue(),'+233241234567')
        await fallback.close()
    } finally { await browser?.close();await server.close() }
})
