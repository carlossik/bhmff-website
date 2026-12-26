import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chromium } from 'playwright'
import { createServer } from 'vite'

const backend = `
    const payload = []
    export const supabase = {
        auth: { getSession: async () => ({ data: { session: {user:{email:'guardian@example.invalid'}} } }) },
        rpc: async (name, args) => {
            if (name === 'registration_player_identifier_scheme') return {data:null}
            if (name === 'get_registration_context_with_category' || name === 'get_club_registration_context') return { data: {
                individual:true, registrationMode:'youth', country:'GB', ageCutoff:'2026-09-01',
                club: 'Synthetic Academy', team: 'Test Team A', season: '2026/27', declarationId: 'draft',
                declarationVersion: 'Draft 1', declarationText: 'Synthetic test declaration.',
            } }
            if (name === 'submit_individual_registration_with_participant_sex') {
                payload.push(args)
                window.registrationFixtureCalls = payload
                return { data: 'test-receipt' }
            }
            if (name === 'get_club_registration_receipt') return { data: location.search.includes('registered') ? 'registered' : 'submitted' }
            throw new Error('Unexpected fixture RPC: ' + name)
        },
        functions: {
            invoke: async (name, args) => {
                window.registrationFixtureUpload = { name, size: args.body.size, headers: args.headers };
                return { data: { uploaded: true } };
            },
        },
    }
`

test('individual invitation preserves drafts and distinguishes submitted from registered', async () => {
    const server = await createServer({
        configFile: false, logLevel: 'error', esbuild: { jsx: 'automatic' }, server: { host: '127.0.0.1', port: 0 },
        plugins: [{
            name: 'parent-registration-fixture',
            enforce: 'pre',
            resolveId(source) {
                if (source === '/registration-fixture.tsx') return '\0registration-fixture.tsx'
                if (source.endsWith('/lib/supabaseClient')) return '\0parent-registration-supabase'
            },
            load(id) {
                if (id === '\0parent-registration-supabase') return backend
                if (id === '\0registration-fixture.tsx') return `
                    import { createRoot } from 'react-dom/client'
                    import { createElement } from 'react'
                    import { ParentRegistrationPage } from '/src/pages/public/ParentRegistrationPage'
                    createRoot(document.getElementById('root')).render(createElement(ParentRegistrationPage))
                `
            },
            configureServer(vite) {
                vite.middlewares.use((request, response, next) => {
                    if (!request.url?.startsWith('/registration-fixture?')) return next()
                    response.setHeader('Content-Type', 'text/html')
                    response.end('<div id="root"></div><script type="module" src="/registration-fixture.tsx"></script>')
                })
            },
        }],
    })
    let browser
    try {
        await server.listen()
        browser = await chromium.launch(process.env.PLAYWRIGHT_CHROME ? { executablePath: process.env.PLAYWRIGHT_CHROME } : {})
        for (const registered of [false, true]) {
            const page = await browser.newPage({ viewport: { width: registered ? 1440 : 390, height: 844 } })
            page.setDefaultTimeout(8000)
            const base = `http://127.0.0.1:${server.httpServer.address().port}/registration-fixture`
            page.on('response', response => { if (response.status() >= 400) console.error(response.status(), response.url()) })
            page.on('pageerror', error => console.error(error.stack ?? error.message))
            await page.route('**/*', route => new URL(route.request().url()).origin === new URL(base).origin ? route.continue() : route.abort())
            await page.goto(base + (registered ? '?receipt=registered' : '?receipt=submitted') + '#token=' + 'a'.repeat(64))
            await page.getByRole('button', {name:'Continue with this account'}).click()
            await page.getByRole('heading', { name: /Step 1 of 4/ }).waitFor().catch(async error => { console.error(await page.locator('body').innerText()); throw error })
            await page.getByRole('heading', {name:'Synthetic Academy'}).waitFor()
            await page.getByText(/Test Team A.*2026\/27/).waitFor()
            await page.getByLabel('First name').fill('Synthetic')
            await page.getByLabel('Last name').fill('Player')
            await page.getByLabel('Date of birth').fill('2013-02-03')
            await page.getByLabel('Prefer not to say').check()
            if (registered) {
                const buffer = await page.screenshot({type:'jpeg'})
                await page.getByLabel('Choose a photo file').setInputFiles({name:'synthetic.jpg',mimeType:'image/jpeg',buffer})
                await page.getByRole('button',{name:'Use cropped photograph'}).click()
                await page.getByRole('img',{name:'Selected player photograph'}).waitFor()
            }
            await page.getByRole('button', { name: 'Continue' }).click()
            await page.getByLabel('Parent or guardian email address').fill('guardian@example.invalid')
            await page.getByLabel('Guardian full name').fill('Synthetic Guardian')
            await page.getByLabel('Mobile number', { exact: true }).fill('+447400123456')
            await page.getByLabel('Relationship to player').selectOption('parent')
            await page.getByRole('button', { name: 'Back' }).click()
            assert.equal(await page.getByLabel('First name').inputValue(), 'Synthetic')
            await page.getByRole('button', { name: 'Continue' }).click()
            assert.equal((await page.getByLabel('Mobile number', { exact: true }).inputValue()).replace(/\s/g,''), '+447400123456')
            await page.getByRole('button', { name: 'Continue' }).click()
            assert.equal(await page.getByLabel('I give permission for club publicity use').isChecked(), false)
            await page.getByRole('button', { name: 'Continue' }).click()
            await page.getByText('Club declaration · Draft 1').waitFor()
            await page.getByLabel('I am authorised to register this child and confirm the details are accurate.').check()
            await page.getByLabel('Type your full name to sign').fill('Synthetic Guardian')
            await page.getByRole('button', { name: 'Submit application' }).click()
            await page.getByRole('heading', { name: registered ? 'Registration complete' : 'Application submitted' }).waitFor()
            const payload = await page.evaluate(() => window.registrationFixtureCalls)
            assert.equal(payload.length, 1)
            assert.equal(payload[0].p_signature, 'Synthetic Guardian')
            assert.equal(payload[0].p_publicity, false)
            if (registered) {
                const upload = await page.evaluate(() => window.registrationFixtureUpload)
                assert.equal(upload.name, 'club-registration-photo')
                assert.equal(upload.headers['x-registration-request'], payload[0].p_request)
            }
            await page.close()
        }
    } finally {
        await browser?.close()
        await server.close()
    }
})
