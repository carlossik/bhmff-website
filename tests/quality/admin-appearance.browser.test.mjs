import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chromium } from 'playwright'
import { createServer } from 'vite'

test('appearance is scoped to admin and persists per user with system resolution', async () => {
    const server = await createServer({
        configFile: false, logLevel: 'error', esbuild: { jsx: 'automatic' }, server: { host: '127.0.0.1', port: 0 },
        plugins: [{
            name: 'appearance-fixture',
            resolveId(source) { if (source === '/appearance-fixture.tsx') return '\0appearance-fixture.tsx' },
            load(id) {
                if (id === '\0appearance-fixture.tsx') return `
                    import { createRoot } from 'react-dom/client'
                    import { createElement } from 'react'
                    import { AdminAppearance } from '/src/components/admin/AdminAppearance'
                    import '/src/styles/adminTournamentHQTheme.css'
                    import '/src/styles/adminAppearance.css'
                    const user = new URLSearchParams(location.search).get('user')
                    createRoot(document.getElementById('root')).render(createElement(AdminAppearance,{ userId:user }))
                `
            },
            configureServer(vite) {
                vite.middlewares.use((request, response, next) => {
                    if (!request.url?.startsWith('/appearance-fixture?')) return next()
                    response.setHeader('Content-Type', 'text/html')
                    response.end('<div id="admin"><div id="root"></div></div><div id="public">Public site</div><script type="module" src="/appearance-fixture.tsx"></script>')
                })
            },
        }],
    })
    let browser
    try {
        await server.listen()
        browser = await chromium.launch(process.env.PLAYWRIGHT_CHROME ? { executablePath: process.env.PLAYWRIGHT_CHROME } : {})
        const page = await browser.newPage()
        page.setDefaultTimeout(8000)
        const base = `http://127.0.0.1:${server.httpServer.address().port}/appearance-fixture`
        await page.goto(base + '?user=one')
        await page.getByText('Appearance', { exact: true }).click()
        assert.equal(await page.getByRole('radio', { name: 'TournamentHQ Classic' }).isChecked(), true)
        await page.getByRole('radio', { name: 'Light mode' }).check()
        await page.locator('#admin[data-thq-appearance="light"]').waitFor()
        assert.equal(await page.locator('#public').getAttribute('data-thq-appearance'), null)
        await page.reload()
        await page.locator('#admin[data-thq-appearance="light"]').waitFor()
        await page.goto(base + '?user=two')
        await page.locator('#admin[data-thq-appearance="classic"]').waitFor()
        await page.getByText('Appearance', { exact: true }).click()
        await page.getByRole('radio', { name: 'Dark mode' }).check()
        await page.locator('#admin[data-thq-appearance="dark"]').waitFor()
        await page.locator('summary').click()
        await page.getByRole('radio', { name: 'High contrast' }).check()
        await page.locator('#admin[data-thq-appearance="contrast"]').waitFor()
        await page.emulateMedia({ colorScheme: 'light' })
        await page.locator('summary').click()
        await page.getByRole('radio', { name: 'System default' }).check()
        await page.locator('#admin[data-thq-appearance="light"]').waitFor()
        await page.emulateMedia({ colorScheme: 'dark' })
        await page.locator('#admin[data-thq-appearance="dark"]').waitFor()
        await page.emulateMedia({ forcedColors: 'active' })
        await page.locator('#admin[data-thq-appearance="contrast"]').waitFor()
        await page.locator('summary').click()
        await page.keyboard.press('Escape')
        assert.equal(await page.locator('details').getAttribute('open'), null)
    } finally { await browser?.close(); await server.close() }
})
