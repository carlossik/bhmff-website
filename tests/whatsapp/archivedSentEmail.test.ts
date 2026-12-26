import { assertEquals } from 'jsr:@std/assert@1'
import { retrieveArchivedSentEmail } from '../../supabase/functions/_shared/archivedSentEmail.ts'

const providerId = '11111111-1111-4111-8111-111111111111'
const address = 'synthetic@example.invalid'
const subject = 'Registration confirmed'
const payload = { id: providerId, to: [address], from: 'Synthetic club <club@example.invalid>',
    subject, text: 'Original text', html: '<h1>Original brand</h1>', cc: [], bcc: [] }

Deno.test('P0 Sent recovers the exact matching provider payload without sending', async () => {
    const mock: typeof fetch = async (input, init) => {
        assertEquals(input, 'https://api.resend.com/emails/' + providerId)
        assertEquals(init?.method,'GET')
        return Response.json(payload)
    }
    assertEquals(await retrieveArchivedSentEmail('test-key',providerId,address,subject,mock),
        { sender:payload.from,subject,text:payload.text,html:payload.html })
})

Deno.test('P0 Sent refuses mismatched provider records and returns no invented copy', async () => {
    for (const result of [{ ...payload, to: ['other@example.invalid'] },
        { ...payload, subject: 'Other subject' }, { ...payload, id:'other' }, { ...payload, cc:['other@example.invalid'] },
        { ...payload, cc:{} }, { ...payload, bcc:false }, { ...payload, to:[address,address] },
        { ...payload, text:null, html:null }]) {
        assertEquals(await retrieveArchivedSentEmail('test-key',providerId,address,subject,
            async () => Response.json(result)),null)
    }
    assertEquals(await retrieveArchivedSentEmail('test-key',providerId,address,subject,
        async () => new Response(null,{status:404})),null)
})

Deno.test('CR-009 rejects malformed provider IDs without making a provider request', async () => {
    let calls = 0
    const result = await retrieveArchivedSentEmail('test-key', '-'.repeat(36), address, subject, async () => {
        calls++
        return Response.json(payload)
    })
    assertEquals(result, null)
    assertEquals(calls, 0)
})