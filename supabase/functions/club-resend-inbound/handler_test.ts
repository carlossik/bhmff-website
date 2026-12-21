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