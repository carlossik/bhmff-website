import { managedEmailRoute, receiveClubEmail } from './handler.ts'

const domain = 'receive.tournamenthq.co.uk'
const club = 'club-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa@' + domain
const otherClub = 'club-bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb@' + domain

Deno.test('managed email accepts one club route and rejects ambiguous envelopes', () => {
    if (managedEmailRoute([club, club.toUpperCase()], domain)?.address !== club) {
        throw new Error('The club alias did not resolve.')
    }
    for (const recipients of [[club, otherClub], [club + '.example.invalid'], [...Array(100).fill(club), otherClub]]) {
        if (managedEmailRoute(recipients, domain)) throw new Error('An ambiguous or unrelated route was accepted.')
    }
})

Deno.test('disabled or unsigned inbound events cannot retrieve a message', async () => {
    const fetcher: typeof fetch = () => { throw new Error('Unexpected upstream request.') }
    const makeRequest = () => new Request('https://example.invalid/inbound', { method: 'POST', body: '{}' })
    const config = { enabled: false, domain, secret: 'whsec_dGVzdC1vbmx5', apiKey: 'test-only' }
    if ((await receiveClubEmail(makeRequest(), config, fetcher)).status !== 503) throw new Error('Disabled gate failed.')
    if ((await receiveClubEmail(makeRequest(), { ...config, enabled: true }, fetcher)).status !== 400) {
        throw new Error('Unsigned webhook did not fail signature validation.')
    }
})
Deno.test('signed club inbound records the provider route and rejects mismatched retrieval', async () => {
    const { Webhook } = await import('npm:svix@^1')
    const config = { enabled: true, domain, secret: 'whsec_' + btoa('synthetic-managed-email-secret'), apiKey: 'fixture-only' }
    const providerId = 'cccccccc-cccc-cccc-cccc-cccccccccccc'
    const body = JSON.stringify({ type: 'email.received', data: { to: [club], email_id: providerId } })
    const time = new Date()
    const id = 'synthetic-managed-email-event'
    const request = () => new Request('https://example.invalid/inbound', {
        method: 'POST', body,
        headers: { 'svix-id': id, 'svix-timestamp': String(Math.floor(time.getTime() / 1000)),
            'svix-signature': new Webhook(config.secret).sign(id, time, body) },
    })
    const seen: Array<Record<string, unknown>> = []
    const createAdmin = (() => ({ rpc: (rpc: string, args: Record<string, unknown>) => {
        if (rpc !== 'ingest_club_email') throw new Error('Unexpected RPC')
        seen.push(args)
        return Promise.resolve({ data: 'ingested', error: null })
    } })) as unknown as Parameters<typeof receiveClubEmail>[3]
    const fetcher = (to: string): typeof fetch => (input) => {
        if (String(input) !== 'https://api.resend.com/emails/receiving/' + providerId) {
            throw new Error('Unexpected provider URL')
        }
        return Promise.resolve(Response.json({ id: providerId, from: 'Synthetic <fixture@example.invalid>', to: [to],
            subject: 'Synthetic reply', text: 'Fixture message', message_id: '<reply@example.invalid>',
            created_at: new Date().toISOString(), headers: { 'In-Reply-To': '<original@example.invalid>' } }))
    }
    const wrong = await receiveClubEmail(request(), config, fetcher(otherClub), createAdmin)
    if ((await wrong.json()).outcome !== 'filtered_retrieved_message' || seen.length !== 0) {
        throw new Error('A cross-mailbox provider response reached ingestion.')
    }
    const valid = await receiveClubEmail(request(), config, fetcher(club), createAdmin)
    if ((await valid.json()).outcome !== 'ingested' || seen[0]?.p_route_key !== 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa' ||
        seen[0]?.p_sender !== 'fixture@example.invalid') throw new Error('Verified reply did not preserve its scoped route.')
})
