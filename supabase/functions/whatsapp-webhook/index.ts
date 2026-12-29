import { hasInternationalTelephoneShape } from '../_shared/internationalTelephone.ts'
import { readCalendarRsvpButton } from '../_shared/calendarWhatsAppRsvp.ts'
// @ts-ignore
import { createClient } from 'npm:@supabase/supabase-js@^2'

import {
    metaEnvironment,
} from '../_shared/clubWhatsApp.ts'

import { parseMetaTemplateNotice, parseMetaWebhookPayload } from '../_shared/whatsapp/metaTemplates.ts'
import {
    validMetaSignature,
} from '../_shared/metaWebhookSignature.ts'
Deno.serve(async (request) => {
    try {
        if (request.method === 'GET') {
            const url = new URL(request.url)
            if (url.searchParams.get('hub.mode') === 'subscribe' &&
                url.searchParams.get('hub.verify_token') === metaEnvironment('THQ_META_WEBHOOK_VERIFY_TOKEN')) {
                return new Response(url.searchParams.get('hub.challenge') ?? '', { status: 200 })
            }
            return new Response('Verification failed.', { status: 403 })
        }
        if (request.method !== 'POST') return new Response('Method not allowed.', { status: 405 })
        const raw = await request.text()
        if (raw.length > 1000000) return new Response('Payload too large.', { status: 413 })
        if (!await validMetaSignature(raw, request.headers.get('x-hub-signature-256'), metaEnvironment('THQ_META_APP_SECRET'))) {
            return new Response('Invalid signature.', { status: 401 })
        }
        const body = parseMetaWebhookPayload(raw)
        if (body.object !== 'whatsapp_business_account') return new Response('OK')
        const admin = createClient(metaEnvironment('SUPABASE_URL'), metaEnvironment('SUPABASE_SERVICE_ROLE_KEY'),
            { auth: { persistSession: false, autoRefreshToken: false } })
        for (const entry of body.entry ?? []) {
            for (const change of entry.changes ?? []) {
                if (change.field !== 'messages') {
                    const notice = await parseMetaTemplateNotice(entry.id, change.field, change.value, entry.time)
                    if (notice && notice.wabaId !== Deno.env.get('PLATFORM_CUSTOMER_META_WABA_ID')?.trim() && notice.wabaId !== '1069738962552805') {
                        const { error } = await admin.rpc('observe_whatsapp_template_review', {
                            p_waba: notice.wabaId, p_template: notice.templateId, p_key: notice.key,
                            p_state: notice.state, p_reason: notice.reason, p_at: notice.at,
                        })
                        if (error) return new Response('Please retry.', { status: 503 })
                    }
                    continue
                }
                const phoneId = change.value?.metadata?.phone_number_id
                if (typeof phoneId !== 'string') continue
                const platformPhone = Deno.env.get('PLATFORM_CUSTOMER_META_PHONE_NUMBER_ID')?.trim()
                for (const message of change.value?.messages ?? []) {
                    const button=readCalendarRsvpButton(message)
                    if(button) {
                        if(Deno.env.get('THQ_ACADEMY_WHATSAPP_RSVP_ENABLED')!=='true' || phoneId===platformPhone ||
                            typeof entry.id!=='string' || typeof message.id!=='string' ||
                            !hasInternationalTelephoneShape('+' + (message.from ?? '')) || !/^\d{10}$/.test(message.timestamp ?? '')) continue
                        const {error}=await admin.rpc('record_academy_whatsapp_rsvp_button',{
                            p_waba:entry.id,p_phone:phoneId,p_sender:'+'+message.from,p_message:message.id,
                            p_provider_at:new Date(Number(message.timestamp)*1000).toISOString(),p_token:button.token,p_response:button.response,
                        })
                        if(error) return new Response('Please retry.',{status:503})
                        continue
                    }
                    const mediaType = message.type === 'image' || message.type === 'document' ? message.type : null
                    const media = mediaType ? message[mediaType] : null
                    if ((mediaType ? typeof media?.id !== 'string' || !/^\d{1,32}$/.test(media.id)
                        : message.type !== 'text' || typeof message.text?.body !== 'string') || typeof entry.id !== 'string' ||
                        typeof message.id !== 'string' || !hasInternationalTelephoneShape('+' + (message.from ?? ''))) continue
                    const text = (mediaType ? (typeof media.caption === 'string' ? media.caption : '') : message.text.body).slice(0, 4000)
                    const timestamp = typeof message.timestamp === 'string' && /^\d{10}$/.test(message.timestamp)
                        ? Number(message.timestamp) * 1000 : NaN
                    const platformWaba = Deno.env.get('PLATFORM_CUSTOMER_META_WABA_ID')?.trim() || '1069738962552805'
                    const reserved = phoneId === platformPhone || phoneId === '1338033572733418' ||
                        entry.id === platformWaba || entry.id === '1069738962552805'
                    if (reserved && (phoneId !== platformPhone || entry.id !== platformWaba)) continue
                    if (reserved && mediaType) continue
                    const stop = !mediaType && /^(stop|stopall|unsubscribe|cancel|end|quit|revoke|optout)$/i.test(text.trim())
                    if (!reserved && stop) {
                        const { error } = await admin.rpc('record_managed_whatsapp_stop', {
                            p_waba:entry.id, p_phone:phoneId, p_event:message.id, p_recipient:'+' + message.from,
                            p_provider_at:Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : null,
                        })
                        if (error) return new Response('Please retry.', { status: 503 })
                    }
                    const reply = {
                        p_phone_id: phoneId,
                        p_provider_id: message.id, p_reply_to: message.context?.id ?? null,
                        p_sender: '+' + message.from, p_body: text,
                        p_received_at: Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : null,
                    }
                    const { error } = reserved
                        ? await admin.rpc('route_meta_customer_reply', {
                            ...reply, p_platform_phone_id: platformPhone,
                            p_stop: stop,
                        })
                        : await admin.rpc('route_workspace_whatsapp_reply', {
                            ...reply, p_waba_id: entry.id, p_media_type: mediaType, p_media_id: media?.id ?? null,
                        })
                    if (error) return new Response('Please retry.', { status: 503 })
                }
                for (const status of change.value?.statuses ?? []) {
                    if (!['sent', 'delivered', 'read', 'failed'].includes(status.status) || typeof status.id !== 'string') continue
                    const seconds = Number(status.timestamp)
                    if (!Number.isFinite(seconds) || seconds <= 0) return new Response('Invalid timestamp.', { status: 400 })
                    const callback = status.biz_opaque_callback_data
                    if (typeof callback === 'string' && /^platform:[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(callback)) {
                        if (phoneId === platformPhone) {
                            const { error } = await admin.rpc('record_platform_customer_delivery', {
                                p_provider_id: status.id, p_message_id: callback.slice(9), p_provider: 'meta',
                                p_status: status.status === 'read' ? 'delivered' : status.status,
                                p_event_at: new Date(seconds * 1000).toISOString(),
                            })
                            if (error) return new Response('Please retry.', { status: 503 })
                        }
                        continue
                    }
                    const deliveryId = typeof callback === 'string' && /^[0-9a-f-]{36}$/i.test(callback) ? callback : null
                    const eventId = `${phoneId}:${status.id}:${status.status}:${status.timestamp}`
                    // The sender snapshot is committed before the outbound request. Ignore
                    // other apps' callback ids without causing endless shared-WABA retries.
                    let match = admin.from('communication_deliveries').select('id')
                        .eq('provider', 'meta').eq('whatsapp_phone_number_id', phoneId)
                    match = deliveryId ? match.eq('id', deliveryId) : match.eq('provider_message_id', status.id)
                    const { data: matched, error: matchError } = await match.maybeSingle()
                    if (matchError) return new Response('Please retry.', { status: 503 })
                    if (!matched) continue
                    const { error } = await admin.rpc('apply_meta_whatsapp_event', {
                        p_event_id: eventId, p_message_id: status.id, p_phone_number_id: phoneId,
                        p_delivery_id: deliveryId, p_status: status.status,
                        p_event_at: new Date(seconds * 1000).toISOString(),
                        p_error_code: status.errors?.[0]?.code != null ? String(status.errors[0].code) : null,
                    })
                    if (error) return new Response('Please retry.', { status: 503 })
                }
            }
        }
        return new Response('OK')
    } catch {
        // Do not log webhook bodies, tokens or provider request data.
        return new Response('Unable to process webhook.', { status: 503 })
    }
})
