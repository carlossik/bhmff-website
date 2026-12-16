import { allowedPilotSender, attachmentDownloadUrl, extractInboundEmail } from './handler.ts'

Deno.test('inbound routing accepts only the dedicated address and retains message references', () => {
    const message = {
        from: 'Unknown <fixture@example.invalid>',
        to: ['RECEIVE@fixture.example.invalid'],
        subject: 'A new conversation',
        text: 'Hello',
        html: '<img src="https://tracking.example.invalid/">',
        created_at: '2026-12-16T00:00:00Z',
        message_id: '<current@example.invalid>',
        headers: {
            References: '<first@example.invalid> <parent@example.invalid>',
            'In-Reply-To': '<parent@example.invalid>',
        },
    }
    if (extractInboundEmail(message, 'different@example.invalid')) throw new Error('Message reached a different mailbox.')
    const row = extractInboundEmail(message, 'receive@fixture.example.invalid')
    if (!row || row.message_id !== message.message_id || row.reference_ids.length !== 2 || row.body_text !== 'Hello') {
        throw new Error('Missing content or conversation headers.')
    }
    if (JSON.stringify(row).includes('tracking.example.invalid')) throw new Error('Raw HTML was retained.')
})

Deno.test('receiving rejects unsigned requests and accepts a signed unrelated event', async () => {
    const { Webhook } = await import('npm:svix@^1')
    const { receiveResendEmail } = await import('./handler.ts')
    const config = {
        PLATFORM_CUSTOMER_RESEND_INBOUND_ENABLED: 'true',
        PLATFORM_CUSTOMER_RESEND_INBOUND_SUBJECT_TOKEN: '0123456789abcdef0123456789abcdef',
        PLATFORM_CUSTOMER_RESEND_INBOUND_ALLOWED_SENDERS: 'fixture@example.invalid',
        PLATFORM_CUSTOMER_RESEND_INBOUND_WEBHOOK_SECRET: 'whsec_' + btoa('synthetic-test-secret-32-bytes-01'),
        PLATFORM_CUSTOMER_RESEND_INBOUND_API_KEY: 'synthetic-never-used',
        PLATFORM_CUSTOMER_RESEND_INBOUND_ADDRESS: 'test@iezoruakro.resend.app',
    }
    const original = new Map(Object.keys(config).map(key => [key, Deno.env.get(key)]))
    try {
        for (const [key, value] of Object.entries(config)) Deno.env.set(key, value)
        const payload = JSON.stringify({ type: 'email.delivered' })
        const send = (headers?: HeadersInit) => receiveResendEmail(new Request('http://localhost/?resend=inbound', {
            method: 'POST', body: payload, headers,
        }))
        if ((await send()).status !== 400) throw new Error('Unsigned webhook accepted.')
        const time = new Date()
        const signature = new Webhook(config.PLATFORM_CUSTOMER_RESEND_INBOUND_WEBHOOK_SECRET)
            .sign('fixture-event', time, payload)
        if ((await send({
            'svix-id': 'fixture-event',
            'svix-timestamp': String(Math.floor(time.getTime() / 1000)),
            'svix-signature': signature,
        })).status !== 200) throw new Error('Valid signature rejected.')
    } finally {
        for (const [key, value] of original) value === undefined ? Deno.env.delete(key) : Deno.env.set(key, value)
    }
})

Deno.test('attachments use only the documented HTTPS Resend CDN origin', () => {
    attachmentDownloadUrl('https://cdn.resend.app/synthetic.pdf?signature=synthetic')
    for (const invalid of [
        'https://cdn.resend.app.example.invalid/file.pdf',
        'http://cdn.resend.app/file.pdf',
        'https://cdn.resend.app:444/file.pdf',
        'https://person@cdn.resend.app/file.pdf',
    ]) {
        let rejected = false
        try { attachmentDownloadUrl(invalid) } catch { rejected = true }
        if (!rejected) throw new Error('Unexpected attachment URL accepted.')
    }
})

Deno.test('pilot sender allowlist matches a complete mailbox and rejects multi-address headers', () => {
    const allowed = 'fixture@example.invalid'
    if (!allowedPilotSender('Fixture <FIXTURE@example.invalid>', allowed)) throw new Error('Known sender rejected.')
    for (const sender of ['other@example.invalid', 'fixture@example.invalid.evil.invalid', 'fixture@example.invalid, other@example.invalid', 'Fixture\n<fixture@example.invalid>']) {
        if (allowedPilotSender(sender, allowed)) throw new Error('Unapproved sender accepted.')
    }
})
