import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { chromium, devices, firefox, webkit } from 'playwright'
import { createServer } from 'vite'

test('public registration adapts all six stages for youth, adult and veterans', async () => {
    const screenshots = process.env.REGISTRATION_SCREENSHOTS
    if (screenshots) await mkdir(screenshots, { recursive: true })
    const server = await createServer({
        logLevel: 'error',
        server: { host: '127.0.0.1', port: 0 },
        plugins: [{
            name: 'registration-age-fixture',
            enforce: 'pre',
            resolveId(source) {
                if (source.endsWith('/lib/supabaseClient')) return '\0age-backend'
                if (source === '/age-fixture.tsx') return '\0age-fixture'
            },
            load(id) {
                if (id === '\0age-backend') return `
                    export const supabase = { functions:{invoke:async (name,request)=>{
                        if(name!=='club-registration-photo') throw Error('Unknown upload')
                        window.photoUploads=(window.photoUploads||0)+1
                        window.privatePhotoBytes=request.body.size
                        return {data:{ok:true}}
                    }}, rpc: async (name, data) => {
                        if (name === 'registration_player_identifier_scheme') return {data:{
                            code:'fa-fan', label:'FA Number (FAN)', guidance_url:'https://myaccount.thefa.com',
                        }}
                        if (!name.startsWith('submit_public_registration_')) throw Error('Unexpected registration RPC: '+name)
                        window.submissionRpc = name
                        window.submittedApplication = data
                        return { data: 'SYNTHETIC-REF' }
                    } }
                `
                if (id === '\0age-fixture') return `
                    import React from 'react'
                    import '/src/styles.css'
                    import { createRoot } from 'react-dom/client'
                    import { PublicRegistrationWizard } from '/src/pages/public/PublicRegistrationWizard'
                    const journey = location.search.slice(1)
                    const youth = journey === 'youth'
                    createRoot(document.getElementById('root')).render(React.createElement(PublicRegistrationWizard,{secret:'a'.repeat(64),context:{
                        club: 'Synthetic Academy FC', team: youth ? 'Under 16' : journey === 'veterans' ? 'Veterans' : 'Adult Team A',
                        season: '2026/27', ageGroup: youth ? 'U16' : journey === 'veterans' ? '35+' : 'Open age',
                        country: 'GB', primaryColour: '#0f766e', theme:{primary_colour:'#0f766e',accent_colour:'#84cc16'}, crest: 'https://brand.example.invalid/crest.png', individual: false,
                        registrationMode: youth ? 'youth' : 'adult',
                        declarationId: 'fixture', declarationVersion: '1', declarationText: 'I confirm that the details are accurate.',
                        minimumAge: journey === 'veterans' ? 35 : undefined,
                        maximumAge: youth ? 15 : undefined,
                        ageCutoff: youth ? new Date().toISOString().slice(0,10) : journey === 'veterans' ? '2026-12-01' : undefined,
                    }}))
                `
            },
            configureServer(vite) {
                vite.middlewares.use(async (request, response, next) => {
                    if (!request.url?.startsWith('/age-fixture?')) return next()
                    response.setHeader('Content-Type', 'text/html')
                    response.end(await vite.transformIndexHtml(request.url, '<meta name="viewport" content="width=device-width, initial-scale=1"><div id="root"></div><script type="module" src="/age-fixture.tsx"></script>'))
                })
            },
        }],
    })
    let browser
    let activePage
    const evidence = process.env.THQ_BROWSER_EVIDENCE
    const signals = { consoleErrors: 0, failedRequests: 0, httpErrors: 0 }
    try {
        await server.listen()
        const useWebKit = process.env.REGISTRATION_WEBKIT === '1'
        const useFirefox = process.env.REGISTRATION_FIREFOX === '1'
        browser = useWebKit ? await webkit.launch() : useFirefox ? await firefox.launch()
            : await chromium.launch(process.env.PLAYWRIGHT_CHROME ? { executablePath: process.env.PLAYWRIGHT_CHROME } : {})
        console.log('Playwright browser '+(useWebKit?'WebKit':useFirefox?'Firefox':'Chromium')+' '+browser.version())
        for (const journey of ['youth', 'adult', 'veterans']) {
            const youth = journey === 'youth'
            const viewport = useWebKit ? { ...devices['iPhone 13'], colorScheme:'light' }
                : {colorScheme:'dark',viewport: youth ? {width: 1280,height: 950} : {width: 390,height: 844}}
            const page = await browser.newPage({...viewport,...(evidence ? {recordVideo:{dir:evidence}} : {})})
            activePage = page
            if (evidence) {
                await page.context().tracing.start({screenshots:true,snapshots:true,sources:false})
                page.on('console',message=>{ if (message.type()==='error') signals.consoleErrors++ })
                page.on('requestfailed',()=>signals.failedRequests++)
                page.on('response',response=>{ if (response.status()>=400) signals.httpErrors++ })
            }
            const capture = async stage => {
                if (!screenshots || (journey === 'veterans' && !['eligibility-warning','external-identifier'].includes(stage))) return
                await page.evaluate(() => window.scrollTo(0,0))
                await page.screenshot({path: resolve(screenshots,journey + '-' + stage + '.png'),fullPage:true})
            }
            const detected = youth ? 'GB' : journey === 'adult' ? 'GH' : 'NG'
            await page.route('**/.netlify/functions/telephone-region', route => route.fulfill({json:{country:detected}}))
            const crestWidth = journey === 'adult' ? 260 : 150
            const crestShape = youth ? '<circle cx="75" cy="60" r="56" fill="#285f40"/>' : '<rect x="4" y="4" width="98%" height="92%" rx="12" fill="#285f40"/>'
            await page.route('https://brand.example.invalid/crest.png', route => route.fulfill({contentType:'image/svg+xml',
                body:'<svg xmlns="http://www.w3.org/2000/svg" width="'+crestWidth+'" height="120">'+crestShape+
                    '<text x="50%" y="55%" fill="white" text-anchor="middle" font-size="25">AFC</text></svg>'}))
            if (youth && !useWebKit) await page.addInitScript(() => {
                Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { value: async () => {
                    const camera=document.createElement('canvas')
                    camera.width=320
                    camera.height=240
                    const paint=camera.getContext('2d')
                    paint.fillStyle='#285f40'
                    paint.fillRect(0,0,320,240)
                    const stream=camera.captureStream(15)
                    const tick=setInterval(()=>{
                        if (stream.getVideoTracks().every(track=>track.readyState==='ended')) clearInterval(tick)
                        else paint.fillRect(0,0,320,240)
                    },100)
                    return stream
                } })
            })
            page.on('pageerror', error => console.error(error.message))
            page.setDefaultTimeout(10000)
            await page.goto('http://127.0.0.1:' + server.httpServer.address().port + '/age-fixture?' + journey)
            await page.getByText(youth ? 'Complete this form to register a player with our club.' : 'Complete this form to register with our club.', {exact:true}).waitFor()
            await page.getByText(youth ? 'Parent or guardian contact details' : 'Your contact details', {exact:true}).waitFor()
            if (evidence && process.env.THQ_SYNTHETIC_FAILURE_PROBE === '1') {
                assert.fail('Deliberate synthetic assertion failure for the evidence drill')
            }
            const crest = page.locator('img[src="https://brand.example.invalid/crest.png"]')
            await crest.evaluate(image => image.decode())
            const crestLayout = await crest.evaluate(image => ({
                width:image.clientWidth,height:image.clientHeight,fit:getComputedStyle(image).objectFit,
            }))
            assert.equal(crestLayout.width,youth && !useWebKit ? 180 : 140)
            assert.ok(crestLayout.height <= (youth ? 120 : 100))
            assert.equal(crestLayout.fit,'contain')
            await page.getByText(youth ? /U16/ : journey === 'veterans' ? /35\+/ : /Open age/).first().waitFor()
            await page.getByRole('link',{name:'TournamentHQ website (opens in a new tab)'}).waitFor()
            await capture('welcome')
            await page.getByRole('button',{name:'Start registration'}).click()
            if (youth) {
                if (useWebKit) {
                    const encoded=await page.evaluate(()=>{
                        const canvas=document.createElement('canvas')
                        canvas.width=160
                        canvas.height=160
                        const brush=canvas.getContext('2d')
                        brush.fillStyle='#285f40'
                        brush.fillRect(0,0,160,160)
                        return canvas.toDataURL('image/jpeg').split(',')[1]
                    })
                    await page.getByLabel('Choose a photo file').setInputFiles({
                        name:'synthetic-player.jpg', mimeType:'image/jpeg',buffer:Buffer.from(encoded,'base64'),
                    })
                    await page.getByRole('button',{name:'Use cropped photograph'}).click()
                } else {
                    await page.getByRole('button',{name:'Use front camera or webcam'}).click()
                    await page.getByRole('button',{name:'Take photograph'}).click()
                }
                await page.getByRole('img',{name:'Selected player photograph'}).waitFor()
            }
            await page.getByLabel('First name').fill('Synthetic')
            await page.getByLabel('Last name').fill(journey)
            const identifierField = page.getByLabel('FA Number (FAN) (optional)', { exact:true })
            await identifierField.waitFor()
            if (journey !== 'adult') await identifierField.fill(youth ? '001234' : '000765')
            await capture('external-identifier')
            await page.getByLabel('Prefer not to say').check()
            const dob = page.getByLabel('Date of birth')
            const under18 = new Date()
            under18.setUTCFullYear(under18.getUTCFullYear() - 14)
            const youthDob = under18.toISOString().slice(0,10)
            const address = page.getByRole('group', { name:youth ? 'Player residential address' : 'Your residential address' })
            const countryField = address.getByLabel('Country',{exact:true})
            assert.equal(await countryField.inputValue(),'GB')
            assert.equal(await countryField.locator('option:checked').textContent(),'United Kingdom')
            await countryField.selectOption('GH')
            assert.equal(await countryField.locator('option:checked').textContent(),'Ghana')
            await countryField.selectOption('GB')
            const heading = await address.locator('legend').evaluate(legend => {
                const card = legend.closest('.registration-address-fields').getBoundingClientRect()
                const title = legend.getBoundingClientRect()
                return { inset:title.top-card.top, width:title.right-card.left, cardWidth:card.width,
                    accent:getComputedStyle(legend.querySelector('svg')).color,
                    page:getComputedStyle(legend.closest('.registration-wizard')).backgroundColor,
                    panel:getComputedStyle(legend.closest('.registration-address-fields')).backgroundColor,
                    input:getComputedStyle(legend.parentElement.querySelector('input')).backgroundColor }
            })
            assert.ok(heading.inset >= 12 && heading.width <= heading.cardWidth)
            assert.equal(heading.accent,'rgb(132, 204, 22)')
            assert.equal(new Set([heading.page,heading.panel,heading.input]).size,3)
            if (screenshots && !useWebKit) {
                const original = page.viewportSize()
                for (const [layout,width,height] of [['mobile',390,844],['desktop',1280,950]]) {
                    await page.setViewportSize({width,height})
                    await address.locator('..').screenshot({ path:resolve(screenshots,journey+'-address-'+layout+'.png') })
                }
                await page.setViewportSize(original)
            }
            await page.getByLabel('Postcode',{exact:true}).fill('SW1A 1AA')
            await page.getByLabel('Address line 1').fill('1 Example Street')
            await page.getByLabel('Town or city').fill('London')
            const next = () => page.getByRole('button',{name:'Continue',exact:true}).click()
            if (!youth) {
                await dob.fill(journey === 'veterans' ? '2002-01-01' : youthDob)
                await next()
                if (journey === 'veterans') {
                    await page.getByText(/You can submit the application for club review/).waitFor()
                    await capture('eligibility-warning')
                    await page.getByRole('heading',{name:'Contact details',exact:true}).waitFor()
                    await page.getByRole('button',{name:'Back',exact:true}).click()
                } else await page.getByRole('alert').getByText(/parent or guardian must complete/).waitFor()
            }
            await dob.fill(youth ? youthDob : journey === 'veterans' ? '1980-01-01' : '1990-01-01')
            await next()
            await page.getByRole('heading',{name:youth ? 'Parent or guardian details' : 'Contact details',exact:true}).waitFor()
            const mobile = page.getByLabel('Mobile or telephone',{exact:true})
            const callingCode = youth ? '+44' : journey === 'adult' ? '+233' : '+234'
            await page.waitForFunction(({ prefix }) =>
                [...document.querySelectorAll('input[type=tel]')].some(field => field.placeholder.startsWith(prefix)),
                { prefix:callingCode })
            assert.equal(await page.getByRole('searchbox',{name:/Search countries/}).count(),0)
            await capture('progress')
            if (youth) {
                assert.equal(await page.getByLabel('Parent or guardian full name').getAttribute('required'),'')
                await page.getByLabel('Parent or guardian full name').fill('Synthetic Guardian')
                await page.getByLabel('Relationship to player').selectOption('parent')
            } else assert.equal(await page.getByText(/guardian/i).count(),0)
            await page.getByLabel('Email address',{exact:true}).fill(journey + '@example.invalid')
            if (!youth) {
                await mobile.fill('123')
                await mobile.blur()
                await page.getByText('Enter a valid local number or a full international number starting with +.',{exact:true}).waitFor()
            }
            await mobile.fill(youth ? '07400123456' : journey === 'adult' ? '0241234567' : '+234 802 123 4567')
            await next()
            if (youth) await page.getByLabel('Use registering parent or guardian').uncheck()
            await page.getByLabel('Primary contact full name').fill('Emergency Contact')
            await page.getByLabel('Relationship to player',{exact:true}).first().selectOption('friend')
            const emergencyPhones = page.getByLabel('Emergency telephone',{exact:true})
            await emergencyPhones.first().fill(youth ? '+233 24 123 4567' : '+44 7400 123457')
            if (youth) {
                await page.getByLabel('Add a secondary emergency contact').check()
                await page.getByLabel('Secondary contact full name').fill('Second Emergency Contact')
                await page.getByLabel('Relationship to player',{exact:true}).last().selectOption('other')
                await page.getByLabel('Relationship description',{exact:true}).fill('Family friend')
                await emergencyPhones.last().fill('00234 802 123 4567')
                await emergencyPhones.last().blur()
                assert.match(await emergencyPhones.first().inputValue(),/^\+233/)
                assert.match(await emergencyPhones.last().inputValue(),/^\+234/)
                await page.getByRole('button',{name:'Back',exact:true}).click()
                assert.match(await mobile.inputValue(),/^\+44/)
                await next()
                assert.match(await emergencyPhones.first().inputValue(),/^\+233/)
                assert.match(await emergencyPhones.last().inputValue(),/^\+234/)
                await capture('mixed-emergency')
            }
            await next()
            await page.getByLabel('No known relevant conditions').check()
            await next()
            for (const choice of await page.getByRole('radio',{name:'I do not consent',exact:true}).all()) await choice.locator('..').click()
            await page.getByRole('button',{name:'Continue to review'}).click()
            if (youth) {
                const photo=page.getByRole('img',{name:'Player photograph preview'})
                await photo.waitFor()
                await page.getByText('Family friend',{exact:true}).waitFor()
                await page.getByText('No known relevant conditions or allergies',{exact:true}).waitFor()
                if (!useWebKit) await capture('review-desktop')
                await page.setViewportSize({width:390,height:844})
                await capture('review-mobile')
                await page.getByLabel(/I confirm I am authorised/).check()
                await page.getByLabel('Electronic signature').fill('Previous signature')
                await page.getByRole('button',{name:'Edit Parent or guardian details'}).click()
                await page.getByLabel('Email address',{exact:true}).fill('corrected-parent@example.invalid')
                await page.getByRole('button',{name:'Save and return to review'}).click()
                await page.getByRole('heading',{name:'Review and sign',exact:true}).waitFor()
                await page.getByText('corrected-parent@example.invalid',{exact:true}).waitFor()
                assert.equal(await page.getByLabel('Electronic signature').inputValue(),'')
                assert.equal(await page.getByLabel(/I confirm I am authorised/).isChecked(),false)
                await photo.waitFor()
                await page.getByRole('button',{name:'Edit Player details'}).click()
                await page.getByRole('img',{name:'Selected player photograph'}).waitFor()
                await page.getByRole('button',{name:'Remove selected photo'}).click()
                await page.getByLabel('First name').fill('Cancelled edit')
                await identifierField.fill('999999')
                await page.getByRole('button',{name:'Cancel and return to review'}).click()
                await photo.waitFor()
                assert.equal(await page.getByText('Cancelled edit',{exact:true}).count(),0)
                await page.getByRole('button',{name:'Edit Emergency contacts'}).click()
                await page.getByLabel('Secondary contact full name').fill('Updated emergency contact')
                await page.getByRole('button',{name:'Save and return to review'}).click()
                await page.getByText('Updated emergency contact',{exact:true}).waitFor()
                await photo.waitFor()
            }
            if (youth || journey === 'veterans') {
                const outsideYouthBand = new Date()
                outsideYouthBand.setUTCFullYear(outsideYouthBand.getUTCFullYear() - 16)
                const amendedDob = youth ? outsideYouthBand.toISOString().slice(0,10) : '2002-01-01'
                await page.getByRole('button',{name:'Edit Player details',exact:true}).click()
                await dob.fill(amendedDob)
                await page.getByRole('button',{name:'Save and return to review',exact:true}).click()
                await page.getByRole('heading',{name:'Review and sign',exact:true}).waitFor()
                await page.getByText(/You can submit the application for club review/).waitFor()
            }
            await page.getByLabel(youth ? /I confirm I am authorised/ : /I am at least 18/).check()
            if (youth && !useWebKit) {
                await page.getByRole('button', {name:'Draw', exact:true}).click()
                await page.getByLabel('Signatory full name').fill('Synthetic Guardian')
                const canvas = page.getByRole('img', {name:/Draw your signature/})
                await canvas.scrollIntoViewIfNeeded()
                const box = await canvas.boundingBox()
                await page.mouse.move(box.x + 20, box.y + 20)
                await page.mouse.down()
                await page.mouse.move(box.x + 65, box.y + 45, {steps:5})
                await page.mouse.up()
                await page.getByAltText('Signature preview').waitFor()
            } else await page.getByLabel('Electronic signature').fill(youth ? 'Synthetic Guardian' : 'Synthetic ' + journey)
            await page.getByRole('button',{name:'Submit application'}).click()
            await page.getByRole('heading',{name:'Application submitted'}).waitFor()
            await page.getByText(/Thank you for applying to Synthetic Academy FC/).waitFor()
            await page.getByRole('link',{name:'TournamentHQ website (opens in a new tab)'}).waitFor()
            await page.getByText('Application reference SYNTHETIC-REF').waitFor()
            await page.getByRole('button',{name:'Close registration window'}).waitFor()
            assert.equal(await page.getByRole('region',{name:'Email verification'}).count(),0)
            const submitted = await page.evaluate(() => window.submittedApplication)
            if (youth && !useWebKit) {
                assert.equal(await page.evaluate(() => window.submissionRpc),'submit_public_registration_with_signature_image')
                assert.equal(submitted.p_signature_image.method,'draw')
                assert.ok(submitted.p_signature_image.png.length > 60)
            }
            assert.equal(submitted.p_details.playerAddress.country,'GB')
            assert.equal(submitted.p_identifier, youth ? '001234' : journey === 'veterans' ? '000765' : null)
            assert.equal(submitted.p_mobile,youth ? '+447400123456' : journey === 'adult' ? '+233241234567' : '+2348021234567')
            assert.equal(submitted.p_details.emergencyPrimary.phone,youth ? '+233241234567' : '+447400123457')
            if (youth) {
                assert.deepEqual(await page.evaluate(()=>[window.photoUploads,window.privatePhotoBytes>0]),[1,true])
                assert.equal(submitted.p_details.includePhoto,true)
                assert.equal(submitted.p_applicant_email,'corrected-parent@example.invalid')
                assert.equal(submitted.p_details.emergencySecondary.name,'Updated emergency contact')
                assert.equal(submitted.p_details.emergencySecondary.phone,'+2348021234567')
                assert.equal(submitted.p_details.emergencySecondary.relationship,'other')
                assert.equal(submitted.p_details.emergencySecondary.relationshipDescription,'Family friend')
            }
            assert.equal(submitted.p_relationship,youth ? 'parent' : 'self')
            assert.equal(submitted.p_guardian,youth ? 'Synthetic Guardian' : 'Synthetic ' + journey)
            if (evidence) {
                await page.context().tracing.stop()
                const video = page.video()
                await page.context().close()
                await video?.delete()
            } else await page.close()
            activePage = undefined
        }
    } catch (error) {
        if (evidence && activePage && !activePage.isClosed()) {
            await Promise.allSettled([
                activePage.screenshot({path:resolve(evidence,'failed-step.png')}),
                writeFile(resolve(evidence,'browser-summary.json'),JSON.stringify({ ...signals, viewport:activePage.viewportSize() })),
            ])
            await activePage.screenshot({path:resolve(evidence,'full-page.png'),fullPage:true}).catch(()=>{})
            await activePage.context().tracing.stop({path:resolve(evidence,'trace.zip')}).catch(()=>{})
            await activePage.context().close()
        }
        throw error
    } finally {
        await browser?.close()
        await server.close()
    }
})
