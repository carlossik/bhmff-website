import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chromium } from 'playwright'
import { createServer } from 'vite'

test('THQ-14 verifies before displaying or submitting selected fields', async () => {
    const calls = []
    const server = await createServer({ configFile: false, server: { host: '127.0.0.1', port: 0 }, plugins: [{
        name: 'accountless-correction-fixture', enforce: 'pre',
        resolveId(id) {
            if (id === '/correction-fixture.tsx') return '\0correction-fixture'
            if (/\/lib\/supabaseClient(?:\.ts)?$/.test(id)) return '\0correction-supabase'
        },
        load(id) {
            if (id === '\0correction-supabase') return `
                export const supabase = {
                    functions: { invoke: async () => ({ error: null }) },
                    rpc: async (name,args) => {
                        if (name === 'accountless_correction_contact') return { data: 'm•••@example.invalid' }
                        if (name === 'confirm_accountless_correction_code') return { data: args.p_code === '123456' ? 'synthetic-session' : null }
                        if (name === 'read_accountless_registration_correction' && args.p_session === 'synthetic-session') return {
                            data: { reference:'original-application', reason:'Update the surname and emergency telephone.',
                                fields:['surname','emergencyPhone'], values:{firstName:'Locked Player',surname:'Example',dateOfBirth:'1991-12-27',emergencyPhone:'+447400123456'},
                                guardian:'Synthetic Guardian',relationship:'parent',email:'masked@example.invalid',
                                declaration:'Synthetic declaration',declarationVersion:'v1' }
                        }
                        if (name === 'submit_accountless_registration_correction') {
                            window.correctionPayload=args
                            return { data:'original-application' }
                        }
                        throw new Error('Unexpected correction operation')
                    },
                }
            `
            if (id === '\0correction-fixture') return `
                import '/src/styles.css'
                import '/src/pages/public/registrationWizard.css'
                import React from 'react'
                import {createRoot} from 'react-dom/client'
                import {AccountlessRegistrationCorrection} from '/src/pages/public/AccountlessRegistrationCorrection'
                createRoot(document.getElementById('root')).render(React.createElement(AccountlessRegistrationCorrection,{
                    secret:'a'.repeat(64),context:{club:'Synthetic Academy',team:'Veterans',season:'2026/27'}
                }))
            `
        },
        configureServer(vite) {
            vite.middlewares.use(async (request,response,next) => {
                if (request.url !== '/correction-test') return next()
                response.setHeader('Content-Type','text/html')
                response.end(await vite.transformIndexHtml(request.url,
                    '<meta name="viewport" content="width=device-width, initial-scale=1"><div id="root"></div><script type="module" src="/correction-fixture.tsx"></script>'))
            })
        },
    }] })
    let browser
    try {
        await server.listen()
        browser = await chromium.launch(process.env.PLAYWRIGHT_CHROME ? { executablePath: process.env.PLAYWRIGHT_CHROME } : {})
        const page = await browser.newPage({ viewport: { width: 390, height: 880 } })
        page.on('pageerror', error => calls.push(error.message))
        await page.goto('http://127.0.0.1:'+server.httpServer.address().port+'/correction-test')
        await page.getByText('m•••@example.invalid').waitFor()
        assert.equal(await page.getByLabel(/First name/).count(),0)
        await page.getByRole('button',{name:'Send verification code'}).click()
        const code=page.getByLabel('Verification code')
        await code.fill('654321')
        await page.getByRole('button',{name:'Verify and continue'}).click()
        await page.getByText(/Could not verify the code/).waitFor()
        assert.equal(await page.getByLabel(/First name/).count(),0)
        await code.fill('123456')
        await page.getByRole('button',{name:'Verify and continue'}).click()
        await page.getByText('Update the surname and emergency telephone.').waitFor()
        assert.equal(await page.getByLabel(/First name/).evaluate(el=>el.readOnly),true)
        assert.equal(await page.getByLabel(/Date of birth/).evaluate(el=>el.readOnly),true)
        await page.getByLabel(/Surname/).fill('Corrected')
        await page.getByLabel(/Primary emergency contact telephone/).fill('+447400123457')
        await page.setViewportSize({width:1280,height:850})
        await page.getByLabel('Signatory full name').fill('Synthetic Guardian')
        const confirm=page.getByRole('button',{name:'Submit corrected application'})
        assert.equal(await confirm.isDisabled(),true)
        await page.getByRole('checkbox',{name:'I confirm the corrected information is accurate.'}).check()
        await confirm.click()
        await page.getByText(/Application reference original-application/).waitFor()
        assert.deepEqual((await page.evaluate(()=>window.correctionPayload)).p_changes,
            {surname:'Corrected',emergencyPhone:'+447400123457'})
        assert.deepEqual(calls,[])
    } finally {
        await browser?.close()
        await server.close()
    }
})
