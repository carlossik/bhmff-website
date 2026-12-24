import { hasInternationalTelephoneShape } from '../_shared/internationalTelephone.ts'
import { Webhook } from 'npm:svix@^1'
import { createAdminClient } from '../_shared/auth.ts'
import { buildWhatsAppTemplate, listMetaUtilityTemplates, sendMetaWhatsApp, templateFields } from '../_shared/clubWhatsApp.ts'
import { HttpError, jsonResponse } from '../_shared/http.ts'
import { sendWithProvider, type ProviderChannel } from '../_shared/communicationsProviders.ts'

type Document = { filename: string; content: string }
type Message = {
    id: string; channel: ProviderChannel; recipient: string; subject: string; body: string;
    cc: string[]; bcc?: string[]; documents: Document[]; provider_template: string | null; whatsapp_reply?: boolean;
}

const prefix = 'PLATFORM_CUSTOMER_'
export const config = (name: string) => Deno.env.get(prefix + name)?.trim() || ''
export const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i
const encoder = new TextEncoder()

export function availableChannels() {
    const twilio = config('SMS_PROVIDER') === 'twilio' && config('TWILIO_ACCOUNT_SID') && config('TWILIO_AUTH_TOKEN') && canonicalUrl()
    return {
        email: Boolean(config('RESEND_API_KEY') && config('FROM_EMAIL')),
        sms: Boolean(twilio && (config('TWILIO_SMS_FROM') || config('TWILIO_MESSAGING_SERVICE_SID'))),
        whatsapp: Boolean(metaSender()),
    }
}

function canonicalUrl() {
    try {
        const url = new URL(config('PUBLIC_FUNCTION_URL'))
        if (url.protocol !== 'https:' || url.search || url.hash || url.username || url.password) return ''
        return url.href
    } catch { return '' }
}

function metaSender() {
    const waba = config('META_WABA_ID')
    const phone = config('META_PHONE_NUMBER_ID')
    const token = config('META_ACCESS_TOKEN')
    return /^\d+$/.test(waba) && /^\d+$/.test(phone) && token ? { waba, phone, token } : null
}

const platformTemplates = new Map([
    ['thq_customer_welcome', false],
    ['thq_document_delivery', true],
    ['thq_information_request', false],
    ['thq_support_update', false],
    ['thq_onboarding_update', false],
    ['thq_demo_confirmation', false],
])

export async function approvedTemplates() {
    const sender = metaSender()
    if (!sender) return []
    const templates = await listMetaUtilityTemplates(sender.waba, sender.token, true)
    // The onboarding composer supports one recipient-name variable and an optional document header.
    return templates.flatMap(template => {
        const document = template.components.some(component => component.type === 'HEADER' && component.format === 'DOCUMENT')
        if (platformTemplates.get(template.name) !== document || templateFields(template).some(field =>
            field.key !== 'body:1' && field.key !== 'body:name')) return []
        return [{ key: template.name + ':' + template.language, template, document }]
    })
}

export async function resolveWhatsAppTemplate(ref: string | null, hasDocument: boolean) {
    const template = (await approvedTemplates()).find(item => item.key === ref && item.document === hasDocument)
    if (!template) throw new HttpError(400, 'Choose an approved WhatsApp template matching the requested document option.')
    return template.template
}

async function hmac(algorithm: string, secret: string, message: string) {
    const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: algorithm }, false, ['sign'])
    return new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(message)))
}

function equal(left: string, right: string) {
    if (left.length !== right.length) return false
    let mismatch = 0
    for (let i = 0; i < left.length; i++) mismatch |= left.charCodeAt(i) ^ right.charCodeAt(i)
    return mismatch === 0
}

export function validScheduleKey(supplied: string | null) {
    const expected = config('SCHEDULER_KEY')
    return expected.length >= 32 && supplied !== null && equal(expected, supplied)
}

