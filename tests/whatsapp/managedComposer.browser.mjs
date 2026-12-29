import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chromium } from 'playwright'
import { createServer } from 'vite'

test('managed WhatsApp composer previews the approved template and reuses the dispatch operation on retry', async () => {
    const fixture = `
        const template = { name:'fixture_time_changed', language:'en_GB', category:'UTILITY',
            components:[{type:'BODY',text:'Your fixture starts at {{1}}.'}] };
        export const communicationsService = {
            getTemplates: async () => [{code:'general_operational_message',bodyTemplate:'{{message_body}}'}],
            getProviderStatus: async () => [{channel:'whatsapp',provider:'unconfigured',configured:false,dryRun:false,sharedAvailable:true}],
            whatsAppAction: async (organisation,action,body) => {
                if (organisation !== '00000000-0000-4000-8000-000000000101' || action !== 'whatsapp_templates' || body.whatsappSenderModel !== 'managed_shared')
                    throw Error('Unexpected template request');
                return {templates:[template]};
            },
            send: async payload => {
                window.fixtureCalls ??= [];
                window.fixtureCalls.push(payload);
                return {accepted:0,failed:1,skipped:0};
            },
        };
        export const supabase = {};
    `
    const server = await createServer({
        configFile:false, logLevel:'error', server:{host:'127.0.0.1',port:0}, esbuild:{jsx:'automatic'},
        plugins:[{name:'managed-fixture',enforce:'pre',resolveId(id) {
            if (/\/(communicationsService|supabaseClient)$/.test(id)) return '\0managed-fixture'
        }, load(id) { if (id === '\0managed-fixture') return fixture }}],
    })
    let browser
    try {
        await server.listen()
        browser = await chromium.launch()
        for (const width of [390,1440]) {
            const page = await browser.newPage({viewport:{width,height:900}})
            await page.goto('http://127.0.0.1:' + server.httpServer.address().port + '/tests/whatsapp/fixtures/managed-composer.html')
            const send = page.getByRole('button',{name:/send/i}).last()
            await page.getByRole('combobox',{name:'Approved template'}).selectOption('fixture_time_changed|en_GB')
            assert.equal(await send.isDisabled(),true)
            await page.getByLabel('body 1').fill('18:30')
            await page.getByText('Your fixture starts at 18:30.',{exact:true}).waitFor()
            assert.equal(await send.isDisabled(),true)
            await page.getByRole('checkbox',{name:/confirmed the recipient/}).check()
            await send.click()
            await page.getByText('No message was accepted for delivery.',{exact:false}).waitFor()
            await send.click()
            await page.waitForFunction(() => window.fixtureCalls?.length === 2)
            const [first, second] = await page.evaluate(() => window.fixtureCalls)
            assert.equal(first.whatsappSenderModel,'managed_shared')
            assert.deepEqual(first.whatsappTemplate,{name:'fixture_time_changed',language:'en_GB',parameters:{'body:1':'18:30'}})
            assert.equal(first.whatsappConsentConfirmed,true)
            assert.match(first.whatsappOperationId,/^[a-f0-9-]{36}$/)
            assert.equal(first.whatsappOperationId,second.whatsappOperationId)
            await page.close()
        }
    } finally {
        await browser?.close()
        await server.close()
    }
})
