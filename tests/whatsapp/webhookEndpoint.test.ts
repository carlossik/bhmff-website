let handler: (request: Request) => Promise<Response>
const originalServe = Deno.serve
;(Deno as any).serve = (callback: typeof handler) => { handler = callback; return {} }
await import('../../supabase/functions/whatsapp-webhook/index.ts')
;(Deno as any).serve = originalServe
function assert(value: unknown): void { if (!value) throw new Error('Assertion failed') }
async function signed(raw: string) {
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode('app-secret'), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
    const bytes = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(raw)))
    return `sha256=${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`
}
Deno.test('webhook verifies Meta challenge and raw-body signature, scopes callbacks and retries database failures', async () => {
    const originalFetch = globalThis.fetch
    for (const [key, value] of Object.entries({ THQ_META_APP_SECRET: 'app-secret', THQ_META_WEBHOOK_VERIFY_TOKEN: 'verify',
        SUPABASE_URL: 'http://localhost:54321', SUPABASE_SERVICE_ROLE_KEY: 'local-test' })) Deno.env.set(key, value)
    let matching = true
    let failRpc = false
    const updates: any[] = []
    let expectedPhone = '200'
    let expectedWaba: string | null = null
    globalThis.fetch = async (input, init) => {
        const url = new URL(String(input))
        assert(url.hostname === 'localhost')
        if (url.pathname.endsWith('/rpc/apply_meta_whatsapp_event')) {
            updates.push(JSON.parse(String(init?.body)))
            return failRpc ? Response.json({ code: 'P0001', message: 'Retry local test' }, { status: 500 }) : Response.json({ duplicate: false })
        }
        assert(url.searchParams.get('whatsapp_phone_number_id') === 'eq.' + expectedPhone)
        assert(url.searchParams.get('whatsapp_waba_id') === expectedWaba)
        assert(url.searchParams.get('provider') === 'eq.meta')
        return Response.json(matching ? [{ id: '00000000-0000-4000-8000-000000000010' }] : [])
    }
    try {
        const challenge = await handler(new Request('http://local/?hub.mode=subscribe&hub.verify_token=verify&hub.challenge=1234'))
        assert(challenge.status === 200 && await challenge.text() === '1234')
        assert((await handler(new Request('http://local/?hub.mode=subscribe&hub.verify_token=wrong'))).status === 403)
        const raw = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ id: '10', changes: [{ field: 'messages', value: {
            metadata: { phone_number_id: '200' }, statuses: [{ id: 'wamid.test', status: 'delivered', timestamp: '1700000000', biz_opaque_callback_data: '00000000-0000-4000-8000-000000000010' }],
        } }] }] })
        const signature = await signed(raw)
        const request = (body = raw) => new Request('http://local/', { method: 'POST', headers: { 'x-hub-signature-256': signature }, body })
        assert((await handler(request(raw + ' '))).status === 401 && updates.length === 0)
        assert((await handler(request())).status === 200 && updates.length === 1)
        assert(updates[0].p_phone_number_id === '200' && updates[0].p_status === 'delivered')
        assert(!('raw' in updates[0]) && !('payload' in updates[0]))
        failRpc = true
        assert((await handler(request())).status === 503)
        matching = false
        assert((await handler(request())).status === 200 && updates.length === 2)
        matching = true
        failRpc = false
        expectedPhone = '1554386651091775'
        expectedWaba = 'eq.1069738962552805'
        const managed = raw.replace('"id":"10"', '"id":"1069738962552805"').replace('"phone_number_id":"200"', '"phone_number_id":"1554386651091775"')
        const managedRequest = (body: string, signature: string) => new Request('http://local/', {
            method: 'POST', headers: { 'x-hub-signature-256': signature }, body,
        })
        assert((await handler(managedRequest(managed, await signed(managed)))).status === 200)
        assert(updates.length === 3 && updates[2].p_phone_number_id === expectedPhone)
        const wrongWaba = managed.replace('"id":"1069738962552805"', '"id":"10"')
        assert((await handler(managedRequest(wrongWaba, await signed(wrongWaba)))).status === 200 && updates.length === 3)
    } finally { globalThis.fetch = originalFetch }
})
Deno.test('signed tenant reply forwards WABA, sender and quoted message without choosing an organisation', async () => {
    const originalFetch = globalThis.fetch
    for (const [key, value] of Object.entries({ THQ_META_APP_SECRET: 'app-secret',
        SUPABASE_URL: 'http://localhost:54321', SUPABASE_SERVICE_ROLE_KEY: 'local-test',
        PLATFORM_CUSTOMER_META_PHONE_NUMBER_ID: '99', PLATFORM_CUSTOMER_META_WABA_ID: '98' })) Deno.env.set(key, value)
    const calls: { path: string; body: Record<string, unknown> }[] = []
    globalThis.fetch = async (input, init) => {
        const url = new URL(String(input))
        assert(url.hostname === 'localhost')
        calls.push({ path:url.pathname, body:JSON.parse(String(init?.body)) })
        return Response.json('duplicate')
    }
    const deliver = async (waba: string, number: string, context?: string, text = 'Synthetic reply') => {
        const raw = JSON.stringify({ object:'whatsapp_business_account', entry:[{ id:waba, changes:[{ field:'messages', value:{
            metadata:{ phone_number_id:number }, messages:[{ id:'wamid.inbound', from:'447700900001',
                type:'text', timestamp:'1700000000', text:{ body:text }, ...(context ? { context:{ id:context } } : {}) }],
        } }] }] })
        return handler(new Request('http://local/', { method:'POST', headers:{ 'x-hub-signature-256':await signed(raw) }, body:raw }))
    }
    try {
        assert((await deliver('10','20','wamid.outbound')).status === 200)
        assert((await deliver('10','20','wamid.outbound')).status === 200)
        assert((await deliver('11','21')).status === 200)
        assert((await deliver('10','99')).status === 200 && calls.length === 3)
        assert((await deliver('98','99',undefined,'STOP')).status === 200)
        assert(calls[0].path.endsWith('/route_workspace_whatsapp_reply'))
        assert(calls[0].body.p_waba_id === '10' && calls[0].body.p_phone_id === '20')
        assert(calls[0].body.p_reply_to === 'wamid.outbound' && calls[0].body.p_sender === '+447700900001')
        assert(!('p_org' in calls[0].body) && JSON.stringify(calls[0]) === JSON.stringify(calls[1]))
        assert(calls[2].body.p_reply_to === null && calls[2].body.p_waba_id === '11')
        assert(calls[3].path.endsWith('/route_meta_customer_reply'))
        assert(calls[3].body.p_stop === true)
        assert(calls[0].body.p_received_at === '2023-11-14T22:13:20.000Z')
        assert((await deliver('10','20',undefined,'STOP')).status === 200)
        assert(calls[4].path.endsWith('/record_managed_whatsapp_stop'))
        assert(calls[4].body.p_phone === '20' && calls[4].body.p_waba === '10')
        assert(!('p_org' in calls[4].body) && !('p_body' in calls[4].body))
        assert(calls[5].path.endsWith('/route_workspace_whatsapp_reply') && calls[5].body.p_reply_to === null)
        Deno.env.set('PLATFORM_CUSTOMER_META_PHONE_NUMBER_ID', '1338033572733418')
        Deno.env.set('PLATFORM_CUSTOMER_META_WABA_ID', '1069738962552805')
        assert((await deliver('1069738962552805','1554386651091775','wamid.managed')).status === 200)
        assert(calls[6].path.endsWith('/route_workspace_whatsapp_reply') && calls[6].body.p_reply_to === 'wamid.managed')
        assert((await deliver('1069738962552805','1554386651091775',undefined,'STOP')).status === 200)
        assert(calls[7].path.endsWith('/record_managed_whatsapp_stop') && calls[7].body.p_phone === '1554386651091775')
        assert((await deliver('1069738962552805','1338033572733418','wamid.legacy')).status === 200)
        assert(calls[9].path.endsWith('/route_meta_customer_reply'))
        assert((await deliver('1069738962552805','123456789')).status === 200)
        assert((await deliver('10','1554386651091775')).status === 200)
        assert((await deliver('10','1338033572733418')).status === 200)
        assert(calls.length === 10)
    } finally {
        globalThis.fetch = originalFetch
    }
})
export { };