export async function handleResend(request: Request) {
    const secret = config('RESEND_WEBHOOK_SECRET')
    if (!secret) return jsonResponse({ error: 'Webhook unavailable.' }, 503)
    const raw = await request.text()
    if (raw.length > 32000) return jsonResponse({ error: 'Webhook is too large.' }, 413)
    let event
    try {
        event = new Webhook(secret).verify(raw, Object.fromEntries(request.headers)) as {
            type: string; created_at: string; data?: { email_id?: string; tags?: Record<string, string> };
        }
    } catch { return jsonResponse({ error: 'Invalid webhook signature.' }, 400) }
    const id = event?.data?.tags?.platform_customer_message ?? ''
    const providerId = event?.data?.email_id
    const statuses = new Map([
        ['email.sent','sent'], ['email.delivered','delivered'], ['email.bounced','bounced'],
        ['email.failed','failed'], ['email.suppressed','failed'],
    ])
    const state = statuses.get(event?.type)
    if (!uuid.test(id) || typeof providerId !== 'string' || (!state && event?.type !== 'email.complained')) return jsonResponse({ ok: true })
    if (!Number.isFinite(Date.parse(event.created_at))) return jsonResponse({ error: 'Invalid event timestamp.' }, 400)
    const admin = createAdminClient()
    if (event.type === 'email.complained') {
        const { error } = await admin.rpc('record_platform_customer_complaint', { p_message: id, p_provider_id: providerId })
        return error ? jsonResponse({ error: 'Complaint update failed.' }, 500) : jsonResponse({ ok: true })
    }
    const { error } = await admin.rpc('record_platform_customer_delivery', {
        p_provider_id: providerId, p_status: state, p_event_at: event.created_at, p_message_id: id, p_provider: 'resend',
    })
    return error ? jsonResponse({ error: 'Delivery update failed.' }, 500) : jsonResponse({ ok: true })
}

async function documentToken(secret: string, id: string, expiry: number) {
    return Array.from(await hmac('SHA-256', secret, id + ':' + expiry),
        byte => byte.toString(16).padStart(2, '0')).join('')
}

async function documentLink(id: string) {
    const base = canonicalUrl()
    const secret = config('DOCUMENT_SIGNING_KEY')
    if (!base || secret.length < 32) throw new HttpError(503, 'Secure document links are unavailable.')
    const expires = Math.floor(Date.now() / 1000) + 72 * 3600
    const url = new URL(base)
    url.search = new URLSearchParams({ document: id, expires: String(expires), signature: await documentToken(secret, id, expires) }).toString()
    return url.href
}

