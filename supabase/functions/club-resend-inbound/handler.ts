import { Webhook } from 'npm:svix@^1'
import { createAdminClient } from '../_shared/auth.ts'
import { jsonResponse } from '../_shared/http.ts'
import { extractInboundEmail } from '../platform-resend-inbound/handler.ts'

const uuid = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}'
const providerId = new RegExp('^' + uuid + '$', 'i')
const recipientAlias = new RegExp('^(club|reply)-(' + uuid + ')$')

export function managedEmailRoute(recipients: unknown, domain: string) {
    if (!domain || !Array.isArray(recipients) || recipients.length > 100) return null
    const addresses = [...new Set(recipients.filter((value): value is string => typeof value === 'string')
        .map(value => value.trim().toLowerCase()).filter(value => value.endsWith('@' + domain)))]
    if (addresses.length !== 1) return null
    const address = addresses[0]
    const match = address.slice(0, -domain.length - 1).match(recipientAlias)
    return match ? { address, key: match[2], reply: match[1] === 'reply' } : null
}

export function normaliseInboundSender(value: unknown) {
    if (typeof value !== 'string' || /[\r\n]/.test(value)) return null
    const match = value.trim().match(/^(?:[^<>]*<([^<>]+)>|([^<>]+))$/)
    const address = (match?.[1] ?? match?.[2] ?? '').trim().toLowerCase()
    return address.length <= 320 && /^[^\s@,<>]+@[^\s@,<>]+\.[^\s@,<>]+$/.test(address) ? address : null
}

const settings = () => ({
    enabled: Deno.env.get('THQ_CLUB_INBOUND_ENABLED') === 'true',
    domain: Deno.env.get('THQ_CLUB_INBOUND_DOMAIN')?.trim().toLowerCase() ?? '',
    secret: Deno.env.get('THQ_CLUB_INBOUND_WEBHOOK_SECRET')?.trim() ?? '',
    apiKey: Deno.env.get('THQ_CLUB_INBOUND_RESEND_API_KEY')?.trim() ?? '',
})

export async function receiveClubEmail(
    request: Request,
    config = settings(),
    fetcher = fetch,
    makeAdmin = createAdminClient,
) {
    if (request.method !== 'POST') return jsonResponse({ error: 'Method not allowed.' }, 405)
    if (!config.enabled || !config.secret || !config.apiKey ||
        !/^[a-z0-9.-]+\.(?:tournamenthq\.co\.uk|resend\.app)$/.test(config.domain)) {
        return jsonResponse({ error: 'Receiving is unavailable.' }, 503)
    }
    if (!request.body) return jsonResponse({ error: 'Missing webhook body.' }, 400)
    const reader = request.body.getReader()
    const buffer = new Uint8Array(64000)
    let length = 0
    try {
        while (true) {
            const { done, value } = await reader.read()
            if (done) break
            if (length + value.length > buffer.length) return jsonResponse({ error: 'Webhook is too large.' }, 413)
            buffer.set(value, length)
            length += value.length
        }
    } finally {
        await reader.cancel().catch(() => {})
        reader.releaseLock()
    }
    let event: { type?: string; data?: { email_id?: string; to?: unknown } }
    try {
        const raw = new TextDecoder().decode(buffer.subarray(0, length))
        event = new Webhook(config.secret).verify(raw, Object.fromEntries(request.headers)) as typeof event
    } catch {
        return jsonResponse({ error: 'Invalid webhook signature.' }, 400)
    }
    if (event?.type !== 'email.received') return jsonResponse({ ok: true, outcome: 'ignored_event' })
    const route = managedEmailRoute(event.data?.to, config.domain)
    if (!route) return jsonResponse({ ok: true, outcome: 'filtered_recipient' })
    const id = event.data?.email_id
    if (!id || !providerId.test(id)) return jsonResponse({ error: 'Invalid email identifier.' }, 400)

    try {
        const result = await fetcher('https://api.resend.com/emails/receiving/' + id, {
            headers: { Authorization: 'Bearer ' + config.apiKey },
            signal: AbortSignal.timeout(10000), redirect: 'error',
        })
        if (!result.ok) throw new Error('Message retrieval failed.')
        const input = await result.json()
        if (input.id !== id) throw new Error('Message ID mismatch.')
        const fetchedRoute = managedEmailRoute(input.to, config.domain)
        const sender = normaliseInboundSender(input.from)
        const message = extractInboundEmail(input, route.address)
        if (!sender || !message || fetchedRoute?.address !== route.address) {
            return jsonResponse({ ok: true, outcome: 'filtered_retrieved_message' })
        }
        const { data, error } = await makeAdmin().rpc('ingest_club_email', {
            p_provider_id: id, p_route_key: route.key, p_domain: config.domain, p_is_reply: route.reply, p_sender: sender,
            p_subject: message.subject, p_body: message.body_text, p_received_at: message.received_at,
            p_message_id: message.message_id, p_references: message.reference_ids,
            p_attachment_count: Array.isArray(input.attachments) ? Math.min(input.attachments.length, 100) : 0,
        })
        if (error) throw error
        return jsonResponse({ ok: true, outcome: data })
    } catch {
        return jsonResponse({ error: 'Email could not be recorded.', outcome: 'processing_failed' }, 503)
    }
}
