import assert from 'node:assert/strict'

Deno.test('private WhatsApp media denies a signed-in caller outside the owning club', async () => {
    const env = ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'THQ_META_APP_ID', 'THQ_META_APP_SECRET',
        'THQ_META_GRAPH_VERSION', 'THQ_WHATSAPP_ENCRYPTION_KEY', 'THQ_META_WEBHOOK_VERIFY_TOKEN']
    const prior = env.map(key => [key, Deno.env.get(key)] as const)
    for (const key of env) Deno.env.set(key, key === 'SUPABASE_URL' ? 'https://local-fixture.invalid' : 'fixture')
    const originalFetch = globalThis.fetch
    const originalServe = Deno.serve
    let handle: ((request: Request) => Response | Promise<Response>) | undefined
    let attachmentLookups = 0
    let providerCalls = 0
    const caller = '10000000-0000-4000-8000-000000000090'
    const homeClub = '10000000-0000-4000-8000-000000000091'
    const otherClub = '10000000-0000-4000-8000-000000000092'
    const targetMedia = 'wamid.synthetic.other'
    Deno.serve = ((handler: typeof handle) => { handle = handler }) as typeof Deno.serve
    globalThis.fetch = async input => {
        const url = new URL(input instanceof Request ? input.url : String(input))
        if (url.hostname !== 'local-fixture.invalid') {
            providerCalls++
            throw new Error('External requests are blocked in this test')
        }
        if (url.pathname === '/auth/v1/user') return Response.json({ id: caller, aud: 'authenticated', role: 'authenticated' })
        const org = url.searchParams.get('organisation_id')?.slice(3)
        const table = url.pathname.split('/').at(-1)
        if (table === 'organisations') return Response.json([{ id: url.searchParams.get('id')?.slice(3), status: 'active', organisation_type: 'club', name: 'Synthetic' }])
        if (table === 'platform_admins') return Response.json([])
        if (table === 'profiles') return Response.json([{ id: caller, active: true }])
        if (table === 'organisation_memberships') return Response.json(org === homeClub ? [{ role: 'super_admin', active: true }] : [])
        if (table === 'organisation_whatsapp_connections') return Response.json(org === homeClub ? [{
            organisation_id: homeClub, phone_number_id: '202222222', waba_id: '303333333', token_expires_at: null,
        }] : [])
        if (table === 'organisation_whatsapp_replies') {
            attachmentLookups++
            assert.equal(org, homeClub)
            assert.equal(url.searchParams.get('phone_number_id'), 'eq.202222222')
            assert.equal(url.searchParams.get('provider_message_id'), 'eq.' + targetMedia)
            return Response.json([])
        }
        throw new Error('Unexpected fixture request: ' + table)
    }
    try {
        await import('./index.ts')
        assert.ok(handle)
        const download = (organisationId: string) => handle!(new Request('https://worker.invalid', {
            method: 'POST', headers: { Authorization: 'Bearer synthetic-user', 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'whatsapp_club_media', organisationId, messageId: targetMedia }),
        }))
        assert.equal((await download(otherClub)).status, 403)
        assert.equal(attachmentLookups, 0)
        assert.equal((await download(homeClub)).status, 404)
        assert.equal(attachmentLookups, 1)
        assert.equal(providerCalls, 0)
    } finally {
        Deno.serve = originalServe
        globalThis.fetch = originalFetch
        for (const [key, value] of prior) value === undefined ? Deno.env.delete(key) : Deno.env.set(key, value)
    }
})
