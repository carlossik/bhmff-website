import { assertEquals, assertRejects } from 'jsr:@std/assert@1'
import { sendWithProvider } from '../../supabase/functions/_shared/communicationsProviders.ts'
import { registrationInvitationMessage } from '../../supabase/functions/_shared/registrationInvitation.ts'

Deno.test('club Resend transports ordinary Email and a reviewed registration invitation', async () => {
    const settings = {
        THQ_EMAIL_PROVIDER: 'resend',
        THQ_EMAIL_DRY_RUN: 'false',
        RESEND_API_KEY: 'fixture-only',
        THQ_EMAIL_FROM: 'club@example.invalid',
    }
    const original = Object.keys(settings).map(key => [key, Deno.env.get(key)] as const)
    const realFetch = globalThis.fetch
    const captured: Array<{ payload: Record<string, unknown>; key: string | null }> = []
    let reject = false
    globalThis.fetch = async (url, init) => {
        assertEquals(String(url), 'https://api.resend.com/emails')
        captured.push({ payload: JSON.parse(String(init?.body)), key: new Headers(init?.headers).get('Idempotency-Key') })
        if (reject) return Response.json({ name: 'validation_error', message: 'Synthetic provider rejection' }, { status: 422 })
        return Response.json({ id: 'synthetic-provider-id' })
    }
    try {
        for (const [key, value] of Object.entries(settings)) Deno.env.set(key, value)
        const request = {
            channel: 'email' as const, recipientName: 'Synthetic Recipient', email: 'recipient@example.invalid',
            phone: null, senderName: 'Synthetic Academy FC', replyToEmail: 'office@example.invalid',
            providerTemplateRef: null, variables: {}, subject: 'Club update', body: 'Synthetic ordinary message',
        }
        const delivered = await sendWithProvider(request)
        assertEquals(delivered.status, 'accepted')
        assertEquals(delivered.providerMessageId, 'synthetic-provider-id')
        assertEquals(captured[0].payload.from, 'Synthetic Academy FC <club@example.invalid>')
        assertEquals(captured[0].payload.reply_to, request.replyToEmail)
        assertEquals(captured[0].payload.text, request.body)
        assertEquals(captured[0].payload.to, [request.email])
        const invitation = registrationInvitationMessage({
            club: request.senderName, team: 'Synthetic Team', season: '2026/27',
            url: 'https://example.invalid/r/synthetic', individual: true,
        })
        const key = 'registration-invitation/synthetic-delivery'
        await sendWithProvider({
            ...request, subject: invitation.subject, body: invitation.text,
            emailPresentation: { html: invitation.html }, idempotencyKey: key,
        })
        assertEquals(captured[1].key, key)
        assertEquals(captured[1].payload.html, invitation.html)
        assertEquals(captured[1].payload.text, invitation.text)
        reject = true
        await assertRejects(() => sendWithProvider(request), Error, 'Synthetic provider rejection')
    } finally {
        globalThis.fetch = realFetch
        for (const [key, value] of original) {
            if (value === undefined) Deno.env.delete(key)
            else Deno.env.set(key, value)
        }
    }
})
