import assert from 'node:assert/strict'
import { test } from 'node:test'
import { journey } from '../quality/club-browser.mjs'

test('THQ-76 records and withdraws adult WhatsApp consent on desktop and mobile', async () => {
    await journey({
        entry: `
            import React from 'react'
            import { createRoot } from 'react-dom/client'
            import { AdultOperationalContacts } from '/src/components/admin/Calendar/AdultOperationalContacts'
            import { AdminAppearance } from '/src/components/admin/AdminAppearance'
            import '/src/styles.css'
            import '/src/styles/adminAppearance.css'
            createRoot(document.getElementById('admin')).render(React.createElement(React.Fragment, null,
                React.createElement(AdminAppearance, {userId:'test-admin'}),
                React.createElement(AdultOperationalContacts, {
                organisationId:'club', teams:[{id:'team',name:'Test team'}], seasons:[{id:'season',name:'Test season'}]
            })))
        `,
        supabaseClient: `
            const contact = {kind:'official', person_id:'adult', label:'Test coach', phone:null, consent:null}
            export const supabase = {async rpc(action, args) {
                if (action === 'list_adult_operational_contacts') return {data:[{...contact}]}
                if (action !== 'save_adult_operational_contact') throw Error(action)
                window.saved ??= []
                window.saved.push(args)
                contact.phone = args.p_phone
                contact.consent = args.p_consent === 'grant'
                return {data:'saved'}
            }}
        `,
    }, async (page, base) => {
        await page.goto(base + '/recovery?adult-contact')
        await page.getByText('Link adult contact', { exact: true }).click()
        await page.getByLabel('Team', { exact: true }).selectOption('team')
        await page.getByLabel('Season', { exact: true }).selectOption('season')
        const person = page.getByLabel('Staff member or adult player')
        await person.selectOption('official:adult')
        const phone = page.getByRole('textbox', { name: 'WhatsApp number' })
        await phone.fill('+447700900001')
        await page.getByLabel('WhatsApp consent').selectOption('grant')
        await page.getByRole('button', { name: 'Save adult contact' }).click()
        assert.equal(await page.evaluate(() => window.saved?.length ?? 0), 0)
        await page.getByLabel('I confirm this staff member is an adult.').check()
        await page.getByRole('button', { name: 'Save adult contact' }).click()
        await page.getByRole('alert').filter({ hasText: 'Enter a valid international WhatsApp number.' }).waitFor()
        assert.equal(await page.evaluate(() => window.saved?.length ?? 0), 0)
        await phone.fill('+12025550137')
        await page.getByRole('button', { name: 'Save adult contact' }).click()
        await page.getByRole('status').filter({ hasText: 'Adult contact saved.' }).waitFor()
        await person.selectOption('official:adult')
        await page.getByText('Consent recorded.', { exact: false }).waitFor()
        await page.getByLabel('WhatsApp consent').selectOption('withdraw')
        await page.getByRole('button', { name: 'Save adult contact' }).click()
        await page.waitForFunction(() => window.saved?.length === 2)
        const [grant, withdraw] = await page.evaluate(() => window.saved)
        assert.equal(grant.p_staff_adult, true)
        assert.equal(grant.p_consent, 'grant')
        assert.equal(withdraw.p_person, grant.p_person)
        assert.equal(withdraw.p_consent, 'withdraw')
        for (const mode of ['Light mode', 'Dark mode', 'High contrast', 'System default', 'TournamentHQ Classic']) {
            await page.getByText('Appearance', { exact: true }).click()
            await page.getByRole('radio', { name: mode, exact: true }).focus()
            await page.keyboard.press('Enter')
            assert.equal(await person.isVisible(), true)
            assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
        }
    })
})
