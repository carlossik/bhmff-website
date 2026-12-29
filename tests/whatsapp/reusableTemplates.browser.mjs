import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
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
        const readiness = await makePage('second&readiness=1')
        await readiness.getByLabel('Approved template').selectOption('approved-fixture')
        const send = readiness.getByRole('button', { name: 'Send one controlled test' })
        assert.equal(await send.isDisabled(), true)
        await readiness.getByLabel('I authorise one WhatsApp service message to the synthetic recipient shown above.').check()
        await send.click()
        await readiness.getByText('Awaiting provider status').waitFor()
        assert.equal(await readiness.getByRole('button', {name:'Activate WhatsApp sending'}).count(), 0)
        await readiness.getByRole('button',{name:'Refresh test readiness'}).click()
        const activate = readiness.getByRole('button',{name:'Activate WhatsApp sending'})
        await activate.waitFor()
        assert.equal(await activate.isDisabled(), true)
        await readiness.getByLabel('I approve enabling service messages for this workspace.').check()
        await activate.click()
        await readiness.getByText('Customer WhatsApp sending is active.').waitFor()
    } finally {
        await browser?.close()
        await server.close()
    }
})

test('WA-03–05 catalogue compares independently verified account inventory at both widths', async () => {
    const server = await createServer({ configFile: false, logLevel: 'error', server: { host: '127.0.0.1', port: 0 },
        esbuild: { jsx: 'automatic' } })
    let browser
    try {
        await server.listen()
        browser = await chromium.launch()
        const screenshots = process.env.THQ_WA_REVIEW_SCREENSHOTS
        if (screenshots) await mkdir(screenshots,{recursive:true})
        for (const [host, width, status] of [['first',1440,'Approved'],['second',390,'Pending']]) {
            const page = await browser.newPage({ viewport: { width, height: 960 } })
            await page.goto('http://127.0.0.1:' + server.httpServer.address().port +
                '/tests/whatsapp/fixtures/template-host.html?catalogue=1&host=' + host)
            await page.getByLabel('Workflow', { exact: true }).selectOption('Registration')
            await page.getByText('Hi Jamie, Riverside Sports Club received your registration application.', { exact: false }).waitFor()
            assert.equal(await page.getByRole('heading', { name: 'Payment reminder', exact: true }).count(), 0)
            await page.getByLabel('Workflow', { exact: true }).selectOption('Tournament')
            await page.getByText('Hi Jamie, the schedule for Riverside Open has changed.', { exact: false }).waitFor()
            await page.getByLabel('Workflow', { exact: true }).selectOption('Finance')
            await page.getByRole('button',{name:'Check existing Meta templates'}).click()
            const row = page.getByRole('article').filter({ has: page.getByRole('heading',{name:'Payment reminder',exact:true}) })
            await row.getByText('Exact match in this account').waitFor()
            assert.match(await row.innerText(), new RegExp(status,'i'))
            await page.getByLabel('Workflow', { exact: true }).selectOption('Club activity')
            const fixture = page.getByRole('article').filter({has:page.getByRole('heading',{name:'Fixture time changed',exact:true})})
            await fixture.getByText('No matching copy in this account.').waitFor()
            assert.ok(await page.locator('body').evaluate(el=>el.scrollWidth<=window.innerWidth))
            if (screenshots) await page.screenshot({path:join(screenshots,'catalogue-'+width+'.png')})
            await page.close()
        }
    } finally {
        await browser?.close()
        await server.close()
    }
})
