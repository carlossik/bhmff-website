import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chromium } from 'playwright'
import { createServer } from 'vite'

test('Academy pilot requires a reviewed fixture and manual confirmation, with one stable operation', async () => {
    const fixture = `

        const id='00000000-0000-4000-8000-000000000103';
        const pilot={operationId:'2826170e-ceba-4d1f-a399-33fd44a223ed',contactId:'00000000-0000-4000-8000-000000000102',fixtureId:id,expiresAt:new Date(Date.now()+60000).toISOString()};
        const template={name:'fixture_update',language:'en',category:'UTILITY',components:[{type:'BODY',text:'Match {{1}} Date {{2}} Time {{3}} Venue {{4}}'}]};
        export const communicationsService = {
            getTemplates: async () => [{code:'general_operational_message',bodyTemplate:'{{message_body}}'}],
            getProviderStatus: async () => [{channel:'whatsapp',provider:'unconfigured',configured:false,dryRun:true,academyPilot:pilot,sharedAvailable:true}],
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
        export const supabase={
            rpc:async(name,args)=>({data:name==='review_adult_operational_fixture'&&args.p_fixture===id&&args.p_shared}),
            from:table=>{
                const data=table==='club_fixtures'?[{id,team_id:'team',opponent_id:'opp',fixture_date:'2027-01-12',kickoff_time:'11:00',venue_name:'Test venue'},{id:'other'}]:[{id:'team',name:'A'},{id:'opp',name:'B'}];
                return {data,select(){return this},eq(){return this},order(){return this},in(){return this},limit(){return this}}
            }
        };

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
            page.setDefaultTimeout(5000)
            await page.getByText(/Live Academy pilot/).waitFor()
            await page.getByLabel('Approved template').selectOption('fixture_update|en')
            const fixtureSelect=page.getByLabel('Published club fixture')
            await fixtureSelect.selectOption('00000000-0000-4000-8000-000000000103')
            assert.equal(await fixtureSelect.locator('option').count(),2)
            assert.equal(await send.isDisabled(),true)
            assert.equal(await page.evaluate(()=>window.fixtureCalls?.length??0),0)
            await page.getByRole('checkbox',{name:/confirmed the recipient/}).check()
            await send.click()
            await page.getByText('No message was accepted for delivery.',{exact:false}).waitFor()
            await send.click()
            await page.waitForFunction(() => window.fixtureCalls?.length === 2)
            const [first, second] = await page.evaluate(() => window.fixtureCalls)
            assert.equal(first.whatsappSenderModel,'managed_shared')
            assert.equal(first.whatsappOperationId,'2826170e-ceba-4d1f-a399-33fd44a223ed')
            assert.equal(first.whatsappTemplate.parameters['body:4'],'Test venue')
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
