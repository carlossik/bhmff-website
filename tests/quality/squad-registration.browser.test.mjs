import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chromium } from 'playwright'
import { createServer } from 'vite'
import { readFile } from 'node:fs/promises'
import ExcelJS from 'exceljs'

const fixtures = {
    OrganisationContext: `export const useOrganisation = () => {
        if (location.search.includes('break-squad')) throw new Error('Synthetic render failure')
        return { currentOrganisation: { id: 'club', name: 'Synthetic club', organisation_type: 'club' } }
    }`,
    clubFixtureService: `export const clubFixtureService = { getSeasons: async () => [{ id: 'season', name: 'Test season', season_label: 'Test season', status: 'active' }] }`,
    clubTeamSeasonService: `export const clubTeamSeasonService = { getTeamSeasons: async () => {
        const adult = location.search.includes('adult')
        return [{ id: 'team-season', team_id: 'team', team: { id: 'team', name: adult ? 'Adults' : 'U15', age_group: adult ? 'Adults' : 'U15' } }]
    } }`,
    clubSquadService: `export const clubSquadService = {
        guardianStatuses: async () => [{ player_id: 'player', guardian_status: location.search.includes('adult') ? 'direct' : 'linked', guardian_name: 'Synthetic guardian' }],
        listGuardianMatches: async (_org, _team, playerId) => {
            if (location.search.includes('failure')) throw new Error('Synthetic lookup failure')
            return [{ contact_id: 'guardian', display_name: 'Synthetic guardian', destination_hint: 'Mobile ending 0123', linked: Boolean(playerId) }]
        },
            getSquad: async () => [{
        id: 'member', squad_number: 7, active: true, registration_status: 'registered',
        sign_on_fee_amount: 0, sign_on_fee_status: 'not_due', subs_status: 'not_due',
        player: { id: 'player', first_name: 'Synthetic', last_name: 'Player',
          squad_age_classification: location.search.includes('adult') ? 'adult' : 'minor', active: true }
    }] }`,
    supabaseClient: `const contact = { display_name: 'Synthetic guardian', email: 'guardian@example.invalid',
        phone_e164: '+447400123456', whatsapp_e164: null, squad_contact_preference: 'none', operational_email_enabled: true, operational_whatsapp_enabled: false };
    export const supabase = {
        rpc: async (name, args) => {
            if (name === 'preview_smart_squad_import') {
                window.importPreview = args
                return { data: args.p_rows.map((row,index) => ({ number:index+2, issues:row.first_name==='Synthetic'?['Possible existing player in this squad.']:[] })) }
            }
            if (name === 'commit_smart_squad_import') {
                window.reviewedImport = args
                return { data: args.p_rows.length }
            }
            if (name === 'team_player_identifier_scheme') return {data:{code:'fa-fan',label:'FA Number (FAN)'}}
            if (name === 'save_squad_guardian_relationship') {
                window.additionalGuardian = args.p_relationship;
                return { data: 'second', error: null };
            }
            if (name === 'set_squad_primary_guardian') {
                window.primaryGuardian = args.p_contact;
                return { error: null };
            }
            if (name === 'save_squad_guardian_details') {
                window.guardianUpdate = args;
                await new Promise(resolve => setTimeout(resolve, 350));
                if (window.rejectGuardianSave) {
                    window.rejectGuardianSave = false;
                    return { error: { code: '22023', message: 'Check the supplied mobile number.' } };
                }
                contact.email = args.p_email;
                contact.phone_e164 = args.p_phone;
                contact.operational_email_enabled = args.p_email_consent;
                return { data: { ...contact, squad_contact_preference: args.p_preference }, error: null };
            }
            return { data: [
                { contact_id: 'guardian', display_name: 'Synthetic guardian', destination_hint: 'Gu�', linked: true, has_relationship: true, relationship_label: 'Parent', is_primary: Boolean(window.primaryGuardian) },
                ...(window.additionalGuardian ? [{ contact_id: 'second', display_name: 'Second synthetic guardian', linked: true, has_relationship: true, relationship_label: window.additionalGuardian }] : []),
            ], error: null };
        },
        from: () => {
            const query = { select: () => query, eq: () => query, single: async () => ({ data: { ...contact }, error: null }) };
            return query;
        }
    }`,    TeamPaymentSettings: `export const TeamPaymentSettings = () => null`,
}

