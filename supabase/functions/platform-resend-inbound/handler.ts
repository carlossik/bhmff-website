import { encodeBase64 } from 'jsr:@std/encoding/base64'
import { Webhook } from 'npm:svix@^1'
import { createAdminClient } from '../_shared/auth.ts'
import { jsonResponse } from '../_shared/http.ts'

const setting = (key: string) => Deno.env.get('PLATFORM_CUSTOMER_RESEND_INBOUND_' + key)?.trim() ?? ''
export const testMailbox = 'test@iezoruakro.resend.app'
export const supportMailbox = 'support@tournamenthq.co.uk'
const providerIdPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

function parseMailbox(value: unknown): string {
    if (typeof value !== 'string' || /[\r\n]/.test(value)) return ''
    const match = value.trim().match(/^(?:[^<>]*<([^<>]+)>|([^<>]+))$/)
    const mailbox = (match?.[1] ?? match?.[2] ?? '').trim().toLowerCase()
    return /^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/.test(mailbox) ? mailbox : ''
}

export function allowedPilotSender(value: unknown, allowed: string): boolean {
    const mailbox = parseMailbox(value)
    return Boolean(mailbox && allowed.split(',').some(entry => entry.trim().toLowerCase() === mailbox))
}

function intendedRecipient(recipients: unknown, mailboxes: string[]): string | null {
    if (!Array.isArray(recipients)) return null
    return mailboxes.find(mailbox => recipients.some(value => parseMailbox(value) === mailbox)) ?? null
}

function headerIds(input: unknown): string[] {
    if (typeof input !== 'string') return []
    return [...input.slice(0, 8192).matchAll(/<[^<>\s]{1,254}>/g)].slice(-30).map(match => match[0])
}

export function extractInboundEmail(input: Record<string, unknown>, inbox: string) {
    const recipients = Array.isArray(input.to) ? input.to.filter((value): value is string => typeof value === 'string') : []
    const copies = Array.isArray(input.cc) ? input.cc.filter((value): value is string => typeof value === 'string') : []
    if (!intendedRecipient([...recipients,...copies], [inbox.toLowerCase()])) return null
    if (typeof input.from !== 'string' || !input.from.trim() || typeof input.created_at !== 'string' ||
        !Number.isFinite(Date.parse(input.created_at))) throw new Error('Malformed received email.')
    const headers = input.headers && typeof input.headers === 'object'
        ? new Map(Object.entries(input.headers).map(([key, value]) => [key.toLowerCase(), value])) : new Map()
    return {
        message_id: headerIds(input.message_id ?? headers.get('message-id'))[0] ?? null,
        reference_ids: [...new Set([...headerIds(headers.get('references')), ...headerIds(headers.get('in-reply-to'))])],
        sender: input.from.slice(0, 320),
        recipients: recipients.slice(0, 50).map(value => value.slice(0, 320)),
        cc: copies.slice(0, 50).map(value => value.slice(0, 320)),
        reply_to: Array.isArray(input.reply_to) ? input.reply_to.filter(value => typeof value === 'string').slice(0, 20).map(value => value.slice(0, 320)) : [],
        subject: typeof input.subject === 'string' ? input.subject.slice(0, 500) : '',
        body_text: typeof input.text === 'string' ? input.text.slice(0, 100000) : null,
        received_at: new Date(input.created_at).toISOString(),
    }
}

const maxBytes = 2 * 1024 * 1024

export function attachmentDownloadUrl(value: unknown): URL {
    if (typeof value !== 'string') throw new Error('Missing attachment URL.')
    const url = new URL(value)
    if (url.origin !== 'https://cdn.resend.app' || url.username || url.password || url.hash) {
        throw new Error('Unexpected attachment origin.')
    }
    return url
}

async function readCapped(response: Response, limit: number) {
    if (!response.body || !response.ok) throw new Error('Attachment download failed.')
    const reader = response.body.getReader()
    const bytes = new Uint8Array(limit)
    let size = 0
    try {
        while (true) {
            const next = await reader.read()
            if (next.done) return bytes.subarray(0, size)
            if (size + next.value.length > limit) throw new Error('Attachment exceeds declared size.')
            bytes.set(next.value, size)
            size += next.value.length
        }
    } finally {
        await reader.cancel().catch(() => {})
        reader.releaseLock()
    }
}

async function retrieveAttachments(input: unknown, endpoint: string, apiKey: string, pdfHashes: string) {
    const files = []
    const allowed = new Set(pdfHashes.toLowerCase().split(',').map(hash => hash.trim()).filter(hash => /^[0-9a-f]{64}$/.test(hash)))
    let skipped = 0
    for (const item of Array.isArray(input) ? input : []) {
        if (!allowed.size || files.length === 2 || !item || typeof item.id !== 'string' || !providerIdPattern.test(item.id) ||
            item.content_type !== 'application/pdf' || typeof item.filename !== 'string' || !/\.pdf$/i.test(item.filename) ||
            !Number.isSafeInteger(item.size) || item.size < 5 || item.size > maxBytes) {
            skipped++
            continue
        }
        const response = await fetch(endpoint + '/attachments/' + item.id, {
            headers: { Authorization: 'Bearer ' + apiKey }, redirect: 'error', signal: AbortSignal.timeout(8000),
        })
        if (!response.ok) throw new Error('Attachment metadata retrieval failed.')
        const detail = await response.json()
        if (detail.id !== item.id || detail.size !== item.size || detail.content_type !== 'application/pdf') {
            throw new Error('Attachment metadata mismatch.')
        }
        const download = await fetch(attachmentDownloadUrl(detail.download_url), {
            redirect: 'error', signal: AbortSignal.timeout(8000),
        })
        const bytes = await readCapped(download, item.size)
        if (bytes.length !== item.size || new TextDecoder().decode(bytes.subarray(0, 5)) !== '%PDF-') {
            skipped++
            continue
        }
        const digest = await crypto.subtle.digest('SHA-256', Uint8Array.from(bytes))
        const hash = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
        if (!allowed.has(hash)) {
            skipped++
            continue
        }
        files.push({
            id: item.id, filename: item.filename.replace(/[^a-zA-Z0-9_. -]/g, '_').slice(-120),
            size: bytes.length, content: encodeBase64(bytes),
        })
    }
    return { attachments: files, skipped_attachments: skipped }
}

