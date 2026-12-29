let handler: (request: Request) => Promise<Response>
const originalServe = Deno.serve
;(Deno as any).serve = (callback: typeof handler) => { handler = callback; return {} }
await import('../../supabase/functions/communications/index.ts')
;(Deno as any).serve = originalServe

function assert(value: unknown, message = 'Assertion failed'): asserts value {
    if (!value) throw new Error(message)
}

Deno.test('staff inbox reads managed and dedicated histories without crossing organisations', async () => {
    const originalFetch = globalThis.fetch
    Deno.env.set('SUPABASE_URL', 'http://localhost:54321')
    Deno.env.set('SUPABASE_SERVICE_ROLE_KEY', 'test-service-role')
    const inboxReads: string[] = []
    globalThis.fetch = async (input, init) => {
        const url = new URL(String(input))
        assert(url.hostname === 'localhost', 'No provider requests are permitted')
        const path = url.pathname.split('/').at(-1)
        const args = url.searchParams
        const token = new Headers(init?.headers).get('Authorization')
        const org = args.get('organisation_id')?.slice(3)
        const single = (data: unknown) => Response.json(data)
        if (path === 'user') {
            if (token === 'Bearer invalid') return Response.json({ message: 'Invalid session' }, { status: 401 })
            return single({ id: token?.slice(7) })
        }
        if (path === 'organisations') return single({ id:args.get('id')?.slice(3), name:'Synthetic club', status:'active', organisation_type:'club' })
        if (path === 'platform_admins') return single(null)
        if (path === 'profiles') {
            assert(args.get('active') === 'eq.true')
            return single(args.get('id') === 'eq.inactive' ? null : { id:args.get('id')?.slice(3), active:true })
        }
        if (path === 'organisation_memberships') {
            assert(args.get('active') === 'eq.true')
            return single(args.get('user_id') === 'eq.' + org || args.get('user_id') === 'eq.inactive'
                ? { role:'super_admin', active:true } : null)
        }
        if (path === 'organisation_whatsapp_connections') return single(org === 'customer' ? {
            organisation_id:org, waba_id:'11', phone_number_id:'21', onboarding_mode:'business_app',
        } : null)
        if (path === 'managed_whatsapp_inbound_bindings') return single(org === 'managed' ? [{ phone_number_id:'20' }] : [])
        if (path === 'organisation_whatsapp_replies' || path === 'communication_deliveries') {
            assert(org === 'managed' || org === 'customer')
            const expectedPhone = org === 'managed' ? '20' : '21'
            assert(args.get(path === 'organisation_whatsapp_replies' ? 'phone_number_id' : 'whatsapp_phone_number_id') === `in.(${expectedPhone})`)
            inboxReads.push(org)
            if (path === 'communication_deliveries') {
                assert(args.get('communication_recipients.organisation_id') === 'eq.' + org)
                assert(args.get('communication_messages.organisation_id') === 'eq.' + org)
                return single([])
            }
            return single([{ provider_message_id:org + '-reply', body:'Synthetic message', provider_received_at:'2026-01-01T00:00:00Z' }])
        }
        throw new Error('Unexpected route ' + path)
    }
    const request = (actor: string, organisationId: string) => handler(new Request('http://localhost/', {
        method:'POST', headers:{ authorization:'Bearer ' + actor, 'content-type':'application/json' },
        body:JSON.stringify({ action:'whatsapp_club_inbox', organisationId }),
    }))
    try {
        for (const org of ['managed','customer']) {
            const response = await request(org,org)
            const result = await response.json()
            assert(response.status === 200, JSON.stringify(result))
            assert(result.inbound.length === 1 && result.inbound[0].provider_message_id === org + '-reply')
            assert(result.inbound[0].provider_received_at === '2026-01-01T00:00:00Z')
            assert(result.sharedInboundOnly === (org === 'managed'))
        }
        assert((await request('managed','customer')).status === 403)
        assert((await request('inactive','managed')).status === 403)
        assert((await request('invalid','managed')).status === 401)
        assert(inboxReads.join() === 'managed,managed,customer,customer')
    } finally {
        globalThis.fetch = originalFetch
    }
})

export {}
