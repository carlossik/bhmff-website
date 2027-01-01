import { hasInternationalTelephoneShape } from '../_shared/internationalTelephone.ts'
import { parseTelephoneNumber } from '../_shared/telephoneNumber.ts'
import { createAdminClient, requirePlatformAdmin } from '../_shared/auth.ts'
import { MetaRequestError, MetaSubmissionUnconfirmed, renderWhatsAppTemplate, templateFields, type MetaFailure } from '../_shared/clubWhatsApp.ts'
import { corsHeaders, HttpError, jsonResponse } from '../_shared/http.ts'
import { validateDocuments, readJson } from './documents.ts'
import { approvedTemplates, availableChannels, config, deliver, downloadDocument, handleResend, handleTwilio, resolveWhatsAppTemplate, validScheduleKey, uuid } from './transport.ts'

const emailPattern = /^[^\s@<>,;"()\\]+@[^\s@<>,;"()\\]+\.[^\s@<>,;"()\\]+$/
const contactFields = 'id,name,email,phone,organisation_id,email_allowed,sms_allowed,whatsapp_allowed'
const messageFields = 'id,contact_id,sender_id,recipient,channel,cc,bcc,subject,body,status,created_at,submitted_at,sent_at,scheduled_at,document_names,provider_failure,whatsapp_reply,operational_email'
type Admin = ReturnType<typeof createAdminClient>

function value(input: unknown, limit: number): string {
    if (typeof input !== 'string' || !input.trim() || input.length > limit) {
        throw new HttpError(400, 'A required field is missing or too long.')
    }
    return input.trim()
}
function address(input: unknown): string {
    const email = value(input, 254).toLowerCase()
    if (!emailPattern.test(email)) throw new HttpError(400, 'Enter a valid email address.')
    return email
}
function phone(input: unknown) {
    const number = value(input, 40).replace(/[\s()-]/g, '')
    if (!hasInternationalTelephoneShape(number)) throw new HttpError(400, 'Enter an international number beginning with +.')
    return number
}
function id(input: unknown): string {
    const identifier = value(input, 36)
    if (!uuid.test(identifier)) throw new HttpError(400, 'Invalid record identifier.')
    return identifier
}
function subject(input: unknown): string {
    const title = value(input, 200)
    if (/[\r\n]/.test(title)) throw new HttpError(400, 'The subject must be on one line.')
    return title
}
function channel(input: unknown) {
    if (input === 'email' || input === 'sms' || input === 'whatsapp') return input
    throw new HttpError(400, 'Select a valid channel.')
}
function requireResult<T>(result: { data: T; error: unknown }): T {
    if (result.error) throw new Error('Database operation failed.')
    return result.data
}

async function send(admin: Admin, messageId: string, actorId: string | null) {
    const pending = requireResult(await admin.from('platform_customer_messages')
        .select('contact_id,channel,cc,bcc,document_names,provider_template,whatsapp_reply,operational_email,inbound_reply_to,platform_customer_contacts(name)')
        .eq('id', messageId).maybeSingle())
    if (!pending) throw new HttpError(404, 'Message not found.')
    const selected = channel(pending.channel)
    if (selected === 'email' && !pending.operational_email) await requireCopyPermissions(admin, [...pending.cc, ...pending.bcc])
    if (!availableChannels()[selected]) throw new HttpError(503, 'This platform channel is unavailable.')
    if (selected !== 'email' && pending.document_names.length && config('DOCUMENT_SIGNING_KEY').length < 32) {
        throw new HttpError(503, 'Secure document links are unavailable.')
    }
    if (selected === 'whatsapp' && pending.whatsapp_reply) await requireWhatsAppWindow(admin, pending.contact_id)
    const preparedTemplate = selected === 'whatsapp' && !pending.whatsapp_reply
        ? await resolveWhatsAppTemplate(pending.provider_template, Boolean(pending.document_names.length))
        : undefined
    const reply = pending.inbound_reply_to ? requireResult(await admin.from('platform_inbound_email')
        .select('message_id,reference_ids').eq('provider_id', pending.inbound_reply_to).single()) : null
    const rfcId = (value: string | null) => value && /^<[^<>\s@]+@[^<>\s@]+>$/.test(value) && value.length <= 256
    const parent = reply?.message_id
    const references = [...new Set([...(reply?.reference_ids ?? []).filter(rfcId), ...(parent ? [parent] : [])])].slice(-20)
    const threadHeaders = parent && rfcId(parent) ? { 'In-Reply-To': parent, References: references.join(' ') } : undefined
    const [record] = requireResult(await admin.rpc('claim_platform_customer_send', { p_message: messageId, p_actor: actorId }))
    if (!record) throw new HttpError(409, 'Message cannot be sent. Check its current state, channel permission and sending limits.')
    let providerId: string | null = null
    let status = 'unconfirmed'
    let metaFailure: MetaFailure | null = null
    try {
        const contact = pending.platform_customer_contacts as unknown as { name: string }
        providerId = (await deliver(record, contact.name, preparedTemplate, threadHeaders, Boolean(reply))).providerMessageId
        if (providerId) status = 'sent'
    } catch (error) {
        const code = (error as { providerHttpStatus?: number } | null)?.providerHttpStatus
        if (code && [400, 401, 403, 404, 422, 429].includes(code)) status = 'failed'
        if (selected === 'whatsapp' && (error instanceof MetaRequestError || error instanceof MetaSubmissionUnconfirmed)) {
            metaFailure = error.diagnostics
            console.warn(JSON.stringify({ event: 'platform_whatsapp_provider_rejection', ...metaFailure }))
        }
    }
    if (metaFailure) {
        requireResult(await admin.rpc('finish_platform_whatsapp_rejection', {
            p_message_id: messageId, p_status: status, p_kind: metaFailure.kind, p_http_status: metaFailure.http_status ?? null,
            p_code: metaFailure.code ?? null, p_subcode: metaFailure.subcode ?? null,
            p_trace_id: metaFailure.trace_id ?? null,
        }))
    } else {
        requireResult(await admin.rpc('finish_platform_customer_send', {
            p_message_id: messageId, p_provider_id: providerId, p_status: status,
        }))
    }
    const actual = requireResult(await admin.from('platform_customer_messages').select('status').eq('id', messageId).single())
    if (!actual) throw new Error('Message status is unavailable.')
    return String(actual.status)
}

async function requireCopyPermissions(admin: Admin, copies: string[]) {
    if (!copies.length) return
    const contacts = requireResult(await admin.from('platform_customer_contacts').select('email')
        .in('email', copies).eq('email_allowed', true))
    if (contacts?.length !== copies.length) throw new HttpError(409, 'Confirm current email permission for every CC and BCC recipient.')
}

async function whatsappWindowExpiry(admin: Admin, contactId: string) {
    const now = Date.now()
    const duration = 24 * 60 * 60 * 1000
    const recent = requireResult(await admin.from('platform_customer_replies').select('provider_received_at')
        .eq('contact_id', contactId).eq('channel', 'whatsapp')
        .gt('provider_received_at', new Date(now - duration).toISOString())
        .lte('provider_received_at', new Date(now).toISOString())
        .order('provider_received_at', { ascending: false }).limit(1))
    const timestamp = recent?.[0]?.provider_received_at
    return timestamp ? new Date(Date.parse(timestamp) + duration).toISOString() : null
}

async function requireWhatsAppWindow(admin: Admin, contactId: string) {
    if (!(await whatsappWindowExpiry(admin, contactId))) throw new HttpError(409, 'The WhatsApp reply window is closed. Choose an approved template.')
}

async function dispatch(request: Request) {
    if (!validScheduleKey(request.headers.get('X-Platform-Scheduler-Key'))) return jsonResponse({ error: 'Forbidden.' }, 403)
    const admin = createAdminClient()
    requireResult(await admin.rpc('purge_platform_customer_content'))
    const due = requireResult(await admin.from('platform_customer_messages')
        .select('id').eq('status', 'scheduled').lte('scheduled_at', new Date().toISOString()).order('scheduled_at').limit(20))
    const outcomes = []
    for (const message of due ?? []) {
        try { outcomes.push({ id: message.id, status: await send(admin, message.id, null) }) }
        catch (error) { outcomes.push({ id: message.id, status: error instanceof HttpError ? error.status : 500 }) }
    }
    return jsonResponse({ outcomes })
}

Deno.serve(async request => {
    if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
    const url = new URL(request.url)
    try {
        if ((request.method === 'GET' || request.method === 'HEAD') && url.searchParams.has('document')) {
            return await downloadDocument(request)
        }
        if (request.method !== 'POST') return jsonResponse({ error: 'Method not allowed.' }, 405)
        if (url.searchParams.get('resend') === 'events') return await handleResend(request)
        if (url.searchParams.has('twilio')) return await handleTwilio(request)
        if (url.searchParams.get('dispatch') === 'due') return await dispatch(request)
        const { admin, user } = await requirePlatformAdmin(request)
        const input = await readJson(request)
        if (['inbound_emails', 'open_inbound_email', 'inbound_attachment'].includes(String(input.action))) {
            const profile = requireResult(await admin.from('profiles').select('active').eq('id', user.id).maybeSingle())
            if (!profile?.active) throw new HttpError(403, 'An active platform administrator profile is required.')
        }
        switch (input.action) {
            case 'summary': {
                const [contacts, sent, documents] = await Promise.all([
                    admin.from('platform_customer_contacts').select('id', { count: 'exact', head: true }).eq('directory_visible', true),
                    admin.from('platform_customer_messages').select('id', { count: 'exact', head: true }).not('sent_at', 'is', null),
                    admin.from('platform_customer_documents').select('id', { count: 'exact', head: true }),
                ])
                for (const result of [contacts, sent, documents]) requireResult(result)
                return jsonResponse({ contacts: contacts.count ?? 0, sent: sent.count ?? 0, documents: documents.count ?? 0 })
            }
            case 'inbound_emails': {
                const offset = input.offset ?? 0
                if (typeof offset !== 'number' || !Number.isSafeInteger(offset) || offset < 0 || offset > 10000) {
                    throw new HttpError(400, 'Invalid inbox offset.')
                }
                const records = requireResult(await admin.from('platform_inbound_email')
                    .select('provider_id,sender,subject,received_at')
                    .order('received_at', { ascending: false }).order('provider_id', { ascending: false })
                    .range(offset, offset + 25)) ?? []
                const page = records.slice(0, 25)
                const read = page.length ? requireResult(await admin.from('platform_inbound_email_read').select('email_id')
                    .eq('user_id', user.id).in('email_id', page.map(record => record.provider_id))) ?? [] : []
                const seen = new Set(read.map(row => row.email_id))
                return jsonResponse({ records: page.map(record => ({ ...record, unread: !seen.has(record.provider_id) })),
                    more: records.length > page.length })
            }
            case 'open_inbound_email': {
                const id = typeof input.email_id === 'string' ? input.email_id : ''
                if (!uuid.test(id)) throw new HttpError(400, 'Invalid email.')
                const email = requireResult(await admin.from('platform_inbound_email')
                    .select('provider_id,sender,recipients,cc,reply_to,subject,body_text,received_at,thread_key,attachments,skipped_attachments')
                    .eq('provider_id', id).maybeSingle())
                if (!email) throw new HttpError(404, 'Email not found.')
                const { error } = await admin.from('platform_inbound_email_read').upsert({
                    user_id: user.id, email_id: id,
                }, { onConflict: 'user_id,email_id', ignoreDuplicates: true })
                if (error) throw error
                const thread = requireResult(await admin.from('platform_inbound_email')
                    .select('provider_id,sender,subject,received_at')
                    .eq('thread_key', email.thread_key)
                    .order('received_at', { ascending: false }).order('provider_id', { ascending: false }).limit(50))
                const relatedIds = [...new Set([id,...(thread ?? []).map(row => row.provider_id)])]
                const sentReplies = requireResult(await admin.from('platform_customer_messages')
                    .select('id,recipient,body,sent_at').in('inbound_reply_to',relatedIds)
                    .in('status',['sent','delivered']).order('sent_at',{ascending:true}).limit(50))
                const { attachments, thread_key: _threadKey, ...details } = email
                return jsonResponse({ email: {
                    ...details,
                    attachments: (attachments as { id: string; filename: string; size: number }[])
                        .map(({ id, filename, size }) => ({ id, filename, size })),
                    thread: thread ?? [],
                    sent_replies: sentReplies ?? [],
                } })
            }
            case 'inbound_attachment': {
                const emailId = typeof input.email_id === 'string' ? input.email_id : ''
                const attachmentId = typeof input.attachment_id === 'string' ? input.attachment_id : ''
                if (!uuid.test(emailId) || !uuid.test(attachmentId)) throw new HttpError(400, 'Invalid attachment.')
                const email = requireResult(await admin.from('platform_inbound_email')
                    .select('attachments').eq('provider_id', emailId).maybeSingle())
                const file = (email?.attachments as { id: string; filename: string; content: string }[] | undefined)
                    ?.find(item => item.id === attachmentId)
                if (!file) throw new HttpError(404, 'Attachment not found.')
                const reply = jsonResponse({ filename: file.filename, content: file.content })
                reply.headers.set('Cache-Control', 'no-store')
                return reply
            }
            case 'messages': {
                const [messages, inboundWhatsApp] = await Promise.all([
                    admin.from('platform_customer_messages').select(messageFields)
                        .order('created_at', { ascending: false }).limit(100),
                    admin.from('platform_customer_replies').select('contact_id,created_at,platform_customer_contacts(name,phone)')
                        .eq('channel','whatsapp').order('created_at', { ascending: false }).limit(100),
                ])
                const threads = new Map<string,{ id: string; name: string; phone: string; received_at: string }>()
                for (const row of requireResult(inboundWhatsApp) ?? []) {
                    const contact = row.platform_customer_contacts as unknown as { name: string; phone: string | null } | null
                    if (contact?.phone && !threads.has(row.contact_id)) {
                        threads.set(row.contact_id, { id: row.contact_id, name: contact.name, phone: contact.phone, received_at: row.created_at })
                    }
                }
                return jsonResponse({ records: requireResult(messages) ?? [], whatsapp_threads: [...threads.values()] })
            }
            case 'directory': {
                const [contacts, templates, acquisition, library, leads] = await Promise.all([
                    admin.from('platform_customer_contacts').select(contactFields).eq('directory_visible', true).order('name').limit(500),
                    admin.from('platform_customer_templates').select('id,name,subject,body,channel,provider_template').order('name').limit(100),
                    admin.rpc('list_platform_customer_organisations'),
                    admin.from('platform_customer_documents').select('id,filename').order('created_at', { ascending: false }).limit(100),
                    admin.rpc('list_platform_customer_leads'),
                ])
                const approval = await approvedTemplates().catch(() => [])
                const channels = { ...availableChannels(), whatsapp: approval.length > 0 }
                return jsonResponse({ contacts: requireResult(contacts), templates: requireResult(templates),
                    acquisition: requireResult(acquisition), library: requireResult(library), leads: requireResult(leads),
                    channels, whatsappReplyAvailable: Boolean(availableChannels().whatsapp), senderEmail: config('FROM_EMAIL'), approved: Object.fromEntries(approval.map(item => [item.key, {
                        document: item.document,
                        preview: renderWhatsAppTemplate(item.template, Object.fromEntries(
                            templateFields(item.template).map(field => [field.key, 'Recipient name']))).trim(),
                    }])), scheduler: config('SCHEDULER_KEY').length >= 32 })
            }
            case 'whatsapp_window': {
                const contact = requireResult(await admin.from('platform_customer_contacts').select('id')
                    .eq('phone', phone(input.address)).maybeSingle())
                return jsonResponse({ expires_at: contact ? await whatsappWindowExpiry(admin, contact.id) : null })
            }
            case 'resolve_recipient': {
                const selected = channel(input.channel)
                if (selected === 'sms') throw new HttpError(400, 'Choose an existing contact for SMS.')
                const recipientAddress = selected === 'email' ? address(input.address) : phone(input.address)
                const result = await admin.rpc('resolve_platform_composer_recipient', {
                    p_channel: selected, p_address: recipientAddress, p_save: input.save === true, p_actor: user.id,
                    p_evidence: input.confirm_permission === true ? value(input.evidence, 500) : null,
                })
                if (result.error?.code === '23514') throw new HttpError(409, 'A recipient has opted out. The composer cannot override that preference.')
                const contact = requireResult(await admin.from('platform_customer_contacts').select(contactFields)
                    .eq('id', requireResult(result)).single())
                if (!contact) throw new HttpError(404, 'Resolved recipient is unavailable.')
                const previousOptOut = selected === 'whatsapp' && !contact.whatsapp_allowed
                    ? requireResult(await admin.from('platform_customer_preference_audit').select('id')
                        .eq('contact_id', contact.id).eq('channel', 'whatsapp').eq('allowed', false).limit(1))
                    : []
                return jsonResponse({ contact, whatsapp_opted_out: Boolean(previousOptOut?.length) })
            }
            case 'add_contact': {
                const organisationId = input.organisation_id ? id(input.organisation_id) : null
                const email = input.email ? address(input.email) : null
                const number = input.phone ? parseTelephoneNumber(value(input.phone, 45)) : null
                if (input.phone && !number) throw new HttpError(400, 'Enter a valid international telephone number.')
                if (!email && !number) throw new HttpError(400, 'Enter an email address or mobile number.')
                const result = await admin.from('platform_customer_contacts').insert({
                    name: value(input.name, 200), email, phone: number, organisation_id: organisationId,
                }).select(contactFields).single()
                if (result.error?.code === '23505') throw new HttpError(409, 'A contact already uses that address or number.')
                return jsonResponse({ contact: requireResult(result) }, 201)
            }
            case 'preference': {
                if (typeof input.allowed !== 'boolean') throw new HttpError(400, 'Choose a communication preference.')
                requireResult(await admin.rpc('set_platform_customer_preference', {
                    p_contact: id(input.contact_id), p_actor: user.id, p_channel: channel(input.channel),
                    p_allowed: input.allowed, p_evidence: value(input.evidence, 500),
                }))
                return jsonResponse({ ok: true })
            }
            case 'add_document': {
                const [document] = validateDocuments([input.document])
                requireResult(await admin.from('platform_customer_documents').insert({ ...document, added_by: user.id }))
                return jsonResponse({ ok: true }, 201)
            }
            case 'add_template': {
                const selected = channel(input.channel ?? 'email')
                const template = selected === 'whatsapp' ? value(input.provider_template, 525) : null
                if (template && !(await approvedTemplates()).some(item => item.key === template)) throw new HttpError(400, 'Choose an approved WhatsApp template.')
                requireResult(await admin.from('platform_customer_templates').insert({
                    name: value(input.name, 100), subject: subject(input.subject), body: value(input.body, 20000),
                    channel: selected, provider_template: template,
                }))
                return jsonResponse({ ok: true }, 201)
            }
            case 'history': {
                const contact = id(input.contact_id)
                const [messages, replies, preferences, whatsapp_window_expires_at] = await Promise.all([
                    admin.from('platform_customer_messages').select(messageFields).eq('contact_id', contact)
                        .order('created_at', { ascending: false }).limit(100),
                    admin.from('platform_customer_replies').select('provider_id,channel,body,created_at').eq('contact_id', contact)
                        .order('created_at', { ascending: false }).limit(100),
                    admin.from('platform_customer_preference_audit').select('id,actor_id,channel,allowed,evidence,created_at').eq('contact_id', contact)
                        .order('created_at', { ascending: false }).limit(100),
                    whatsappWindowExpiry(admin, contact),
                ])
                return jsonResponse({ records: requireResult(messages), replies: requireResult(replies), preferences: requireResult(preferences), whatsapp_window_expires_at })
            }
            case 'draft': {
                const selected = channel(input.channel ?? 'email')
                const targets: unknown[] = Array.isArray(input.targets) ? input.targets : [{ contact_id: input.contact_id, id: input.id }]
                if (!targets.length || targets.length > 20) throw new HttpError(400, 'Choose between 1 and 20 recipients.')
                const recipients = targets.map(target => {
                    if (!target || typeof target !== 'object') throw new HttpError(400, 'Invalid recipient selection.')
                    const entry = target as Record<string, unknown>
                    return { id: id(entry.id), contact_id: id(entry.contact_id) }
                })
                if (new Set(recipients.map(item => item.contact_id)).size !== recipients.length) throw new HttpError(400, 'Remove duplicate recipients.')
                const contacts = requireResult(await admin.from('platform_customer_contacts').select(contactFields)
                    .in('id', recipients.map(item => item.contact_id)))
                const documents = validateDocuments(input.documents === undefined ? [] : input.documents)
                if (input.library_id) {
                    const saved = requireResult(await admin.from('platform_customer_documents').select('filename,content').eq('id', id(input.library_id)).single())
                    documents.push(...validateDocuments([...documents, saved]).slice(-1))
                }
                if (selected !== 'email' && documents.length > 1) throw new HttpError(400, 'Choose one document for this channel.')
                if (recipients.length > 1 && documents.reduce((size, doc) => size + doc.content.length, 0) * recipients.length > 8 * 1024 * 1024) {
                    throw new HttpError(413, 'Reduce the document size or batch size.')
                }
                const bccInput = input.bcc ?? []
                if (!Array.isArray(input.cc) || !Array.isArray(bccInput) || input.cc.length > 10 || bccInput.length > 10) {
                    throw new HttpError(400, 'Enter up to ten CC and ten BCC email addresses.')
                }
                const copies = input.cc.length + bccInput.length
                if (copies && (selected !== 'email' || recipients.length > 1)) {
                    throw new HttpError(400, 'CC and BCC are available for email with one To recipient.')
                }
                const cc = input.cc.map(address)
                const bcc = bccInput.map(address)
                if (new Set([...cc, ...bcc]).size !== copies || contacts?.some(contact => contact.email && [...cc, ...bcc].includes(contact.email))) {
                    throw new HttpError(400, 'Use each address only once across To, CC and BCC.')
                }
                const operationalEmail = selected === 'email' && input.operational_email === true
                if (!operationalEmail) await requireCopyPermissions(admin, [...cc, ...bcc])
                const whatsappReply = selected === 'whatsapp' && input.whatsapp_reply === true
                if (whatsappReply && (recipients.length !== 1 || documents.length)) {
                    throw new HttpError(400, 'A free-form WhatsApp reply takes one recipient and no attachments.')
                }
                if (whatsappReply) await requireWhatsAppWindow(admin, recipients[0].contact_id)
                const template = selected === 'whatsapp' && !whatsappReply ? value(input.provider_template, 525) : null
                if (template) await resolveWhatsAppTemplate(template, Boolean(documents.length))
                const renderedBody = template ? 'Approved WhatsApp template: ' + template
                    : value(input.body, whatsappReply ? 4096 : selected === 'sms' ? 1000 : 20000)
                const inboundReplyTo = input.inbound_reply_to ? id(input.inbound_reply_to) : null
                if (inboundReplyTo && (selected !== 'email' || recipients.length !== 1)) {
                    throw new HttpError(400, 'An inbound email reply requires one To recipient.')
                }
                if (inboundReplyTo) {
                    const source = requireResult(await admin.from('platform_inbound_email')
                        .select('sender,reply_to').eq('provider_id', inboundReplyTo).maybeSingle())
                    const raw = source?.reply_to?.[0] || source?.sender
                    const replyAddress = typeof raw === 'string' && !/[\r\n]/.test(raw)
                        ? (raw.match(/<([^<>]+)>$/)?.[1] ?? raw).trim().toLowerCase() : ''
                    if (!emailPattern.test(replyAddress) || contacts?.[0]?.email?.toLowerCase() !== replyAddress) {
                        throw new HttpError(400, 'The reply recipient must match the original email.')
                    }
                }
                const title = subject(input.subject)
                const result = await admin.from('platform_customer_messages').insert(recipients.map(target => {
                    const contact = contacts?.find(item => item.id === target.contact_id)
                    const recipient = selected === 'email' ? contact?.email : contact?.phone
                    if (!contact || !recipient) throw new HttpError(400, 'A selected contact has no address for this channel.')
                    return {
                        ...target, sender_id: user.id, channel: selected, recipient, cc, bcc, inbound_reply_to: inboundReplyTo,
                        subject: title.replaceAll('{{name}}', () => contact.name).slice(0, 200),
                        body: renderedBody.replaceAll('{{name}}', () => contact.name),
                        provider_template: template, whatsapp_reply: whatsappReply, operational_email: operationalEmail, documents, document_names: documents.map(document => document.filename),
                    }
                })).select(messageFields)
                if (result.error?.code === '23505') throw new HttpError(409, 'A draft already exists. Refresh history.')
                const messages = requireResult(result) ?? []
                return jsonResponse({ message: messages[0], messages }, 201)
            }
            case 'schedule': {
                if (config('SCHEDULER_KEY').length < 32) throw new HttpError(503, 'Scheduling is unavailable.')
                const when = new Date(value(input.scheduled_at, 40)).getTime()
                const now = Date.now()
                if (!Number.isFinite(when) || when <= now || when > now + 30 * 86400000) throw new HttpError(400, 'Choose a date within the next 30 days.')
                const result = requireResult(await admin.from('platform_customer_messages').update({
                    status: 'scheduled', scheduled_at: new Date(when).toISOString(), sender_id: user.id,
                }).eq('id', id(input.id)).eq('status', 'draft').select('id').maybeSingle())
                if (!result) throw new HttpError(409, 'Only drafts can be scheduled.')
                return jsonResponse({ ok: true })
            }
            case 'cancel': {
                const result = requireResult(await admin.from('platform_customer_messages').update({ status: 'cancelled' })
                    .eq('id', id(input.id)).in('status', ['draft','scheduled']).select('id').maybeSingle())
                if (!result) throw new HttpError(409, 'Only drafts and scheduled messages can be cancelled.')
                return jsonResponse({ ok: true })
            }
            case 'send': {
                const status = await send(admin, id(input.id), user.id)
                if (['failed','bounced','unconfirmed'].includes(status)) {
                    return jsonResponse({ status, error: status === 'unconfirmed'
                        ? 'Delivery is unconfirmed. Check your provider before creating another message.'
                        : 'The provider could not deliver this message.' }, 502)
                }
                return jsonResponse({ status })
            }
            default:
                throw new HttpError(400, 'Unknown customer communications action.')
        }
    } catch (error) {
        if (error instanceof HttpError && (error.status < 500 || error.status === 503)) return jsonResponse({ error: error.message }, error.status)
        return jsonResponse({ error: 'Customer communications request could not be completed.' }, 500)
    }
})
