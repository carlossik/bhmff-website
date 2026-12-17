import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { createServer } from 'vite'

test('a separate host exercises keyboard navigation, preview, confirmed submission, status and revision', async () => {
    const server = await createServer({ configFile: false, logLevel: 'error', server: { host: '127.0.0.1', port: 0 },
        esbuild: { jsx: 'automatic' } })
    let browser
    try {
        await server.listen()
        const address = server.httpServer.address()
        assert.ok(address && typeof address !== 'string')
        browser = await chromium.launch()
        const makePage = async host => {
            const page = await browser.newPage({ viewport: { width: 390, height: 840 } })
            await page.goto('http://127.0.0.1:' + address.port + '/tests/whatsapp/fixtures/template-host.html?host=' + host)
            return page
        }
        const page = await makePage('first')
        const use = page.getByRole('button', { name: 'Use Booking confirmation' })
        await use.focus()
        await use.press('Enter')
        const editor = page.getByRole('heading', { name: 'Template builder' })
        await editor.waitFor()
        assert.equal(await editor.evaluate(element => element === document.activeElement), true)
        await page.getByLabel('Variable 1 sample').fill('')
        await page.getByRole('button', { name: 'Review submission' }).click()
        await page.getByRole('alert').getByText('Enter a label and fictional sample for each variable.').waitFor()
        await page.getByLabel('Variable 1 sample').fill('Morgan')
        await page.getByRole('complementary', { name: 'Live message preview' }).getByText(/Hello Morgan/).waitFor()
        await page.getByRole('button', { name: 'Review submission' }).click()
        const confirmation = page.getByRole('heading', { name: 'Confirm submission for First host' })
        await confirmation.waitFor()
        assert.equal(await confirmation.evaluate(element => element === document.activeElement), true)
        await page.getByRole('button', { name: 'Back to editing' }).click()
        await page.getByRole('button', { name: 'Approval dashboard' }).click()
        await page.getByRole('cell', { name: 'draft', exact: true }).waitFor()
        await page.getByRole('button', { name: 'Edit draft' }).click()
        await page.getByRole('button', { name: 'Review submission' }).click()
        await page.getByRole('button', { name: 'Submit to Meta' }).click()
        await page.getByRole('cell', { name: 'pending', exact: true }).waitFor()
        await page.getByRole('button', { name: 'Synchronise with Meta' }).click()
        await page.getByRole('cell', { name: 'rejected', exact: true }).waitFor()
        await page.getByRole('button', { name: 'Review history for booking_confirmation' }).click()
        await page.getByRole('region', { name: 'Template review history' }).getByText(/Meta rejected this template/).waitFor()
        await page.getByRole('button', { name: 'Revise rejected template' }).click()
        assert.equal(await page.getByLabel('Template name').isDisabled(), true)
        assert.ok(await page.locator('body').evaluate(el => el.scrollWidth <= window.innerWidth))
        const second = await makePage('second')
        await second.getByRole('button', { name: 'Approval dashboard' }).click()
        await second.getByText('No matching templates.').waitFor()
    } finally {
        await browser?.close()
        await server.close()
    }
})
