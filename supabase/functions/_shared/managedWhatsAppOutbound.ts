import type { SupabaseClient } from 'npm:@supabase/supabase-js@^2'
import { listMetaUtilityTemplates, type WhatsAppConnection, type WhatsAppTemplate } from './clubWhatsApp.ts'
import { metaTemplateMatchesDraft } from './whatsapp/metaTemplates.ts'
import type { TemplateDraft } from './whatsapp/templates.ts'
import { channelDryRunEnabled } from './communicationsProviders.ts'
import { classifyWhatsAppSender } from './whatsapp/senderIdentity.ts'

export async function managedWhatsAppBinding(admin: SupabaseClient, organisationId: string, academyPilot = false) {
    if (!academyPilot && (Deno.env.get('THQ_MANAGED_SHARED_WHATSAPP_ENABLED') !== 'true' || channelDryRunEnabled('whatsapp'))) return null
    const wabaId = Deno.env.get('THQ_MANAGED_SHARED_WHATSAPP_WABA_ID')?.trim()
    const phoneId = Deno.env.get('THQ_MANAGED_SHARED_WHATSAPP_PHONE_ID')?.trim()
    const token = Deno.env.get('THQ_MANAGED_SHARED_WHATSAPP_ACCESS_TOKEN')?.trim()
    if (!token || !wabaId || !phoneId) return null
    const identity = classifyWhatsAppSender(wabaId, phoneId)
    if (identity !== 'workspace' && identity !== 'tournamenthq_managed') return null
    if (academyPilot && identity !== 'tournamenthq_managed') return null

    const binding = await admin.from('managed_whatsapp_inbound_bindings').select('outbound_active')
        .eq('organisation_id', organisationId).eq('waba_id', wabaId).eq('phone_number_id', phoneId).maybeSingle()
    if (binding.error || binding.data?.outbound_active !== true) return null
    return { wabaId, phoneId, token }
}

const templateColumns = 'id,revision,name,locale,draft,provider_id,provider_state,provider_category,needs_sync,synced_at,local_state'

export function managedTemplateRequiresWorkflow(name: string) {
    return name.startsWith('player_registration_') || name === 'private_payment_request_available' ||
        name === 'thq_calendar_session_reminder_v1'
}

function currentCopy(inventory: WhatsAppTemplate[], row: {
    name: string; locale: string; draft: TemplateDraft; provider_id: string | null; provider_state: string | null
    provider_category: string | null; needs_sync: boolean; synced_at: string | null; local_state: string
}) {
    const age = row.synced_at ? Date.now() - Date.parse(row.synced_at) : Infinity
    if (row.local_state !== 'submitted' || row.provider_state !== 'APPROVED' || row.provider_category !== 'UTILITY' ||
        row.needs_sync || !(age >= 0 && age <= 86400000)) return null
    const matches = inventory.filter(item => item.name === row.name && item.language === row.locale)
    return matches.length === 1 && row.provider_id && matches[0].providerId === row.provider_id &&
        metaTemplateMatchesDraft(matches[0].components, row.draft) ? matches[0] : null
}

export async function resolveManagedWhatsAppSend(admin: SupabaseClient, organisationId: string, name: string, language: string, academyPilot = false) {
    const binding = await managedWhatsAppBinding(admin, organisationId, academyPilot)
    if (!binding) return null
    const { wabaId, phoneId, token } = binding
    const { data: row, error } = await admin.from('whatsapp_workspace_templates')
        .select(templateColumns)
        .eq('organisation_id', organisationId).eq('waba_id', wabaId)
        .eq('name', name).eq('locale', language).maybeSingle()
    if (error || !row || !row.provider_id || row.provider_state !== 'APPROVED' || row.provider_category !== 'UTILITY' || row.needs_sync) return null
    const grant = await admin.from('managed_whatsapp_template_authorisations').select('template_id')
        .eq('organisation_id', organisationId).eq('waba_id', wabaId).eq('phone_number_id', phoneId)
        .eq('template_id', row.id).eq('template_revision', row.revision).is('revoked_at', null).maybeSingle()
    if (grant.error || !grant.data) return null

    if (academyPilot && (name !== 'fixture_update' || language !== 'en' || row.provider_id !== '1832120331129044' || row.revision !== 1)) return null
    const template = currentCopy(await listMetaUtilityTemplates(wabaId, token), row)
    if (!template) return null
    const sender: WhatsAppConnection = {
        organisation_id: organisationId, waba_id: wabaId, phone_number_id: phoneId,
        display_phone_number: '', verified_name: 'TournamentHQ', token_ciphertext: '',
        token_expires_at: null, onboarding_mode: 'platform',
    }
    return { sender, token, template, templateId: row.id as string, revision: row.revision as number }
}

export async function listManagedWhatsAppTemplates(admin: SupabaseClient, organisationId: string) {
    const binding = await managedWhatsAppBinding(admin, organisationId)
    if (!binding) return []
    const { data: grants, error } = await admin.from('managed_whatsapp_template_authorisations').select('template_id,template_revision')
        .eq('organisation_id', organisationId).eq('waba_id', binding.wabaId)
        .eq('phone_number_id', binding.phoneId).is('revoked_at', null).limit(100)
    if (error) throw new Error('Unable to verify shared WhatsApp template authorisation.')
    if (!grants?.length) return []
    const rows = await admin.from('whatsapp_workspace_templates').select(templateColumns)
        .eq('organisation_id', organisationId).eq('waba_id', binding.wabaId)
        .in('id', grants.map(grant => grant.template_id))
    if (rows.error) throw new Error('Unable to load shared WhatsApp templates.')
    const inventory = await listMetaUtilityTemplates(binding.wabaId, binding.token)
    const revisions = new Map(grants.map(grant => [grant.template_id,grant.template_revision]))
    return (rows.data ?? []).flatMap(row => {
        const template = revisions.get(row.id) === row.revision ? currentCopy(inventory,row) : null
        return template && !managedTemplateRequiresWorkflow(template.name) ? [template] : []
    })
}
