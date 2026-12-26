import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chromium } from 'playwright'
import { createServer } from 'vite'

test('public address headings and contact email appear without mailbox verification on desktop and mobile', async () => {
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
                const verificationRequests = []
                const email = 'guardian@example.invalid'
                await page.route('http://127.0.0.1:54321/**', route => {
                    if (/mailbox|verification/.test(route.request().url())) verificationRequests.push(route.request().url())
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
                    assert.equal(await contact.inputValue(),email)
                    assert.equal(await page.getByRole('button', {name:'Verify Email address'}).count(),0)
                    assert.equal(await page.getByLabel('Verification code').count(),0)
                    assert.equal(verificationRequests.length,0)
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
