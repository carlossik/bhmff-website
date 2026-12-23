import { prepareSupportRecovery, supportRecoverySql } from './prepare-gmail-recovery.ts'
import { sendWithProvider } from '../../supabase/functions/_shared/communicationsProviders.ts'

Deno.test('Gmail original preserves RFC references, addresses, timestamp and decoded body', async () => {
    const original = [
        'From: Fixture <fixture@example.invalid>',
        'To: TournamentHQ <support@tournamenthq.co.uk>',
        'Cc: archive@example.invalid',
        'Reply-To: fixture-reply@example.invalid',
        'Subject: Re: Synthetic support thread',
        'Date: Tue, 22 Dec 2026 22:42:00 +0000',
        'Message-ID: <reply@example.invalid>',
        'References: <initial@example.invalid>',
        'In-Reply-To: <initial@example.invalid>',
        'Content-Type: text/plain; charset=UTF-8',
        'Content-Transfer-Encoding: quoted-printable',
        '', 'Original body =E2=9C=93', '',
    ].join('\r\n')
    const row = await prepareSupportRecovery(new TextEncoder().encode(original))
    if (row.sender !== 'fixture@example.invalid' || row.received_at !== '2026-12-22T22:42:00.000Z' ||
        row.message_id !== '<reply@example.invalid>' || row.reference_ids[0] !== '<initial@example.invalid>' ||
        row.cc[0] !== 'archive@example.invalid' || row.reply_to[0] !== 'fixture-reply@example.invalid' ||
        row.body_text?.trim() !== 'Original body ✓') throw new Error('Original message metadata or body changed.')
    if (!supportRecoverySql(row).includes('on conflict (message_id) where support_mailbox')) throw new Error('Recovery lacks RFC idempotency.')
    let rejected = false
    try {
        await prepareSupportRecovery(new TextEncoder().encode(original.replace('support@tournamenthq.co.uk','other@example.invalid')))
    } catch { rejected = true }
    if (!rejected) throw new Error('Recovery accepted an unrelated mailbox.')
})

Deno.test('platform support replies carry the original reference and use the existing Resend transport', async () => {
    const keys = ['PLATFORM_CUSTOMER_RESEND_API_KEY','PLATFORM_CUSTOMER_FROM_EMAIL'] as const
    const previous = keys.map(key => Deno.env.get(key))
    const fetchBefore = globalThis.fetch
    let requests = 0
    try {
        Deno.env.set(keys[0], 'synthetic-resend-key')
        Deno.env.set(keys[1], 'support@tournamenthq.co.uk')
        globalThis.fetch = async (url, init) => {
            requests++
            if (String(url) !== 'https://api.resend.com/emails') throw new Error('Unexpected provider request')
            const body = JSON.parse(String(init?.body))
            if (body.reply_to !== 'support@tournamenthq.co.uk' || body.headers['In-Reply-To'] !== '<reply@example.invalid>' ||
                body.headers.References !== '<initial@example.invalid> <reply@example.invalid>' ||
                new Headers(init?.headers).get('Idempotency-Key') !== 'platform-customer/synthetic-message') {
                throw new Error('Reply did not retain references, routing and idempotency')
            }
            return Response.json({ id: 'simulated-provider-ack' })
        }
        const result = await sendWithProvider({
            channel:'email', email:'fixture-reply@example.invalid', phone:null, recipientName:'Fixture',
            subject:'Re: Synthetic support thread', body:'Synthetic reply', senderName:'TournamentHQ',
            replyToEmail:'support@tournamenthq.co.uk', providerTemplateRef:null, variables:{},
            platform:{ messageId:'synthetic-message', threadHeaders:{ 'In-Reply-To':'<reply@example.invalid>',
                References:'<initial@example.invalid> <reply@example.invalid>' } },
        })
        if (requests !== 1 || result.providerMessageId !== 'simulated-provider-ack') throw new Error('Unexpected simulated result')
    } finally {
        globalThis.fetch = fetchBefore
        keys.forEach((key,index) => previous[index] === undefined ? Deno.env.delete(key) : Deno.env.set(key, previous[index]))
    }
})
