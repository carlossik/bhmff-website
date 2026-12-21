import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chromium } from 'playwright'
import { createServer } from 'vite'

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
        guardianStatuses: async () => [{ player_id: 'player', guardian_status: location.search.includes('adult') ? 'direct' : 'matched' }],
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
    supabaseClient: `export const supabase = { rpc: async () => ({ data: [{
        contact_id: 'guardian', display_name: 'Synthetic guardian', destination_hint: 'Mobile ending 0123', linked: true
    }], error: null }) }`,
    TeamPaymentSettings: `export const TeamPaymentSettings = () => null`,
}

test('Squad registration opens Add Player and Edit Player for youth and adult teams', async () => {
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
                    createRoot(document.getElementById('root')).render(h(Fragment, null, h('header', null, 'Fixture shell'), h(SquadManager)));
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
        for (const [mode, width] of [['youth', 1440], ['youth', 390], ['adult', 1440], ['adult', 390]]) {
            const page = await browser.newPage({ viewport: { width, height: 900 } })
            page.setDefaultTimeout(7000)
            const errors = []
            page.on('pageerror', error => errors.push(error.stack ?? error.message))
            await page.goto(`http://127.0.0.1:${port}/squad-registration-fixture?team=${mode}`)
            await page.getByText(mode === 'youth' ? 'Guardian matched' : 'Direct contact', { exact: true }).waitFor()
            assert.equal(await page.getByRole('button', { name: 'Manage guardian', exact: true }).count(), mode === 'youth' ? 1 : 0)
            const nextError = mode === 'youth' ? page.waitForEvent('pageerror', { timeout: 0 }) : null
            await page.getByRole('button', { name: 'Add Player', exact: true }).click()
            if (nextError) await Promise.race([
                page.getByRole('option', { name: /Synthetic guardian/ }).waitFor({ state: 'attached' }),
                nextError.then(error => { throw new Error(error.stack ?? error.message) }),
            ])
            await page.waitForFunction(() => document.body.textContent.includes('Age classification') || !document.body.textContent.includes('Fixture shell'))
            assert.deepEqual(errors, [], errors.join('\n'))
            const section = page.getByRole('region', { name: 'Player age and communications' })
            if (mode === 'youth') {
                await section.getByRole('heading', { name: 'Parent or guardian' }).waitFor()
                assert.equal(await section.getByLabel('Full name').getAttribute('required'), '')
                assert.equal(await section.getByLabel('Age classification').inputValue(), 'minor')
            } else {
                await section.getByLabel('Age classification').selectOption('adult')
                await section.getByText('Agreed to receive operational email').waitFor()
                assert.equal(await section.getByRole('heading', { name: 'Parent or guardian' }).count(), 0)
            }
            await page.getByRole('button', { name: 'Cancel', exact: true }).click()
            await page.getByTitle('Edit player', { exact: true }).click()
            await page.getByRole('heading', { name: 'Edit Player', exact: true }).waitFor()
            if (mode === 'youth') await section.getByText('Synthetic guardian · Verified guardian').waitFor()
            else await section.getByText('Agreed to receive operational email').waitFor()
            assert.deepEqual(errors, [], errors.join('\n'))
            await page.close()
        }
        const failure = await browser.newPage()
        await failure.goto(`http://127.0.0.1:${port}/squad-registration-fixture?team=youth&failure`)
        await failure.getByRole('button', { name: 'Add Player', exact: true }).click()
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
})