export async function receiveResendEmail(request: Request, makeAdmin = createAdminClient) {
    if (request.method !== 'POST') return jsonResponse({ error: 'Method not allowed.' }, 405)
    if (setting('ENABLED') !== 'true') return jsonResponse({ error: 'Receiving is unavailable.' }, 503)
    const mode = setting('MODE') || 'pilot'
    const inbox = setting('ADDRESS').toLowerCase()
    const secret = setting('WEBHOOK_SECRET')
    const apiKey = setting('API_KEY')
    const senders = setting('ALLOWED_SENDERS')
    const marker = setting('SUBJECT_TOKEN')
    const pilot = mode === 'pilot'
    const forwarding = setting('FORWARD_ADDRESS').toLowerCase()
    if (!secret || !apiKey || (pilot
        ? (!senders || !/^[0-9a-f]{32,64}$/i.test(marker) || inbox !== testMailbox)
        : (mode !== 'support' || inbox !== supportMailbox || forwarding === testMailbox ||
            (forwarding && (parseMailbox(forwarding) !== forwarding || forwarding === supportMailbox))))) {
        return jsonResponse({ error: 'Receiving is unavailable.' }, 503)
    }
    const mailboxes = forwarding && !pilot ? [inbox, forwarding] : [inbox]
    const prefix = '[THQ pilot ' + marker + '] '
    const subjectText = (value: unknown): string | null => {
        if (!pilot) return typeof value === 'string' ? value.slice(0, 500) : ''
        if (typeof value !== 'string') return null
        const subject = value.replace(/^(?:re:\s*)+/i, '')
        return subject.startsWith(prefix) ? subject.slice(prefix.length, prefix.length + 500) : null
    }
    const raw = await request.text()
    if (raw.length > 64000) return jsonResponse({ error: 'Webhook is too large.' }, 413)
    let event: { type?: string; data?: { email_id?: string; to?: unknown; cc?: unknown; from?: unknown; subject?: unknown } }
    try {
        event = new Webhook(secret).verify(raw, Object.fromEntries(request.headers)) as typeof event
    } catch {
        return jsonResponse({ error: 'Invalid webhook signature.' }, 400)
    }
    if (event?.type !== 'email.received') return jsonResponse({ ok: true, outcome: 'ignored_event' })
    if (pilot && !allowedPilotSender(event.data?.from, senders)) return jsonResponse({ ok: true, outcome: 'filtered_sender' })
    if (subjectText(event.data?.subject) === null) return jsonResponse({ ok: true, outcome: 'filtered_subject' })
    if (!intendedRecipient([...(Array.isArray(event.data?.to) ? event.data.to : []), ...(!pilot && Array.isArray(event.data?.cc) ? event.data.cc : [])], mailboxes)) return jsonResponse({ ok: true, outcome: 'filtered_recipient' })
    const id = event.data?.email_id
    if (typeof id !== 'string' || !providerIdPattern.test(id)) return jsonResponse({ error: 'Invalid email identifier.' }, 400)
    try {
        const admin = makeAdmin()
        const existing = await admin.from('platform_inbound_email').select('provider_id').eq('provider_id', id).maybeSingle()
        if (existing.error) throw existing.error
        if (existing.data) return jsonResponse({ ok: true, outcome: 'duplicate' })
        const endpoint = 'https://api.resend.com/emails/receiving/' + id
        const response = await fetch(endpoint, {
            headers: { Authorization: 'Bearer ' + apiKey }, redirect: 'error', signal: AbortSignal.timeout(10000),
        })
        if (!response.ok) throw new Error('Email retrieval failed.')
        const input = await response.json()
        if (input.id !== id) throw new Error('Retrieved email ID mismatch.')
        const routedMailbox = intendedRecipient([...(Array.isArray(input.to) ? input.to : []), ...(!pilot && Array.isArray(input.cc) ? input.cc : [])], mailboxes)
        const row = routedMailbox ? extractInboundEmail(input, routedMailbox) : null
        const subject = subjectText(input.subject)
        if (!row || subject === null || (pilot && !allowedPilotSender(input.from, senders))) {
            return jsonResponse({ ok: true, outcome: 'filtered_retrieved_message' })
        }
        const files = await retrieveAttachments(input.attachments, endpoint, apiKey, setting('PDF_SHA256'))
        const { data, error } = await admin.from('platform_inbound_email').upsert({ provider_id: id, ...row, subject, support_mailbox: !pilot, ...files }, {
            onConflict: 'provider_id', ignoreDuplicates: true,
        }).select('provider_id').maybeSingle()
        if (!pilot && error?.code === '23505') return jsonResponse({ ok: true, outcome: 'duplicate' })
        if (error) throw error
        return jsonResponse({ ok: true, outcome: data ? 'ingested' : 'duplicate' })
    } catch {
        return jsonResponse({ error: 'Email could not be recorded.', outcome: 'processing_failed' }, 503)
    }
}
