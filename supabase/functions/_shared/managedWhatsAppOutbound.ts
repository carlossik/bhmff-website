import type { SupabaseClient } from 'npm:@supabase/supabase-js@^2'
import { listMetaUtilityTemplates, type WhatsAppConnection } from './clubWhatsApp.ts'
import { metaTemplateMatchesDraft } from './whatsapp/metaTemplates.ts'
import type { TemplateDraft } from './whatsapp/templates.ts'
import { channelDryRunEnabled } from './communicationsProviders.ts'

export async function resolveManagedWhatsAppSend(admin: SupabaseClient, organisationId: string, name: string, language: string) {
    if (Deno.env.get('THQ_MANAGED_SHARED_WHATSAPP_ENABLED') !== 'true' || channelDryRunEnabled('whatsapp')) return null
    const wabaId = Deno.env.get('THQ_MANAGED_SHARED_WHATSAPP_WABA_ID')?.trim()
    const phoneId = Deno.env.get('THQ_MANAGED_SHARED_WHATSAPP_PHONE_ID')?.trim()
    const token = Deno.env.get('THQ_MANAGED_SHARED_WHATSAPP_ACCESS_TOKEN')?.trim()
    if (!token || !wabaId || !phoneId || !/^\d{1,32}$/.test(wabaId) || !/^\d{1,32}$/.test(phoneId) ||
        wabaId === '1069738962552805' || phoneId === '1338033572733418' ||
        wabaId === Deno.env.get('PLATFORM_CUSTOMER_META_WABA_ID')?.trim() ||
        phoneId === Deno.env.get('PLATFORM_CUSTOMER_META_PHONE_NUMBER_ID')?.trim()) return null

    const binding = await admin.from('managed_whatsapp_inbound_bindings').select('outbound_active')
        .eq('organisation_id', organisationId).eq('waba_id', wabaId).eq('phone_number_id', phoneId).maybeSingle()
    if (binding.error || binding.data?.outbound_active !== true) return null

    const { data: row, error } = await admin.from('whatsapp_workspace_templates')
        .select('id,revision,draft,provider_id,provider_state,provider_category,needs_sync')
        .eq('organisation_id', organisationId).eq('waba_id', wabaId)
        .eq('name', name).eq('locale', language).maybeSingle()
    if (error || !row || !row.provider_id || row.provider_state !== 'APPROVED' || row.provider_category !== 'UTILITY' || row.needs_sync) return null
    const grant = await admin.from('managed_whatsapp_template_authorisations').select('template_id')
        .eq('organisation_id', organisationId).eq('waba_id', wabaId).eq('phone_number_id', phoneId)
        .eq('template_id', row.id).eq('template_revision', row.revision).is('revoked_at', null).maybeSingle()
    if (grant.error || !grant.data) return null

    const approved = await listMetaUtilityTemplates(wabaId, token)
    const matches = approved.filter(item => item.name === name && item.language === language)
    if (matches.length !== 1 || matches[0].providerId !== row.provider_id ||
        !metaTemplateMatchesDraft(matches[0].components, row.draft as TemplateDraft)) return null
    const sender: WhatsAppConnection = {
        organisation_id: organisationId, waba_id: wabaId, phone_number_id: phoneId,
        display_phone_number: '', verified_name: 'TournamentHQ', token_ciphertext: '',
        token_expires_at: null, onboarding_mode: 'platform',
    }
    return { sender, token, template: matches[0], templateId: row.id as string, revision: row.revision as number }
}
