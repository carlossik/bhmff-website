import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { chromium } from 'playwright'
import { createServer } from 'vite'
import { registrationCorrectionTemplate, registrationInvitationTemplate } from '../../supabase/functions/_shared/registrationInvitation.ts'

async function exerciseRegistrationDistribution(settingsOnly = false, archiveOnly = false, ordinaryEmailResult = '', mailboxOnly = false, recoveryOnly = false, correctionOnly = false) {
    const screenshotDir=process.env.REGISTRATION_INVITATION_SCREENSHOTS
    if (screenshotDir) await mkdir(screenshotDir,{recursive:true})
    const backend=`
      const active={id:'existing',club:'Synthetic Academy FC',team:'Test Team A',season:'2026/27',created_at:'2026-01-02',expires_at:'2099-01-01',revoked_at:null,used_at:null,individual:false,recipient:null,distributable:true}
      const expired={...active,id:'expired',team:'Expired Team',created_at:'2025-01-01',expires_at:'2025-12-31'}
      const issuedLinks=[]
      const scopes=[{teamId:'team',seasonId:'season',label:'Test Team A · 2026/27'}]
      const adult={id:'adult',player_first_name:'Synthetic',player_last_name:'Adult',team:'Test Adult Team',
        submitted_at:'2026-01-02',date_of_birth:null,public_unverified:true,relationship_type:'self',guardian_name:'Synthetic Adult'}
      const youth={...adult,id:'youth',player_last_name:'Youth',relationship_type:'mother'}
      const veterans={...adult,id:'veterans',player_last_name:'Veterans'}
      const correction={...youth,id:'correction',player_last_name:'Correction',review_state:'correction_requested',
        review_reason:'Sensitive internal fixture note',verified_email:'original@example.invalid'}
      const submissions=[adult,youth,veterans,correction]
      const archives=new Set()
      let identifierSettings={scheme:null,enabled:false,schemes:[{code:'fa-fan',label:'FA Number (FAN)',sport:'football'}],
          teams:[{id:'team',name:'Test Team A',enabled:null},{id:'adult-team',name:'Test Adult Team',enabled:null}]}
      export const supabase={
        rpc:async(name,args)=>{
          if(name==='list_club_mailbox_folders'||name==='change_club_mailbox_folder'){
            if(args.p_org!=='synthetic'||!['email','whatsapp'].includes(args.p_channel)) throw new Error('Incorrect mailbox scope')
            const key='synthetic-mailbox-fixture:'+args.p_channel
            const state=JSON.parse(sessionStorage.getItem(key)||'{}')
            if(name==='list_club_mailbox_folders') return {data:args.p_items.filter(key=>state[key]).map(item_key=>({item_key,folder:state[item_key]}))}
            if(args.p_action==='empty_trash'&&!args.p_confirmed) throw new Error('Confirmation required')
            const keys=args.p_action==='empty_trash'?Object.keys(state).filter(key=>state[key]==='trash'):args.p_items
            const next={archive:'archive',trash:'trash',restore:'active',empty_trash:'removed'}[args.p_action]
            keys.forEach(key=>state[key]=next)
            sessionStorage.setItem(key,JSON.stringify(state))
            return {data:keys.length}
          }
          if(name==='get_club_email_address') return {data:null}
          if(name==='team_player_identifier_scheme') return {data:{label:'FA Number (FAN)'}}
          if(name==='player_identifier_settings') return {data:identifierSettings}
          if(name==='set_player_identifier_settings') {
            window.savedIdentifierSettings=args
            identifierSettings={...identifierSettings,scheme:args.p_scheme,enabled:args.p_enabled,
              teams:identifierSettings.teams.map(team=>({...team,enabled:args.p_overrides.find(row=>row.id===team.id)?.enabled??null}))}
            return {data:null}
          }
          if(name==='list_archived_club_registration_applications') return {data:Array.from(archives,submission_id=>({submission_id}))}
          if(name==='set_club_registration_application_archive') {
            if(args.p_org!=='synthetic'||args.p_submission!=='youth') throw new Error('Invalid archive scope')
            if(args.p_archive) archives.add(args.p_submission)
            else archives.delete(args.p_submission)
            return {data:null}
          }
          if(name==='list_registration_member_candidates') return {data:[]}
          if(name==='can_delete_synthetic_club_application') return {data:false}
          if(name==='read_registration_signature_image') return {data:null}
          if(name==='list_club_registration_workspace') return {data:{scopes,declarations:[],links:[],submissions}}
          if(name==='list_registration_outcome_deliveries') return {data:args.p_submission==='adult'
            ? [{id:'historical-delivery',outcome:'submitted',channel:'email',status:'delivered'}]
            : [{id:'test-event',outcome:'rejected',channel:'whatsapp',status:'permission_required'}]}
          if(name==='staff_registration_guardian_options'||name==='list_registration_confirmations'||name==='list_club_registration_outcomes'||name==='search_registration_publication_content') return {data:[]}
          if(name==='read_registration_external_identifier') return {data:args.p_submission==='youth'
            ? {label:'FA Number (FAN)',value:'001234',conflict:true} : null}
          if(name==='get_public_registration_review'||name==='get_public_registration_address_review') return {data:null}
          if(name==='correct_staff_reviewed_registration'){
            window.savedCorrection=args
            return {data:null}
          }
          if(name==='registration_link_setup') return {data:{mode:'youth',declaration:'declaration',declarationVersion:'v1'}}
          if(name==='registration_review_age_policy') return {data:{}}
          if(name==='issue_accountless_registration_correction'){
            window.correctionRequest=args
            return {data:[{link_id:'correction-link',secret:'c'.repeat(64)}]}
          }
          if(name==='registration_correction_communication_context') return {data:{club:'Synthetic Academy FC',team:'Test Team A',
            season:'2026/27',email:'original@example.invalid',whatsapp:'+233241234567'}}
          if(name==='record_club_registration_review'){return {data:null}}
          if(name==='registration_review_requires_dob') return {data:args.p_submission!=='adult'}
          if(name==='approve_staff_reviewed_registration'){
            if (!args.p_confirmed || args.p_submission!=='adult') throw new Error('Unsafe approval attempted')
            adult.approved_at='2026-01-03'
            return {data:'member'}
          }
          if(name==='list_registration_link_management') return {data:[...issuedLinks,active,expired]}
          if(name==='club_registration_approval_default') return {data:'verified_individual'}
          if(name==='get_or_create_reusable_registration_link'||name==='read_reusable_registration_link'){
            if(args.p_org!=='synthetic') throw new Error('Invalid reusable scope')
            if(active.revoked_at) return {error:{code:'42501',message:'Revoked link'}}
            if (${recoveryOnly}) {
              if(args.p_original_secret && args.p_original_secret!=='a'.repeat(64))
                return {error:{code:'22023',message:'The original URL does not match this registration link.'}}
              if(args.p_original_secret) sessionStorage.setItem('fixture-link-restored','true')
              return {data:[{link_id:active.id,secret:sessionStorage.getItem('fixture-link-restored')?'a'.repeat(64):null}]}
            }
            return {data:[{link_id:active.id,secret:'a'.repeat(64)}]}
          }
          if(name==='issue_configured_registration_link'){
            if(args.p_auto!==Boolean(args.p_email)) throw new Error('Individual automatic-enrolment choice not preserved')
            const id='issued-'+issuedLinks.length
            issuedLinks.unshift({...active,id,individual:Boolean(args.p_email),recipient:args.p_email})
            return {data:[{link_id:id,secret:'a'.repeat(64)}]}
          }
          if(name==='revoke_club_registration_link'){
            const link=[active,...issuedLinks].find(item=>item.id===args.p_link)
            link.revoked_at='2026-01-03'
            return {data:null}
          }
          throw new Error('Unexpected fixture RPC')
        },
        from:()=>{const query={select:()=>query,eq:()=>query,is:()=>query,in:()=>query,maybeSingle:async()=>({data:null}),
            then:resolve=>resolve({data:[],count:0})};return query},
        functions:{invoke:async(name,options)=>{
          if(name==='communications'&&options?.body?.action==='provider_status') return {data:{providers:[
            {channel:'email',registrationOutcomeDispatchEnabled:false,organisationChannelEnabled:false,configured:false},
            {channel:'whatsapp',registrationOutcomeDispatchEnabled:false,organisationChannelEnabled:false,configured:false},
          ]}}
          throw new Error('Live invocation was attempted')
        }},
      }
    `
    const server=await createServer({
        logLevel:'error', server:{host:'127.0.0.1',port:0},
        plugins:[{
            name:'registration-management-fixture',enforce:'pre',
            resolveId(source){
                if(source.endsWith('/lib/supabaseClient')) return '\0distribution-backend'
                if(source.endsWith('/context/OrganisationContext')) return '\0organisation'
                if((source.endsWith('/services/communicationsService') || source==='./communicationsService')) return '\0communications'
                if(source==='./ClubWhatsAppInbox' && mailboxOnly!=='whatsapp') return '\0inbox'
                if(source==='/distribution-fixture.tsx') return '\0distribution-fixture'
            },
            load(id){
                if(id==='\0distribution-backend') return backend
                if(id==='\0organisation') return `const state={currentOrganisation:{id:'synthetic',name:'Synthetic Academy FC',organisation_type:'club'},currentRole:'super_admin'}; export const useOrganisation=()=>state`
                if(id==='\0inbox') return 'export const ClubWhatsAppInbox=()=>null'
                if(id==='\0communications') return `
                    export const communicationsService={
                        getHistory:async()=>[{deliveryId:'fixture-email',recipientName:'Synthetic email recipient',channel:'email',
                            status:'delivered',sourceType:'registration_outcome',queuedAt:'2026-01-02T12:00:00Z'},
                            {deliveryId:'fixture-email-second',recipientName:'Second email recipient',channel:'email',
                            status:'delivered',sourceType:'manual_message',queuedAt:'2026-01-02T11:00:00Z'}],
                        sentEmailDetail:async(org,id)=>{
                            if(org!=='synthetic'||id!=='fixture-email') throw new Error('Incorrect email scope')
                            return {recipient:'recipient@example.invalid',sender:'Synthetic Academy FC <club@example.invalid>',
                                subject:'Registration confirmed',text:'Original synthetic welcome text',
                                html:'<h1>Original synthetic welcome</h1>',original:true}
                        },
                        getRecipientDirectory:async()=>[],getTemplates:async()=>[],
                        getProviderStatus:async()=>[{channel:'email',provider:'resend',configured:true,dryRun:false,
                            replyVerified:true,registrationInvitationsEnabled:!window.mockInvitationDisabled},{channel:'whatsapp',provider:window.mockWhatsApp?'meta':'unconfigured',
                            configured:Boolean(window.mockWhatsApp),dryRun:false,registrationInvitationsEnabled:true}],
                        whatsAppAction:async(_org,action)=>action==='whatsapp_club_inbox'
                            ? {connected:true,inbound:[{provider_message_id:'first-synthetic',sender_phone:'+447700900001',
                                body:'First synthetic WhatsApp message',created_at:'2026-01-02T12:00:00Z'},
                                {provider_message_id:'second-synthetic',sender_phone:'+447700900001',
                                body:'Second synthetic WhatsApp message',created_at:'2026-01-02T12:01:00Z'}],outbound:[]}
                            : {templates:[${JSON.stringify(registrationInvitationTemplate)},${JSON.stringify(registrationCorrectionTemplate)}]},
                        send:async input=>{
                            window.testDelivery=input
                            return window.rejectEmailDelivery ? {accepted:0,failed:1,skipped:0} : {accepted:1,failed:0,skipped:0}
                        }
                    }`
                if(id==='\0distribution-fixture') return `
                    import '/src/styles.css'
                    import '/src/styles/adminTournamentHQTheme.css'
                    import '/src/styles/adminAppearance.css'
                    import React from 'react'
                    import {createRoot} from 'react-dom/client'
                    import {InternationalTelephoneInput} from '/src/components/common/InternationalTelephoneInput'
                    import {CommunicationsManager} from '/src/components/admin/Communications/CommunicationsManager'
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
                    function Workspace() {
                        const [draft,setDraft]=React.useState()
                        const [communications,setCommunications]=React.useState(false)
                        return React.createElement(React.Fragment,null,
                            React.createElement('div',{hidden:communications},
                                React.createElement('button',{onClick:()=>setCommunications(true)},'Open Communications Centre'),
                                React.createElement(ClubRegistrations,{organisationId:'synthetic',onCompose:next=>{
                                    setDraft(next);setCommunications(true)
                                }})),
                            communications && React.createElement(CommunicationsManager,{registrationDraft:draft,
                                onRegistrationReturn:()=>{setCommunications(false);setDraft(undefined)}}))
                    }
                    createRoot(document.getElementById('root')).render(location.search
                        ? React.createElement(TelephoneFixture) : React.createElement(Workspace))
                `
            },
            configureServer(vite){
                vite.middlewares.use(async(request,response,next)=>{
                    if(!request.url?.startsWith('/distribution-test')) return next()
                    response.setHeader('Content-Type','text/html')
                    response.end(await vite.transformIndexHtml(request.url,'<meta name="viewport" content="width=device-width, initial-scale=1"><div id="admin"><div id="root"></div></div><script type="module" src="/distribution-fixture.tsx"></script>'))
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
        await page.addInitScript(() => Object.defineProperty(navigator, 'clipboard', {
            value: { writeText: async value => { window.copiedRegistrationLink=value } },
        }))
        const dialogs=[]
        page.on('dialog',async dialog=>{dialogs.push(dialog.type());await dialog.dismiss()})
        await page.route('**/.netlify/functions/telephone-region',route=>route.fulfill({json:{country:'GH'}}))
        const screenshot=async name=>{if(screenshotDir) await page.screenshot({path:resolve(screenshotDir,name+'.png'),fullPage:true})}
        await page.goto('http://127.0.0.1:'+server.httpServer.address().port+'/distribution-test',{waitUntil:'domcontentloaded',timeout:30000})
        async function checkCorrectionRequest() {
            await page.getByRole('button',{name:/Synthetic Correction/}).click()
            const createCorrection=page.getByRole('button',{name:'Create private correction link'})
            assert.equal(await createCorrection.isDisabled(),true)
            await page.getByRole('checkbox',{name:'Primary emergency contact telephone'}).check()
            await page.getByLabel('Applicant-facing reason',{exact:true}).fill('Update the emergency telephone.')
            await page.getByLabel('Internal staff notes (private)').fill('Sensitive internal fixture note')
            await createCorrection.click()
            await page.getByRole('heading',{name:'Private correction link created'}).waitFor()
            const request=await page.evaluate(()=>window.correctionRequest)
            assert.deepEqual(request.p_fields,['emergencyPhone'])
            assert.equal(request.p_reason,'Update the emergency telephone.')
            assert.equal(await page.getByRole('button',{name:'Copy Link',exact:true}).count(),0)
            assert.equal(await page.getByRole('button',{name:'Send via WhatsApp',exact:true}).isDisabled(),true)
            await screenshot('correction-link-mobile')
            await page.setViewportSize({width:1280,height:950})
            await screenshot('correction-link-desktop')
            await page.getByRole('button',{name:'Send via Email'}).click()
            const correctionComposer=page.getByRole('region',{name:'Registration correction request'})
            assert.equal(await correctionComposer.getByLabel('Recipient email').inputValue(),'original@example.invalid')
            assert.equal(await correctionComposer.getByLabel('Recipient email').getAttribute('readonly'),'')
            assert.match(await correctionComposer.getByLabel('Subject').inputValue(),/Registration update requested/)
            const correctionBody=await correctionComposer.getByPlaceholder('Write your message…').inputValue()
            assert.ok(correctionBody.includes('/register/player#token='+'c'.repeat(64)))
            assert.ok(!correctionBody.includes('Sensitive internal fixture note'))
            return correctionComposer
        }
        if (correctionOnly) { await checkCorrectionRequest(); return }
        if (recoveryOnly) {
            const openLinks=()=>page.getByRole('button',{name:'Registration links',exact:true}).click()
            const show=()=>page.getByRole('button',{name:'Show link for copying',exact:true}).first().click()
            await openLinks()
            await show()
            const original=page.getByLabel('Original registration URL')
            const save=page.getByRole('button',{name:'Save original link'})
            assert.equal(await save.isDisabled(),true)
            const origin=new URL(page.url()).origin
            await original.fill(origin+'/r/other#token='+'a'.repeat(64))
            await save.click()
            await page.getByText('Paste the original registration URL for this link.').waitFor()
            await original.fill(origin+'/register/player#token='+'b'.repeat(64))
            await save.click()
            await page.getByText('The original URL does not match this registration link.').waitFor()
            await original.fill(origin+'/register/player#token='+'a'.repeat(64))
            await save.click()
            await page.getByText('Original link saved. You can copy it now or return to copy it later.').waitFor()
            const recovered=page.getByRole('region',{name:'Registration link created'})
            await recovered.getByRole('button',{name:'Copy link',exact:true}).click()
            assert.equal(await page.evaluate(()=>window.copiedRegistrationLink),origin+'/r/existing#token='+'a'.repeat(64))
            await page.reload()
            await openLinks()
            await show()
            await recovered.waitFor()
            assert.equal(await original.count(),0)
            const select=page.getByLabel('Team and season')
            for (const [width,appearance,scheme,background] of [
                [390,'','dark','rgb(7, 16, 6)'],
                [1280,'light','light','rgb(255, 255, 255)'],
            ]) {
                await page.setViewportSize({width,height:880})
                await page.locator('#admin').evaluate((root,mode)=>{
                    if (mode) root.dataset.thqAppearance=mode
                    else delete root.dataset.thqAppearance
                },appearance)
                assert.equal(await select.evaluate(el=>getComputedStyle(el).colorScheme),scheme)
                const option=select.locator('option').filter({hasText:'Test Team A'})
                assert.equal(await option.evaluate(el=>getComputedStyle(el).backgroundColor),background)
                await select.focus()
                await select.press('ArrowDown')
                assert.equal(await select.inputValue(),'0')
                await select.selectOption('')
            }
            return
        }
        if (mailboxOnly==='whatsapp') {
            await page.getByRole('button',{name:'Open Communications Centre',exact:true}).click()
            await page.getByRole('button',{name:'WhatsApp',exact:true}).first().click()
            const folder=name=>page.getByRole('navigation',{name:'WhatsApp folders'}).getByRole('button',{name,exact:true})
            const conversation=page.getByRole('button',{name:/First synthetic WhatsApp message|Second synthetic WhatsApp message/})
            const first=page.locator('ol').getByRole('listitem').filter({hasText:'First synthetic WhatsApp message'})
            const second=page.locator('ol').getByRole('listitem').filter({hasText:'Second synthetic WhatsApp message'})
            await conversation.click()
            await first.getByRole('button',{name:'Delete',exact:true}).click()
            await first.waitFor({state:'hidden'})
            await second.waitFor()
            await folder('Trash').click()
            await conversation.click()
            await first.getByRole('button',{name:'Restore',exact:true}).click()
            await first.waitFor({state:'hidden'})
            await folder('Inbox').click()
            await page.getByLabel('Select all visible messages').check()
            await page.getByRole('button',{name:'Archive',exact:true}).last().click()
            await folder('Archive').click()
            await conversation.click()
            await first.waitFor()
            await second.waitFor()
            return
        }
        if (mailboxOnly) {
            const openEmail = async () => {
                await page.getByRole('button',{name:'Open Communications Centre',exact:true}).click()
                await page.getByRole('button',{name:'Email',exact:true}).first().click()
            }
            const folder = name => page.getByRole('navigation',{name:'Email folders'}).getByRole('button',{name,exact:true})
            const original = page.getByRole('button',{name:/Synthetic email recipient/})
            const second = page.getByRole('button',{name:/Second email recipient/})
            const detail = page.getByRole('region',{name:'Email delivery details'})
            await openEmail()
            await folder('Sent').click()
            await original.click()
            await detail.getByRole('button',{name:'Delete',exact:true}).click()
            await original.waitFor({state:'hidden'})
            await page.reload()
            await openEmail()
            await folder('Trash').click()
            await original.click()
            await detail.getByRole('button',{name:'Restore',exact:true}).click()
            await original.waitFor({state:'hidden'})
            await folder('Sent').click()
            await original.waitFor()
            await page.getByLabel('Select all visible emails').check()
            await page.getByRole('button',{name:'Archive',exact:true}).last().click()
            await second.waitFor({state:'hidden'})
            await folder('Archive').click()
            await original.waitFor()
            await second.waitFor()
            await page.getByLabel('Select all visible emails').check()
            await page.getByRole('button',{name:'Delete',exact:true}).click()
            await folder('Trash').click()
            await second.waitFor()
            await page.getByRole('button',{name:'Empty Trash',exact:true}).click()
            const confirmation=page.getByRole('dialog',{name:'Empty this mailbox’s Trash?'})
            await confirmation.getByRole('button',{name:'Empty Trash',exact:true}).click()
            await second.waitFor({state:'hidden'})
            await original.waitFor({state:'hidden'})
            return
        }
        if (archiveOnly) {
            await page.getByRole('button',{name:'Applications',exact:true}).click()
            const folder=page.getByLabel('Application folder')
            const youth=page.getByRole('button',{name:/Synthetic Youth/})
            await youth.click()
            await page.getByRole('button',{name:'Archive application',exact:true}).click()
            await page.getByRole('dialog').getByRole('button',{name:'Archive application',exact:true}).click()
            await folder.waitFor()
            await youth.waitFor({state:'hidden'})
            await folder.selectOption('archived')
            await youth.click()
            await page.getByRole('button',{name:'Restore application',exact:true}).click()
            await page.getByRole('dialog').getByRole('button',{name:'Restore application',exact:true}).click()
            await folder.waitFor()
            await youth.waitFor({state:'hidden'})
            await folder.selectOption('active')
            await youth.waitFor()
            return
        }
        if (ordinaryEmailResult) {
            await page.getByRole('button',{name:'Open Communications Centre',exact:true}).click()
            await page.getByRole('button',{name:'Email',exact:true}).first().click()
            await page.getByRole('button',{name:'Compose email',exact:true}).click()
            await page.getByRole('button',{name:'Other contact',exact:true}).click()
            await page.getByPlaceholder('name@example.com').fill('synthetic@example.invalid')
            const composer = page.getByRole('region',{name:'New email'})
            await composer.getByPlaceholder('Write your message…').fill('Synthetic operational email')
            await page.evaluate(reject=>{window.rejectEmailDelivery=reject},ordinaryEmailResult==='failed')
            await composer.getByRole('button',{name:'Send email',exact:true}).click()
            if (ordinaryEmailResult==='failed') {
                await composer.getByText('No message was accepted for delivery.',{exact:false}).waitFor()
            } else {
                await composer.waitFor({state:'hidden'})
                await page.getByRole('button',{name:'Sent',exact:true}).waitFor()
            }
            const request = await page.evaluate(()=>window.testDelivery)
            assert.equal(request.sourceType,'manual_message')
            assert.deepEqual(request.channels,['email'])
            assert.equal(request.recipients[0].email,'synthetic@example.invalid')
            assert.equal(request.body,'Synthetic operational email')
            return
        }
        if (settingsOnly) {
            await page.getByRole('button',{name:'Settings',exact:true}).click()
            const clubDefault=page.getByLabel('Enable for teams by default')
            const youth=page.getByLabel('Test Team A',{exact:true})
            const adult=page.getByLabel('Test Adult Team',{exact:true})
            const save=page.getByRole('button',{name:'Save identifier settings'})
            await clubDefault.check()
            await adult.selectOption('off')
            await save.click()
            await page.getByRole('status').getByText('Identifier settings saved.').waitFor()
            assert.deepEqual(await page.evaluate(()=>window.savedIdentifierSettings.p_overrides),[{id:'adult-team',enabled:false}])
            await clubDefault.uncheck()
            await youth.selectOption('on')
            await adult.selectOption('on')
            await save.click()
            await page.getByRole('status').getByText('Identifier settings saved.').waitFor()
            const result=await page.evaluate(()=>window.savedIdentifierSettings)
            assert.equal(result.p_scheme,'fa-fan')
            assert.equal(result.p_enabled,false)
            assert.deepEqual(result.p_overrides,[{id:'team',enabled:true},{id:'adult-team',enabled:true}])
            await screenshot('identifier-settings-mobile')
            await page.setViewportSize({width:1280,height:900})
            await screenshot('identifier-settings-desktop')
            return
        }

        await page.getByRole('button',{name:'Registration links',exact:true}).click()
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
        const reusable = page.getByRole('button',{name:'Show link for copying',exact:true}).first()
        await reusable.click()
        const priorLink = await page.getByRole('region',{name:'Registration link created'}).locator('input').inputValue()
        assert.match(priorLink,/\/r\/existing#token=/)
        await page.getByRole('button',{name:'Create link',exact:true}).last().click()
        await page.getByText(/FA Number.*Enabled and optional for this team/).waitFor()
        const newLink = page.getByRole('region',{name:'Registration link created'})
        await newLink.getByRole('button',{name:'Send via Email'}).waitFor()
        await newLink.getByRole('button',{name:'Send via WhatsApp'}).waitFor()
        await newLink.getByRole('button',{name:'Copy link',exact:true}).click()
        await page.evaluate(()=>{window.mockInvitationDisabled=true})
        await newLink.getByRole('button',{name:'Send via Email'}).click()
        await page.getByRole('heading',{name:'Communications Centre'}).waitFor()
        const composer=page.getByRole('region',{name:'Registration invitation'})
        await composer.getByLabel('Subject').waitFor()
        assert.match(await composer.getByLabel('Subject').inputValue(),/Synthetic Academy FC/)
        const message=composer.getByPlaceholder('Write your message…')
        const generatedLink=(await message.inputValue()).match(/https?:[^\s]+#token=[a-f0-9]{64}/)[0]
        assert.equal(generatedLink,priorLink)
        assert.match(await message.inputValue(),/Test Team A \(2026\/27\)/)
        assert.equal(await page.evaluate(()=>window.copiedRegistrationLink),generatedLink)
        await composer.getByLabel('Recipient email').fill('new-parent@example.invalid')
        await composer.getByLabel('The recipient agreed to receive this invitation.').check()
        await composer.getByText(/Registration invitation sending is disabled/).waitFor()
        assert.equal(await composer.getByRole('button',{name:'Send email'}).isDisabled(),true)
        await page.evaluate(()=>{window.mockInvitationDisabled=false})
        await screenshot('registration-email-mobile')
        await page.setViewportSize({width:1280,height:950})
        await screenshot('registration-email-desktop')
        assert.equal(await composer.getByRole('button',{name:'WhatsApp',exact:true}).count(),0)
        await composer.getByRole('button',{name:'Close',exact:true}).last().click()
        await page.getByRole('button',{name:'Discard and return'}).click()
        await newLink.getByRole('button',{name:'Send via WhatsApp'}).click()
        await composer.getByLabel('Recipient mobile number').fill('+234 802 123 4567')
        await composer.getByText(/Live WhatsApp delivery is unavailable/).waitFor()
        assert.equal(await composer.getByRole('button',{name:'Send message'}).isDisabled(),true)
        await screenshot('registration-whatsapp-unavailable-desktop')
        await page.setViewportSize({width:390,height:880})
        await screenshot('registration-whatsapp-unavailable-mobile')
        assert.equal(await composer.getByRole('button',{name:'Email',exact:true}).count(),0)
        await composer.getByRole('button',{name:'Close',exact:true}).last().click()
        await page.getByRole('button',{name:'Discard and return'}).click()
        await newLink.getByRole('button',{name:'Send via Email'}).click()
        assert.match(await message.inputValue(),new RegExp(generatedLink.split('#')[1]))
        await composer.getByLabel('Recipient email').fill('new-parent@example.invalid')
        await composer.getByLabel('The recipient agreed to receive this invitation.').check()
        await composer.getByRole('button',{name:'Send email'}).click()
        const delivery=await page.evaluate(()=>window.testDelivery)
        assert.equal(delivery.recipients[0].email,'new-parent@example.invalid')
        assert.equal(delivery.registrationUrl,generatedLink)
        assert.deepEqual(delivery.channels,['email'])
        await page.getByRole('button',{name:'Registration links',exact:true}).click()
        await page.evaluate(()=>{window.mockWhatsApp=true})
        await page.getByRole('button',{name:'Send via WhatsApp'}).click()
        await composer.getByLabel('Recipient mobile number').fill('+234 802 123 4567')
        await composer.getByLabel('The recipient agreed to receive this invitation.').check()
        await composer.getByRole('button',{name:'Send message'}).click()
        const sentWhatsApp=await page.evaluate(()=>window.testDelivery)
        assert.deepEqual(sentWhatsApp.channels,['whatsapp'])
        assert.equal(sentWhatsApp.recipients[0].whatsappPhone,'+2348021234567')
        assert.equal(sentWhatsApp.whatsappTemplate.parameters['body:4'],generatedLink)
        await page.getByRole('button',{name:'Registration links',exact:true}).click()
        assert.equal(await page.getByRole('button',{name:'Invitation history'}).count(),0)
        assert.equal(await page.getByRole('link',{name:/Open in WhatsApp|Open email composer/}).count(),0)
        const reusableCard = page.getByRole('heading',{name:'Test Team A · 2026/27',exact:true})
            .locator('../..').filter({hasText:'Reusable team link'})
        await reusableCard.getByRole('button',{name:'Revoke Link',exact:true}).click()
        const confirmation=page.getByRole('dialog',{name:'Revoke registration link?'})
        await confirmation.waitFor()
        await screenshot('registration-revocation-mobile')
        await confirmation.getByRole('button',{name:'Revoke Link'}).click()
        await page.getByLabel('Show links').selectOption('Revoked')
        await page.getByRole('heading',{name:'Test Team A · 2026/27',exact:true}).waitFor()
        await reusableCard.getByText('Revoked',{exact:true}).waitFor()
        assert.equal(await reusableCard.getByRole('button',{name:'Send via WhatsApp'}).count(),0)
        assert.equal(await page.getByRole('region',{name:'Registration link created'}).count(),0)
        assert.deepEqual(dialogs,[])
        await page.getByRole('button',{name:'Applications',exact:true}).click()
        const approve=page.getByRole('button',{name:'Approve and register player'})
        for (const name of ['Youth','Veterans']) {
            await page.getByRole('button',{name:new RegExp('Synthetic '+name)}).click()
            const declaration=page.locator('details').filter({hasText:'Signed declaration'})
            await declaration.locator('summary').click()
            assert.equal(await page.getByText('Signed declaration',{exact:true}).count(),1)
            assert.equal(await page.getByRole('button',{name:/Check for a drawn or uploaded signature/}).count(),0)
            assert.equal(await declaration.getByText(/Signed by/).count(),1)
            await page.getByText('Record the player’s date of birth to check the registration age requirements.').waitFor()
            assert.equal(await approve.isDisabled(),true)
            if (name==='Youth') {
                await page.getByText(/001234.*Applicant supplied/).waitFor()
                await page.getByText(/This identifier is already assigned within the club/).waitFor()
            }
            const status=page.getByRole('region',{name:'Registration communications'})
            await status.getByText('Automatic sending disabled',{exact:true}).waitFor()
            await status.getByText('No delivery attempt',{exact:true}).waitFor()
            await status.getByText(/Communication permission required/).waitFor()
            if (name==='Youth' && screenshotDir) await status.screenshot({path:resolve(screenshotDir,'administrator-notification-status.png')})
            await page.getByRole('button',{name:'Back to applications'}).click()
        }
        await page.getByRole('button',{name:/Synthetic Adult/}).click()
        await page.getByRole('button',{name:'Edit application',exact:true}).click()
        const correctionEditor=page.locator('form').filter({has:page.getByRole('heading',{name:'Edit application',exact:true})})
        assert.equal(await correctionEditor.count(),1)
        await correctionEditor.getByText('Change at least one application field.').waitFor()
        await correctionEditor.getByLabel('First name (required)').fill('Synthetic edited')
        await correctionEditor.getByText('Select how the applicant or guardian confirmed the correction.').waitFor()
        await page.evaluate(()=>window.dispatchEvent(new CustomEvent('registration-submission-received',{detail:'synthetic'})))
        assert.equal(await correctionEditor.getByLabel('First name (required)').inputValue(),'Synthetic edited')
        await correctionEditor.getByRole('button',{name:'Cancel',exact:true}).click()
        await correctionEditor.waitFor({state:'detached'})
        await page.getByRole('button',{name:'Edit application',exact:true}).click()
        await correctionEditor.getByLabel('First name (required)').fill('Synthetic corrected')
        await correctionEditor.getByLabel(/How the applicant or guardian confirmed/).selectOption('telephone')
        await correctionEditor.getByText('Enter the reason for the correction.').waitFor()
        await correctionEditor.getByLabel(/Reason for correction/).fill('Confirmed by synthetic applicant')
        await correctionEditor.getByRole('button',{name:'Save correction'}).click()
        await correctionEditor.waitFor({state:'detached'})
        assert.equal(await page.evaluate(()=>window.savedCorrection?.p_confirmed_via),'telephone')
        const historicalStatus=page.getByRole('region',{name:'Registration communications'})
        await historicalStatus.getByText('Automatic sending disabled',{exact:true}).waitFor()
        await historicalStatus.getByText('Delivered',{exact:true}).waitFor()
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
        await page.getByRole('button',{name:'Back to applications'}).click()
        const correctionComposer = await checkCorrectionRequest()
        await screenshot('correction-email-desktop')
        await page.setViewportSize({width:390,height:880})
        assert.equal(await correctionComposer.getByRole('button',{name:'WhatsApp',exact:true}).count(),0)
        await correctionComposer.getByRole('button',{name:'Close',exact:true}).last().click()
        await page.getByRole('button',{name:'Send via WhatsApp'}).click()
        const boundPhone=correctionComposer.getByLabel('Recipient mobile number')
        assert.equal(await boundPhone.inputValue(),'+233241234567')
        assert.equal(await boundPhone.isDisabled(),true)
        await screenshot('correction-whatsapp-mobile')
        await correctionComposer.getByLabel('The recipient agreed to receive this invitation.').check()
        await correctionComposer.getByRole('button',{name:'Send message'}).click()
        const correctionDelivery=await page.evaluate(()=>window.testDelivery)
        assert.equal(correctionDelivery.sourceType,'registration_correction')
        assert.equal(correctionDelivery.sourceId,'correction')
        assert.equal(correctionDelivery.registrationLinkId,'correction-link')
        assert.equal(correctionDelivery.whatsappTemplate.parameters['body:4'],privateLink)
        await page.getByRole('button',{name:'Open Communications Centre',exact:true}).click()
        await page.getByRole('button',{name:'Email',exact:true}).first().click()
        await page.getByRole('button',{name:'Sent',exact:true}).click()
        await page.getByRole('button',{name:/Synthetic email recipient/}).click()
        await page.getByText('Registration confirmed',{exact:true}).waitFor()
        await page.getByText('Original synthetic welcome text',{exact:true}).waitFor()
        await page.getByRole('button',{name:'View branded preview'}).click()
        await page.frameLocator('iframe[title="Read-only branded email preview"]')
            .getByRole('heading',{name:'Original synthetic welcome'}).waitFor()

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
}

test('manages Academy invitations without exposing saved link secrets or using native confirmation', () => exerciseRegistrationDistribution())
test('REG-016 manages club identifier defaults and Academy team overrides', () => exerciseRegistrationDistribution(true))
test('UAT-010 archives and restores a pending application across folders', () => exerciseRegistrationDistribution(false, true))
test('ordinary Other contact email shows when the provider accepted no delivery', () => exerciseRegistrationDistribution(false, false, 'failed'))
test('ordinary Other contact email returns to Sent on provider acceptance', () => exerciseRegistrationDistribution(false, false, 'accepted'))
test('UAT-019 Email archive, Trash, restore and confirmed empty persist through refresh', () => exerciseRegistrationDistribution(false, false, '', true))
test('UAT-019 WhatsApp uses the same individual and bulk mailbox actions', () => exerciseRegistrationDistribution(false, false, '', 'whatsapp'))

test('THQ-15 legacy URL recovery and THQ-66 themed native selection', () => exerciseRegistrationDistribution(false, false, '', false, true))

test('THQ-14 authorised correction request uses selected fields and restricted Email sharing', () => exerciseRegistrationDistribution(false, false, '', false, false, true))
