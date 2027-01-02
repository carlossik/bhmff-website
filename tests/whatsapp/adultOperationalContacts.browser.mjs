import assert from 'node:assert/strict'
import { test } from 'node:test'
import { journey } from '../quality/club-browser.mjs'

test('THQ-76/82 verifies shared phone arrangements and manages separate consent on desktop and mobile', async () => {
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
                if (action === 'review_adult_contact_phone') return {data:{token:'reviewed-scope',
                    associations:args.p_phone==='+447400123456'?[{id:'guardian',label:'Test guardian',
                        role:'guardian',guardianLinks:2,whatsappEnabled:false}]:[]}}
                if (!['save_adult_operational_contact','save_reviewed_adult_operational_contact'].includes(action)) throw Error(action)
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
        assert.equal(await phone.evaluate(input=>input.validity.valid),false)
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
        await person.selectOption('official:adult')
        await page.getByText(/Change country/).click()
        await page.getByLabel('Search countries').fill('United Kingdom')
        await page.getByLabel('Telephone country',{exact:true}).selectOption('GB')
        await page.getByText(/🇬🇧 United Kingdom \+44/).first().waitFor()
        await phone.fill('07400 123456')
        await page.getByLabel('I confirm this staff member is an adult.').check()
        await page.getByRole('button',{name:'Save adult contact'}).click()
        await page.getByText(/Test guardian.*2 guardian links.*WhatsApp disabled/).waitFor()
        await phone.fill('7400 123456')
        await page.getByText(/Test guardian.*2 guardian links.*WhatsApp disabled/).waitFor()
        await phone.fill('+44 7400 123456')
        await page.getByText(/Test guardian.*2 guardian links.*WhatsApp disabled/).waitFor()
        const verify = page.getByRole('button',{name:'Save verified arrangement'})
        assert.equal(await verify.isDisabled(),true)
        assert.equal(await page.evaluate(()=>window.saved.length),2)
        await page.getByLabel('Verified arrangement',{exact:true}).selectOption('shared_number')
        assert.equal(await page.getByLabel('Verification reference',{exact:true}).count(),0)
        await page.getByLabel(/I verified the adult identities/).check()
        await verify.click()
        await page.waitForFunction(()=>window.saved?.length===3)
        const reviewed=await page.evaluate(()=>window.saved[2])
        assert.equal(reviewed.p_review_token,'reviewed-scope')
        assert.match(reviewed.p_evidence,/^contact-review:[0-9a-f-]{36}$/)
        assert.equal(reviewed.p_arrangement,'shared_number')
        assert.equal(reviewed.p_consent,'unchanged')
        assert.equal(reviewed.p_person,grant.p_person)
        assert.equal(reviewed.p_phone,'+447400123456')
        for (const mode of ['Light mode', 'Dark mode', 'High contrast', 'System default', 'TournamentHQ Classic']) {
            await page.getByText('Appearance', { exact: true }).click()
            await page.getByRole('radio', { name: mode, exact: true }).focus()
            await page.keyboard.press('Enter')
            assert.equal(await person.isVisible(), true)
            assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
        }
    })
})
