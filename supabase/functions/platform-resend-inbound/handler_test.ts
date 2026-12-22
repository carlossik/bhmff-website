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

Deno.test('signed inbound distinguishes filters, ingestion, replay, and retrieval failure', async () => {
    const { Webhook } = await import('npm:svix@^1')
    const { receiveResendEmail, testMailbox } = await import('./handler.ts')
    const token = '0123456789abcdef0123456789abcdef'
    const secret = 'whsec_' + btoa('synthetic-test-secret-32-bytes-01')
    const pdfA = new TextEncoder().encode('%PDF-1.4\nSynthetic approved fixture')
    const pdfB = new TextEncoder().encode('%PDF-1.4\nSynthetic rejected fixture')
    const digest = await crypto.subtle.digest('SHA-256', pdfA)
    const approved = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
    const config = {
        PLATFORM_CUSTOMER_RESEND_INBOUND_PDF_SHA256: approved,
        PLATFORM_CUSTOMER_RESEND_INBOUND_ENABLED: 'true',
        PLATFORM_CUSTOMER_RESEND_INBOUND_SUBJECT_TOKEN: token,
        PLATFORM_CUSTOMER_RESEND_INBOUND_ALLOWED_SENDERS: 'fixture@example.invalid',
        PLATFORM_CUSTOMER_RESEND_INBOUND_WEBHOOK_SECRET: secret,
        PLATFORM_CUSTOMER_RESEND_INBOUND_API_KEY: 'synthetic-never-used',
        PLATFORM_CUSTOMER_RESEND_INBOUND_ADDRESS: testMailbox,
    }
    const original = new Map(Object.keys(config).map(key => [key, Deno.env.get(key)]))
    const originalFetch = globalThis.fetch
    const id = '15000000-0000-4000-8000-000000000001'
    const nextId = '15000000-0000-4000-8000-000000000002'
    const attachmentA = { id: '15000000-0000-4000-8000-000000000003', filename: 'approved.pdf', content_type: 'application/pdf', size: pdfA.length }
    const attachmentB = { id: '15000000-0000-4000-8000-000000000004', filename: 'rejected.pdf', content_type: 'application/pdf', size: pdfB.length }
    const email = {
        id,
        email_id: id,
        to: [testMailbox],
        from: 'Fixture <fixture@example.invalid>',
        subject: '[THQ pilot ' + token + '] Synthetic message',
        created_at: new Date().toISOString(),
        text: 'Synthetic body',
        attachments: [attachmentA, attachmentB],
    }
    let persisted = false
    let inserts = 0
    let retrievals = 0
    try {
        for (const [key, value] of Object.entries(config)) Deno.env.set(key, value)
        globalThis.fetch = async request => {
            const url = new URL(request instanceof Request ? request.url : request)
            if (url.origin === 'https://cdn.resend.app') {
                return new Response(url.pathname.endsWith(attachmentA.id) ? pdfA : pdfB)
            }
            if (url.origin !== 'https://api.resend.com') throw new Error('Unexpected synthetic request.')
            retrievals++
            if (url.pathname.endsWith(nextId)) return new Response(null, { status: 429 })
            const attachment = [attachmentA, attachmentB].find(item => url.pathname.endsWith('/attachments/' + item.id))
            if (attachment) return Response.json({ ...attachment, download_url: 'https://cdn.resend.app/synthetic/' + attachment.id })
            return Response.json(email)
        }
        const makeAdmin = () => ({
            from: (table: string) => {
                if (table !== 'platform_inbound_email') throw new Error('Unexpected table.')
                return {
                    select: () => ({
                        eq: (_column: string, key: string) => ({
                            maybeSingle: () => Promise.resolve({ data: persisted && key === id ? { provider_id: id } : null }),
                        }),
                    }),
                    upsert: (row: { subject: string; body_text: string; attachments: { filename: string; content: string }[]; skipped_attachments: number }) => {
                        inserts++
                        if (row.subject !== 'Synthetic message' || row.body_text !== 'Synthetic body') throw new Error('Unexpected stored content.')
                        if (row.attachments.length !== 1 || row.attachments[0]?.filename !== 'approved.pdf' ||
                            atob(row.attachments[0].content) !== new TextDecoder().decode(pdfA) || row.skipped_attachments !== 1) {
                            throw new Error('PDF digest filtering or persistence failed.')
                        }
                        persisted = true
                        return { select: () => ({ maybeSingle: () => Promise.resolve({ data: { provider_id: id } }) }) }
                    },
                }
            },
        } as unknown as ReturnType<NonNullable<Parameters<typeof receiveResendEmail>[1]>>)
        const send = async (data: Record<string, unknown>, expected: string, status = 200) => {
            const payload = JSON.stringify({ type: 'email.received', data })
            const time = new Date()
            const headers = {
                'svix-id': 'synthetic-event',
                'svix-timestamp': String(Math.floor(time.getTime() / 1000)),
                'svix-signature': new Webhook(secret).sign('synthetic-event', time, payload),
            }
            const response = await receiveResendEmail(new Request('http://localhost/', { method: 'POST', body: payload, headers }), makeAdmin)
            const result = await response.json()
            if (response.status !== status || result.outcome !== expected) throw new Error('Unexpected outcome ' + JSON.stringify(result))
        }
        await send({ ...email, from: 'other@example.invalid' }, 'filtered_sender')
        await send({ ...email, subject: token + ' bare value' }, 'filtered_subject')
        await send({ ...email, to: ['other@example.invalid'] }, 'filtered_recipient')
        if (retrievals) throw new Error('Filtered event reached the provider.')
        await send(email, 'ingested')
        await send(email, 'duplicate')
        await send({ ...email, email_id: nextId }, 'processing_failed', 503)
        if (inserts !== 1) throw new Error('Duplicate row persisted.')
    } finally {
        globalThis.fetch = originalFetch
        for (const [key, value] of original) value === undefined ? Deno.env.delete(key) : Deno.env.set(key, value)
    }
})