export async function downloadDocument(request: Request) {
    const url = new URL(request.url)
    const id = url.searchParams.get('document') ?? ''
    const expiry = Number(url.searchParams.get('expires'))
    const signature = url.searchParams.get('signature') ?? ''
    const secret = config('DOCUMENT_SIGNING_KEY')
    const missing = () => new Response('Document unavailable.', { status: 404, headers: { 'Cache-Control': 'no-store' } })
    if (secret.length < 32 || !uuid.test(id) || !Number.isSafeInteger(expiry) || expiry <= Date.now() / 1000 ||
        !equal(signature, await documentToken(secret, id, expiry))) return missing()

    const admin = createAdminClient()
    const { data } = await admin.from('platform_customer_messages')
        .select('channel,documents,status,platform_customer_contacts(sms_allowed,whatsapp_allowed)')
        .eq('id', id).maybeSingle()
    if (!data || ['draft', 'scheduled', 'cancelled', 'failed', 'bounced'].includes(data.status)) return missing()
    const preferences = data.platform_customer_contacts as unknown as { sms_allowed: boolean; whatsapp_allowed: boolean }
    if (!preferences || !(data.channel === 'sms' ? preferences.sms_allowed : data.channel === 'whatsapp' && preferences.whatsapp_allowed)) return missing()
    const document = (data.documents as Document[])[0]
    if (!document) return missing()
    const contentType = document.filename.toLowerCase().endsWith('.pdf') ? 'application/pdf'
        : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    const bytes = Uint8Array.from(atob(document.content), byte => byte.charCodeAt(0))
    return new Response(request.method === 'HEAD' ? null : bytes, {
        headers: {
            'Content-Type': contentType,
            'Content-Length': String(bytes.byteLength),
            'Content-Disposition': "attachment; filename*=UTF-8''" + encodeURIComponent(document.filename).replace(/'/g, '%27'),
            'Cache-Control': 'private, no-store',
            'X-Content-Type-Options': 'nosniff',
            'Referrer-Policy': 'no-referrer',
        },
    })
}

export async function deliver(record: Message, name: string, preparedTemplate?: Awaited<ReturnType<typeof resolveWhatsAppTemplate>>,
    threadHeaders?: { 'In-Reply-To': string; References: string }, supportReply = false) {
    const { id, channel } = record
    const callback = canonicalUrl() ? new URL(canonicalUrl()) : null
    if (callback) callback.search = new URLSearchParams({ twilio: 'status', message: id }).toString()
    const link = channel !== 'email' && record.documents.length ? await documentLink(id) : null
    if (channel === 'whatsapp') {
        const sender = metaSender()
        if (!sender) throw new HttpError(503, 'Platform WhatsApp is unavailable.')
        if (record.whatsapp_reply) {
            return sendMetaWhatsApp(sender.phone, sender.token, {
                messaging_product: 'whatsapp', to: record.recipient.slice(1), type: 'text',
                text: { body: record.body, preview_url: false }, biz_opaque_callback_data: 'platform:' + id,
            })
        }
        if (!preparedTemplate) throw new HttpError(503, 'Platform WhatsApp is unavailable.')
        const values = Object.fromEntries(templateFields(preparedTemplate).map(field => [field.key, name.replace(/\s+/g,' ')]))
        const template = buildWhatsAppTemplate(preparedTemplate, values)
        if (link) template.components.unshift({
            type: 'header', parameters: [{ type: 'document', document: { link, filename: record.documents[0].filename } }],
        } as unknown as typeof template.components[number])
        return sendMetaWhatsApp(sender.phone, sender.token, {
            messaging_product: 'whatsapp', to: record.recipient.slice(1), type: 'template',
            template, biz_opaque_callback_data: 'platform:' + id,
        })
    }
    const body = channel === 'sms'
        ? [record.body, link, 'TournamentHQ. Reply STOP to opt out.'].filter(Boolean).join('\n')
        : record.body + '\n\nTournamentHQ'
    return sendWithProvider({
        channel, recipientName: name, email: channel === 'email' ? record.recipient : null,
        phone: channel === 'email' ? null : record.recipient, subject: record.subject,
        body, senderName: 'TournamentHQ', replyToEmail: supportReply ? 'support@tournamenthq.co.uk' : config('REPLY_TO') || null,
        providerTemplateRef: null, variables: {},
        platform: {
            messageId: id, threadHeaders, cc: channel === 'email' ? record.cc : undefined, bcc: channel === 'email' ? record.bcc : undefined,
            attachments: channel === 'email' ? record.documents : undefined,
            statusCallback: channel !== 'email' ? callback?.href : undefined,
        },
    })
}

export async function handleTwilio(request: Request) {
    const supplied = new URL(request.url)
    const mode = supplied.searchParams.get('twilio')
    const id = supplied.searchParams.get('message') ?? ''
    const secret = config('TWILIO_AUTH_TOKEN')
    if (!secret || !canonicalUrl() || (mode !== 'inbound' && mode !== 'status') ||
        (mode === 'status' && !uuid.test(id)) || !request.headers.get('content-type')?.startsWith('application/x-www-form-urlencoded')) {
        return jsonResponse({ error: 'Invalid webhook request.' }, 400)
    }
    const signature = request.headers.get('X-Twilio-Signature')
    if (!signature) return jsonResponse({ error: 'Invalid webhook signature.' }, 403)
    const raw = await request.text()
    if (raw.length > 20000) return jsonResponse({ error: 'Webhook is too large.' }, 413)
    const params = new URLSearchParams(raw)
    const keys = [...params.keys()].sort()
    if (keys.length !== new Set(keys).size) return jsonResponse({ error: 'Invalid webhook parameters.' }, 400)
    const canonical = new URL(canonicalUrl())
    canonical.search = mode === 'status' ? new URLSearchParams({ twilio: mode, message: id }).toString() : 'twilio=inbound'
    const signed = canonical.href + keys.map(key => key + params.get(key)).join('')
    const expected = btoa(String.fromCharCode(...await hmac('SHA-1', secret, signed)))
    if (!equal(signature, expected) || params.get('AccountSid') !== config('TWILIO_ACCOUNT_SID')) {
        return jsonResponse({ error: 'Invalid webhook signature.' }, 403)
    }
    const providerId = params.get('MessageSid') ?? ''
    if (!/^(SM|MM)[0-9a-f]{32}$/i.test(providerId)) return jsonResponse({ error: 'Invalid message identifier.' }, 400)

    const admin = createAdminClient()
    if (mode === 'status') {
        const providerState = params.get('MessageStatus')
        const status = providerState === 'undelivered' ? 'bounced' : providerState
        if (status && ['sent', 'delivered', 'bounced', 'failed'].includes(status)) {
            const { error } = await admin.rpc('record_platform_customer_delivery', {
                p_provider_id: providerId, p_status: status, p_event_at: new Date().toISOString(),
                p_message_id: id, p_provider: 'twilio',
            })
            if (error) return jsonResponse({ error: 'Delivery update failed.' }, 500)
        }
        return jsonResponse({ ok: true })
    }
    const from = params.get('From') ?? ''
    if (!hasInternationalTelephoneShape(from)) return jsonResponse({ ok: true })
    const body = (params.get('Body') ?? '').slice(0, 4000)
    const stop = params.get('OptOutType') === 'STOP' || /^(stop|stopall|unsubscribe|cancel|end|quit|revoke|optout)$/i.test(body.trim())
    const { error } = await admin.rpc('record_platform_customer_reply', {
        p_provider_id: providerId, p_channel: 'sms', p_phone: from, p_body: body, p_stop: stop,
    })
    return error ? jsonResponse({ error: 'Reply could not be recorded.' }, 500) : new Response('<Response/>', {
        headers: { 'Content-Type': 'text/xml' },
    })
}
