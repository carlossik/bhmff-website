import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chromium } from 'playwright'
import { createServer } from 'vite'

test('public address headings and mailbox verification work on desktop and mobile', async () => {
    process.env.VITE_SUPABASE_URL = 'http://127.0.0.1:54321'
    process.env.VITE_SUPABASE_ANON_KEY = 'synthetic-visual-fixture'
    const server = await createServer({ server: { host: '127.0.0.1', port: 0 }, logLevel: 'error', plugins: [{
        name: 'registration-style-fixture',
        resolveId: id => id === '/__registration-style-entry.tsx' ? '\0registration-style' : undefined,
        load: id => id === '\0registration-style' ? `
            import {createElement as h} from 'react'
            import {createRoot} from 'react-dom/client'
            import {PublicRegistrationWizard} from '/src/pages/public/PublicRegistrationWizard'
            import '/src/styles.css'
            const mode = new URLSearchParams(location.search).get('mode')
            createRoot(document.getElementById('root')).render(
                h(PublicRegistrationWizard, {secret:'', context:{
                    club:'Synthetic Academy FC', team:mode, season:'2026/27', country:'GB', individual:false,
                    registrationMode:mode==='youth'?'youth':'adult', primaryColour:'#a3e635',
                    declarationId:'synthetic', declarationVersion:'1', declarationText:'Synthetic fixture',
                }}))
        ` : undefined,
        configureServer(vite) {
            vite.middlewares.use('/__registration-style', async (_request, response) => {
                response.setHeader('Content-Type', 'text/html')
                response.end(await vite.transformIndexHtml('/__registration-style',
                    '<meta name="viewport" content="width=device-width"><div id="root"></div><script type="module" src="/__registration-style-entry.tsx"></script>'))
            })
        },
    }] })
    let browser
    try {
        await server.listen()
        const address = server.httpServer.address()
        browser = await chromium.launch()
        for (const width of [390, 1280]) {
            for (const mode of ['youth', 'adult', 'veterans']) {
                const page = await browser.newPage({ viewport: { width, height: 844 }, colorScheme: 'dark' })
                page.setDefaultTimeout(8000)
                page.on('pageerror', error => console.error(error.message))
                const invocations = []
                const reference = '7744753d-c152-4fc5-ac5b-2930ad9a3848'
                const email = 'guardian@example.invalid'
                const code = 'a'.repeat(48)
                await page.route('http://127.0.0.1:54321/**', route => {
                    const request = route.request()
                    const path = new URL(request.url()).pathname
                    const headers = {
                        'access-control-allow-origin': '*',
                        'access-control-allow-headers': 'apikey, authorization, x-client-info, content-type',
                        'access-control-allow-methods': 'POST, OPTIONS',
                    }
                    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers })
                    if (path.endsWith('/public-registration-verification')) {
                        invocations.push(request.postDataJSON())
                        return route.fulfill({ status: 202, headers, json: { sent: true } })
                    }
                    if (path.endsWith('/confirm_registration_mailbox_code')) {
                        const requestBody = request.postDataJSON()
                        invocations.push(requestBody)
                        return route.fulfill({ headers, json: requestBody.p_code === code && requestBody.p_email === email })
                    }
                    return route.abort()
                })
                await page.goto('http://127.0.0.1:' + address.port + '/__registration-style?mode=' + mode)
                await page.getByRole('button', { name: 'Start registration' }).click()
                const heading = page.getByText(mode === 'youth' ? 'Player residential address' : 'Your residential address', { exact: true })
                const country = page.getByLabel('Country', { exact: true })
                assert.equal(await country.inputValue(), 'GB')
                assert.equal(await country.locator('option:checked').textContent(), 'United Kingdom')
                await assertInset(heading)
                const action = page.getByRole('button', { name: 'Continue', exact: true })
                assert.equal(await action.evaluate(button => getComputedStyle(button).backgroundColor), 'rgb(163, 230, 53)')
                if (mode === 'youth') {
                    await page.getByLabel('First name').fill('Synthetic')
                    await page.getByLabel('Last name').fill('Player')
                    await page.getByLabel('Date of birth').fill('2014-08-03')
                    await page.getByRole('radio', { name: 'Female', exact: true }).check()
                    await page.getByLabel('Postcode', { exact: true }).fill('SW1A 1AA')
                    await page.getByLabel('Address line 1', { exact: true }).fill('1 Example Lane')
                    await page.getByLabel('Town or city', { exact: true }).fill('Example Town')
                    await action.click()
                    await assertInset(page.getByText('Parent or guardian address', { exact: true }))
                    const contact = page.getByLabel('Email address', { exact: true })
                    await contact.fill(email)
                    await page.getByRole('button', { name: 'Verify Email address' }).click()
                    await page.getByLabel('Verification code').fill('b'.repeat(48))
                    await page.getByRole('button', { name: 'Confirm code' }).click()
                    await page.getByText(/incorrect or has expired/).waitFor()
                    await page.getByLabel('Verification code').fill(code)
                    await page.getByRole('button', { name: 'Confirm code' }).click()
                    await page.getByText('Your email address is verified.').waitFor()
                    assert.equal(invocations[0].requestId, invocations[2].p_request)
                    assert.equal(invocations[0].submissionId, null)
                    await contact.fill('changed@example.invalid')
                    await page.getByText(/Email is unverified/).waitFor()
                    await page.reload()
                    await page.getByRole('button', { name: 'Verify a submitted application' }).click()
                    await page.getByLabel('Application reference').fill(reference)
                    await page.getByLabel('Email used for the application').fill(email)
                    await page.getByRole('button', { name: 'Verify Email address' }).click()
                    await page.getByLabel('Verification code').fill(code)
                    await page.getByRole('button', { name: 'Confirm code' }).click()
                    await page.getByText('Your email address is verified.').waitFor()
                    assert.equal(invocations[3].requestId, null)
                    assert.equal(invocations[3].submissionId, reference)
                    assert.equal(invocations[4].p_submission, reference)
                }
                assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
                if (process.env.THQ_STYLE_EVIDENCE) {
                    await page.screenshot({ path: process.env.THQ_STYLE_EVIDENCE + '/registration-' + mode + '-' + width + '.png', fullPage: true })
                }
                await page.close()
            }
        }
    } finally {
        await browser?.close()
        await server.close()
    }
})

async function assertInset(heading) {
    await heading.waitFor()
    const geometry = await heading.evaluate(element => {
        const panel = element.closest('fieldset')?.parentElement
        const position = element.getBoundingClientRect()
        const bounds = panel?.getBoundingClientRect()
        return bounds && { top: position.top - bounds.top, left: position.left - bounds.left }
    })
    assert.ok(geometry?.top >= 12 && geometry.left >= 12, JSON.stringify(geometry))
}