Deno.test('support mode receives unsolicited mail and replies without allowing other mailboxes', async () => {
    const { Webhook } = await import('npm:svix@^1')
    const { receiveResendEmail, supportMailbox, testMailbox } = await import('./handler.ts')
    const secret = 'whsec_' + btoa('synthetic-support-key-never-live')
    const forwarding = 'support-fixture@example.invalid'
    const config = {
        PLATFORM_CUSTOMER_RESEND_INBOUND_MODE: 'support',
        PLATFORM_CUSTOMER_RESEND_INBOUND_ADDRESS: supportMailbox,
        PLATFORM_CUSTOMER_RESEND_INBOUND_FORWARD_ADDRESS: forwarding,
        PLATFORM_CUSTOMER_RESEND_INBOUND_ENABLED: 'true',
        PLATFORM_CUSTOMER_RESEND_INBOUND_WEBHOOK_SECRET: secret,
        PLATFORM_CUSTOMER_RESEND_INBOUND_API_KEY: 'synthetic-never-live',
    }
    const original = new Map(Object.keys(config).map(key => [key, Deno.env.get(key)]))
    const originalFetch = globalThis.fetch
    const id = '15000000-0000-4000-8000-000000000007'
    const message = {
        id, email_id: id, from: 'New sender <sender@example.invalid>', to: [supportMailbox],
        subject: 'Re: Business enquiry', text: 'Synthetic reply',
        created_at: '2026-12-22T22:00:00.000Z', message_id: '<reply@example.invalid>',
        headers: { 'In-Reply-To': '<enquiry@example.invalid>' },
    }
    let row: Record<string, unknown> | undefined
    let retrievals = 0
    let retrieved = message
    const makeAdmin = () => ({
        from(table: string) {
            if (table !== 'platform_inbound_email') throw new Error('Unexpected inbox table')
            return {
                select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: row }) }) }),
                upsert: (value: Record<string, unknown>) => {
                    row = value
                    return { select: () => ({ maybeSingle: async () => ({ data: { provider_id: id } }) }) }
                },
            }
        },
    } as unknown as ReturnType<NonNullable<Parameters<typeof receiveResendEmail>[1]>>)
    async function post(to: string[], expected: string) {
        const body = JSON.stringify({ type: 'email.received', data: { ...message, to } })
        const stamp = new Date()
        const headers = {
            'svix-id': 'support-fixture',
            'svix-timestamp': String(Math.floor(stamp.getTime() / 1000)),
            'svix-signature': new Webhook(secret).sign('support-fixture', stamp, body),
        }
        const response = await receiveResendEmail(new Request('http://localhost/', { method: 'POST', headers, body }), makeAdmin)
        if (response.status !== 200 || (await response.json()).outcome !== expected) throw new Error('Unexpected support outcome: ' + expected)
    }
    try {
        for (const [key, value] of Object.entries(config)) Deno.env.set(key, value)
        globalThis.fetch = async request => {
            if (String(request) !== 'https://api.resend.com/emails/receiving/' + id) throw new Error('Unexpected retrieval')
            retrievals++
            return Response.json(retrieved)
        }
        await post([testMailbox], 'filtered_recipient')
        await post(['another-club@example.invalid'], 'filtered_recipient')
        if (retrievals !== 0) throw new Error('Unrelated recipient was retrieved')
        retrieved = { ...message, to: ['another-club@example.invalid'] }
        await post([forwarding], 'filtered_retrieved_message')
        retrieved = message
        await post([forwarding], 'ingested')
        if (row?.subject !== message.subject || row?.received_at !== message.created_at ||
            row?.message_id !== message.message_id || JSON.stringify(row?.reference_ids) !== '["<enquiry@example.invalid>"]') {
            throw new Error('Original subject, timestamp or conversation headers were changed')
        }
        await post([supportMailbox], 'duplicate')
    } finally {
        globalThis.fetch = originalFetch
        for (const [key, value] of original) value === undefined ? Deno.env.delete(key) : Deno.env.set(key, value)
    }
})