async function exerciseSquadRegistration(identifierOnly = false, guardianSaveOnly = false, importOnly = false) {
    const server = await createServer({
        configFile: false, logLevel: 'error', esbuild: { jsx: 'automatic' },
        server: { host: '127.0.0.1', port: 0 },
        plugins: [{
            name: 'squad-registration-fixtures',
            enforce: 'pre',
            resolveId(source) {
                if (source === '/squad-registration-fixture.tsx') return '\0squad-registration-fixture.tsx'
                const name = source.split('/').at(-1)
                if (Object.hasOwn(fixtures, name)) return '\0squad-registration:' + name
            },
            load(id) {
                if (id === '\0squad-registration-fixture.tsx') return `
                    import { createRoot } from 'react-dom/client';
                    import { createElement as h, Fragment } from 'react';
                    import { SquadManager } from '/src/components/admin/Squad/SquadManager';
                    createRoot(document.getElementById('root')).render(h(Fragment, null, h('header', null, 'Fixture shell'), h('main', { id: 'admin' }, h(SquadManager))));
                `
                if (id.startsWith('\0squad-registration:')) return fixtures[id.split(':')[1]]
            },
            configureServer(vite) {
                vite.middlewares.use((request, response, next) => {
                    if (!request.url?.startsWith('/squad-registration-fixture?')) return next()
                    response.setHeader('Content-Type', 'text/html')
                    response.end('<div id="root"></div><script type="module" src="/squad-registration-fixture.tsx"></script>')
                })
            },
        }],
    })
    let browser
    try {
        await server.listen()
        const { port } = server.httpServer.address()
        browser = await chromium.launch(process.env.PLAYWRIGHT_CHROME ? { executablePath: process.env.PLAYWRIGHT_CHROME } : {})
        if (importOnly) {
            const page = await browser.newPage({viewport:{width:390,height:844}})
            await page.goto('http://127.0.0.1:' + port + '/squad-registration-fixture?team=adult')
            await page.getByRole('button',{name:'Smart Squad Import',exact:true}).click()
            const dialog = page.getByRole('dialog',{name:'Smart Squad Import'})
            const workbook = page.waitForEvent('download')
            await dialog.getByRole('button',{name:'Download TournamentHQ Excel template'}).click()
            if (process.env.THQ_BROWSER_EVIDENCE) await dialog.screenshot({path:process.env.THQ_BROWSER_EVIDENCE+'/smart-import-mobile.png'})
            const template=await workbook
            assert.equal(template.suggestedFilename(),'tournamenthq-squad-template.xlsx')
            const excel=new ExcelJS.Workbook()
            await excel.xlsx.load(await readFile(await template.path()))
            assert.equal(excel.getWorksheet('Club Settings').getCell('A2').text,'Adults')
            assert.equal(excel.getWorksheet('Players').getCell('D2').dataValidation.type,'list')
            assert.notEqual(excel.getWorksheet('Players').getCell('D2').dataValidation.allowBlank,true)
            assert.equal(excel.getWorksheet('Players').getCell('G2').numFmt,'@')
            assert.ok(excel.getWorksheet('Guardians'))
            assert.ok(excel.getWorksheet('Relationships'))
            const upload = dialog.getByLabel('Upload an existing Excel or CSV file')
            excel.getWorksheet('Start Here').getCell('A1').value='THQ Squad Import 0'
            await upload.setInputFiles({name:'outdated.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
                buffer:Buffer.from(await excel.xlsx.writeBuffer())})
            await dialog.getByRole('alert').getByText(/template version is outdated/).waitFor()
            await upload.setInputFiles({name:'synthetic.csv',mimeType:'text/csv',buffer:Buffer.from('first_name,last_name,age,FAN\nSynthetic,Player,adult,00123456')})
            await dialog.getByRole('button',{name:'Continue to field mapping'}).click()
            await dialog.getByRole('button',{name:'Validate records'}).click()
            await dialog.getByText('Possible existing player in this squad.').waitFor()
            assert.equal(await dialog.getByRole('button',{name:'Review validated records'}).isDisabled(),true)
            assert.equal(await page.evaluate(()=>window.reviewedImport),undefined)
            await dialog.getByRole('button',{name:'Cancel',exact:true}).click()
            await page.getByRole('button',{name:'Smart Squad Import',exact:true}).click()
            await dialog.getByRole('button',{name:'Create CSV using Smart Import Assistant'}).click()
            await dialog.getByLabel('Player first name · record 1').fill('New')
            await dialog.getByLabel('Registration category · record 1').selectOption('adult')
            await dialog.getByLabel('External player identifier (such as FA FAN) · record 1').fill('00123456')
            const csvDownload=page.waitForEvent('download')
            await dialog.getByRole('button',{name:'Save CSV draft'}).click()
            const csv=await csvDownload
            assert.match(await readFile(await csv.path(),'utf8'),/00123456/)
            const draftDownload=page.waitForEvent('download')
            await dialog.getByRole('button',{name:'Save Excel draft'}).click()
            const draft=await draftDownload
            await dialog.getByRole('button',{name:'Back to upload'}).click()
            await upload.setInputFiles({name:'draft.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:await readFile(await draft.path())})
            await dialog.getByRole('button',{name:'Continue to field mapping'}).click()
            await dialog.getByRole('button',{name:'Validate records'}).click()
            await dialog.getByRole('button',{name:'Review validated records'}).click()
            const confirm=dialog.getByRole('button',{name:'Import reviewed players'})
            assert.equal(await confirm.isDisabled(),true)
            await dialog.getByRole('checkbox').check()
            await confirm.click()
            await dialog.getByText(/1 pending squad records imported/).waitFor()
            if (process.env.THQ_BROWSER_EVIDENCE) {
                await page.setViewportSize({width:1280,height:900})
                await dialog.screenshot({path:process.env.THQ_BROWSER_EVIDENCE+'/smart-import-desktop-result.png'})
            }
            const imported=await page.evaluate(()=>window.reviewedImport)
            assert.equal(imported.p_org,'club')
            assert.equal(imported.p_season,'season')
            assert.equal(imported.p_rows[0].team_id,'team')
            assert.equal(imported.p_rows[0].external_identifier,'00123456')
            return
        }
        if (identifierOnly) {
            const page = await browser.newPage({viewport:{width:390,height:844}})
            page.setDefaultTimeout(7000)
            await page.goto('http://127.0.0.1:' + port + '/squad-registration-fixture?team=adult')
            await page.getByRole('button', { name:'Add player', exact:true }).click()
            const identifier = page.getByLabel('FA Number (FAN) (optional)', { exact:true })
            await identifier.fill('001122')
            assert.equal(await identifier.inputValue(), '001122')
            await page.getByRole('button', { name:'Cancel', exact:true }).click()
            await page.getByRole('button', { name:'Add player', exact:true }).click()
            assert.equal(await identifier.inputValue(), '')
            return
        }
        for (const [mode, width] of guardianSaveOnly ? [['youth',1440]] : [['youth', 1440], ['youth', 768], ['youth', 390], ['adult', 1440], ['adult', 390]]) {
            const page = await browser.newPage({ locale:'en-GB', viewport: { width, height: width === 390 ? 740 : 900 } })
            await page.route('**/.netlify/functions/telephone-region', route => route.fulfill({json:{country:'GB'}}))
            page.setDefaultTimeout(7000)
            const errors = []
            page.on('pageerror', error => errors.push(error.stack ?? error.message))
            await page.goto(`http://127.0.0.1:${port}/squad-registration-fixture?team=${mode}`)
            await page.locator('td.squad-guardian').filter({ hasText:mode === 'youth' ? 'Linked' : 'Not applicable' }).waitFor()
            await page.getByLabel('Actions for Synthetic Player').click()
            assert.equal(await page.getByRole('button', { name: 'Manage Parent / Guardian', exact: true }).count(), mode === 'youth' ? 1 : 0)
            if (mode === 'youth') {
                await page.getByRole('button', { name: 'Manage Parent / Guardian', exact: true }).click()
                const dialog = page.getByRole('dialog', { name: 'Manage Parent / Guardian' })
                const email = dialog.getByRole('textbox', { name: 'Guardian email' })
                await email.waitFor()
                if (!await dialog.getByText(/Parent .* Verified .* Primary/).count()) {
                    await dialog.getByRole('button', { name: 'Make primary guardian Synthetic guardian' }).click()
                    await dialog.getByText(/Parent .* Verified .* Primary/).waitFor()
                }
                assert.equal(await email.inputValue(), 'guardian@example.invalid')
                assert.equal(await page.getByRole('heading', { name: 'Edit Player', exact: true }).count(), 0)
                const save = dialog.getByRole('button', { name: 'Save Guardian Details' })
                assert.equal(await save.isDisabled(), true)
                const mobile = dialog.getByRole('textbox', { name: 'Mobile number', exact: false })
                await mobile.fill('')
                assert.equal(await save.isDisabled(), true)
                await mobile.fill('07400 123457')
                await email.fill('updated@example.invalid')
                assert.equal(await dialog.getByLabel('Agreed to receive operational email').isChecked(), false)
                assert.equal(await save.isDisabled(), true)
                await dialog.getByLabel('I confirmed these contact details with this guardian.').check()
                if (process.env.GUARDIAN_FIXTURE_CSS) {
                    await page.addStyleTag({ path: process.env.GUARDIAN_FIXTURE_CSS })
                    const bounds = await dialog.locator('footer').boundingBox()
                    assert.ok(bounds && bounds.y >= 0 && bounds.y + bounds.height <= page.viewportSize().height)
                }
                if (process.env.GUARDIAN_FIXTURE_SCREENSHOT) {
                    await dialog.screenshot({ path: process.env.GUARDIAN_FIXTURE_SCREENSHOT.replace("WIDTH", String(width)) })
                }
                await page.evaluate(() => { window.rejectGuardianSave = true })
                if (guardianSaveOnly) {
                    assert.equal(await save.isEnabled(),true, 'confirmed UK number must enable Save Guardian Details')
                }
                await save.click()
                await dialog.getByRole('button', { name: 'Saving...' }).waitFor()
                await dialog.getByRole('alert').getByText('Check the supplied mobile number.').waitFor()
                assert.equal((await mobile.inputValue()).replace(/\s/g,''), '+447400123457')
                await save.click()
                await dialog.getByRole('status').getByText('Changes saved', { exact: false }).waitFor()
                assert.equal(await save.isDisabled(), true)
                assert.equal((await mobile.inputValue()).replace(/\s/g,''), '+447400123457')
                await dialog.getByRole('button', {name:'Close',exact:true}).waitFor()
                if (guardianSaveOnly) return
                const disabledColours = await save.evaluate(button => ({
                    background: getComputedStyle(button).backgroundColor, foreground: getComputedStyle(button).color,
                }))
                if (process.env.GUARDIAN_FIXTURE_CSS) assert.deepEqual(disabledColours, { background: 'rgb(54, 68, 60)', foreground: 'rgb(208, 218, 211)' })
                await mobile.fill('07700 900125')
                await dialog.getByRole('button', {name:'Cancel',exact:true}).waitFor()

                await dialog.getByRole('button', {name:'Close dialog'}).click()
                await page.getByRole('button', { name: 'Continue editing', exact: true }).click()
                assert.equal(await mobile.inputValue(), '07700 900125')
                await mobile.fill('+447400123457')
                await dialog.getByRole('button', {name:'Close',exact:true}).waitFor()
                if (guardianSaveOnly) return
                if (process.env.GUARDIAN_FIXTURE_SCREENSHOT) {
                    await dialog.screenshot({ path: process.env.GUARDIAN_FIXTURE_SCREENSHOT.replace('WIDTH', 'saved-' + width) })
                }
                assert.equal(await page.evaluate(() => window.guardianUpdate.p_email), 'updated@example.invalid')
                await dialog.getByRole('button', { name: 'Edit details for Synthetic guardian' }).click()
                await email.waitFor()
                if (!await dialog.getByText(/Parent .* Verified .* Primary/).count()) {
                    await dialog.getByRole('button', { name: 'Make primary guardian Synthetic guardian' }).click()
                    await dialog.getByText(/Parent .* Verified .* Primary/).waitFor()
                }
                assert.equal(await email.inputValue(), 'updated@example.invalid')
                await dialog.getByRole('button', { name: 'Add another guardian' }).click()
                await dialog.getByLabel('Relationship to player').selectOption('mother')
                await dialog.getByLabel('I verified this adult is authorised to respond for this player.').check()
                await dialog.getByRole('textbox', { name: 'Guardian full name' }).fill('Second synthetic guardian')
                await email.fill('second@example.invalid')
                await mobile.fill('+447400123458')
                await save.click()
                await dialog.getByText('Changes saved', { exact: false }).waitFor()
                await dialog.getByText('Second synthetic guardian', { exact: true }).waitFor()
                await dialog.getByText(/Parent .* Verified .* Primary/).waitFor()
                await page.keyboard.press('Escape')
                await dialog.waitFor({ state: 'hidden' })
            }
            await page.getByRole('button', { name: 'Add player', exact: true }).click()
            const section = page.getByRole('region', { name: 'Player age and communications' })
            if (mode === 'youth') {
                await section.getByRole('heading', { name: 'Parent / Guardian' }).waitFor()
                assert.equal(await section.getByLabel('Age classification').inputValue(), 'minor')
                await section.getByRole('button', { name: 'Add Parent / Guardian', exact: false }).click()
                const registration = page.getByRole('dialog', { name: 'Add Parent / Guardian' })
                const shared = registration.getByLabel('Use this mobile number for WhatsApp')
                assert.equal(await shared.isChecked(), true)
                if (process.env.GUARDIAN_FIXTURE_SCREENSHOT) {
                    await registration.screenshot({ path: process.env.GUARDIAN_FIXTURE_SCREENSHOT.replace('WIDTH', 'registration-' + width) })
                }
                assert.equal(await registration.getByRole('textbox', { name: 'Alternative WhatsApp number', exact: true }).count(), 0)
                await shared.uncheck()
                await registration.getByRole('textbox', { name: 'Alternative WhatsApp number', exact: true }).fill('+447400123457')
                await registration.getByRole('radio', { name: 'WhatsApp', exact: true }).check()
                await registration.getByLabel('Relationship to player').selectOption('father')
                await registration.getByLabel('Existing guardian').selectOption('guardian')
                await registration.getByLabel('I verified this adult is authorised to respond for this player.').check()
                await registration.getByRole('button', { name: 'Save Guardian Details' }).click()
                await registration.waitFor({ state: 'hidden' })
                await section.getByText('Synthetic guardian', { exact: true }).waitFor()
                await section.getByRole('button', { name: 'Edit guardian details' }).click()
                assert.equal(await registration.getByLabel('Existing guardian').inputValue(), 'guardian')
                await registration.getByRole('button', { name: 'Close', exact: true }).click()
                await registration.waitFor({ state: 'hidden' })
            } else {
                await section.getByLabel('Age classification').selectOption('adult')
                await section.getByText('Agreed to receive operational email').waitFor()
                assert.equal(await section.getByRole('heading', { name: 'Parent / Guardian' }).count(), 0)
            }
            assert.deepEqual(errors, [], errors.join('\n'))
            await page.getByRole('button', { name: 'Cancel', exact: true }).click()
            const edit=page.getByRole('button', { name:'Edit player', exact:true })
            if (!await edit.isVisible()) await page.getByLabel('Actions for Synthetic Player').click()
            await edit.click()
            await page.getByRole('heading', { name: 'Edit Player', exact: true }).waitFor()
            if (mode === 'youth') await section.getByText('Synthetic guardian \u00b7 Verified guardian').waitFor()
            else await section.getByText('Agreed to receive operational email').waitFor()
            assert.deepEqual(errors, [], errors.join('\n'))
            await page.close()
        }
        if (process.env.GUARDIAN_FIXTURE_SCREENSHOT) return
        const failure = await browser.newPage()
        await failure.goto(`http://127.0.0.1:${port}/squad-registration-fixture?team=youth&failure`)
        await failure.getByRole('button', { name: 'Add player', exact: true }).click()
        await failure.getByRole('alert').getByText('Existing guardians could not be loaded.').waitFor()
        await failure.getByText('Fixture shell', { exact: true }).waitFor()
        await failure.close()

        const boundary = await browser.newPage()
        await boundary.goto(`http://127.0.0.1:${port}/squad-registration-fixture?team=youth&break-squad`)
        await boundary.getByRole('button', { name: 'Retry Squad' }).waitFor()
        await boundary.getByText('Fixture shell', { exact: true }).waitFor()
        await boundary.close()
    } finally {
        await browser?.close()
        await server.close()
    }
}

test('Squad registration opens Add Player and Edit Player for youth and adult teams', () => exerciseSquadRegistration())
test('REG-016 manual Squad registration accepts a leading-zero identifier and discards cancelled edits', () => exerciseSquadRegistration(true))
test('existing Guardian Save retries a rejected update with a deterministic UK locale', () => exerciseSquadRegistration(false,true))

test('CR-007 previews Squad CSV and imports only after explicit confirmation', () => exerciseSquadRegistration(false,false,true))
