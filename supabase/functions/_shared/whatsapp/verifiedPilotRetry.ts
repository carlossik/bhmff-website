import type { SupabaseClient } from 'npm:@supabase/supabase-js@^2'
import { academyPilotOrganisation, pilotOperation } from './academyManagedPilot.ts'

export const preferenceFailure = 'This contact has opted out of WhatsApp service messages.'

// Only a preflight refusal from the reviewed original attempt is recoverable.
// The reservation RPC has already matched the fingerprint and contact. A replay
// with a delivery is terminal or uncertain and must never enter this path.
export async function verifiedPilotRetry(admin: SupabaseClient, request: {
    organisationId:string; actorId:string; operation:string|null; contact:string|null
    fixture:string|null; destination:string|null
}, reservation: {state?:string; messageId?:string|null; deliveryStatus?:string|null} | null) {
    const failedId = Deno.env.get('THQ_ACADEMY_MANAGED_PILOT_RETRY_DELIVERY_ID')
    if (request.organisationId !== academyPilotOrganisation || request.operation !== pilotOperation ||
        !request.fixture || !request.contact || !request.destination ||
        !failedId || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(failedId) ||
        reservation?.state !== 'replay' || reservation.messageId !== null || reservation.deliveryStatus !== null) return false

    const tenant = {organisation_id:request.organisationId}
    const {data:prior,error} = await admin.from('communication_deliveries')
        .select('message_id,recipient_id,failed_at,provider_message_id,provider_request_id,sent_at,delivered_at,read_at,whatsapp_phone_number_id,whatsapp_waba_id,whatsapp_template_name')
        .match({...tenant,id:failedId,provider:'meta',channel:'whatsapp',status:'failed',error_message:preferenceFailure}).single()
    if (error || !prior?.failed_at || !prior.message_id || !prior.recipient_id ||
        prior.message_id === request.operation || [prior.provider_message_id,prior.provider_request_id,
            prior.sent_at,prior.delivered_at,prior.read_at,prior.whatsapp_phone_number_id,
            prior.whatsapp_waba_id,prior.whatsapp_template_name].some(value => value !== null)) return false

    const [message,recipient,callbacks] = await Promise.all([
        admin.from('communication_messages').select('id').match({...tenant,id:prior.message_id,
            created_by:request.actorId,source_type:'club_fixture_whatsapp_reminder',source_id:request.fixture,
            status:'failed',message_class:'service'}).single(),
        admin.from('communication_recipients').select('id').match({...tenant,id:prior.recipient_id,
            message_id:prior.message_id,contact_id:request.contact,whatsapp_e164:request.destination}).single(),
        admin.from('communication_webhook_events').select('id').eq('delivery_id',failedId).limit(1)
    ])
    return !message.error && !!message.data && !recipient.error && !!recipient.data &&
        !callbacks.error && callbacks.data?.length === 0
}
