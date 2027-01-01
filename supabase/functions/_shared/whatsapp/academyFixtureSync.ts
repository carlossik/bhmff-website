import type { SupabaseClient } from 'npm:@supabase/supabase-js@^2'
import { metaRequest } from '../clubWhatsApp.ts'
import { academyPilotOrganisation } from './academyManagedPilot.ts'
import { tournamentHqWaba, tournamentHqManagedPhone, classifyWhatsAppSender } from './senderIdentity.ts'
import { metaTemplateAdapter, metaTemplateMatchesDraft } from './metaTemplates.ts'
import { clubFixtureWhatsAppBody } from './clubFixture.ts'

// No input-selected account, template, destination or write to Meta.
export async function syncAcademyFixture(admin: SupabaseClient, request = metaRequest, scheduled = false) {
    const waba = tournamentHqWaba, phone = tournamentHqManagedPhone, org = academyPilotOrganisation
    const token = Deno.env.get('THQ_MANAGED_SHARED_WHATSAPP_ACCESS_TOKEN')?.trim()
    if (!token ||
        Deno.env.get('THQ_MANAGED_SHARED_WHATSAPP_WABA_ID') !== waba ||
        Deno.env.get('THQ_MANAGED_SHARED_WHATSAPP_PHONE_ID') !== phone ||
        classifyWhatsAppSender(waba,phone) !== 'tournamenthq_managed') return false
    const scope = { organisation_id:org, waba_id:waba, phone_number_id:phone }
    const binding = await admin.from('managed_whatsapp_inbound_bindings').select('organisation_id')
        .match(scope).single()
    if (!binding.data || binding.error) return false
    const approved = { organisation_id:org, waba_id:waba, name:'fixture_update', locale:'en',
        provider_id:'1832120331129044', revision:1, local_state:'submitted', provider_state:'APPROVED',
        provider_category:'UTILITY', needs_sync:false }
    const {data:row,error} = await admin.from('whatsapp_workspace_templates')
        .select('id,draft,synced_at,observed_at').match(approved).single()
    if (error || !row || !row.synced_at || row.draft?.body !== clubFixtureWhatsAppBody ||
        row.draft.name !== approved.name || row.draft.locale !== approved.locale || row.draft.category !== 'UTILITY') return false
    const age = Date.now() - Date.parse(row.synced_at)
    if (scheduled && age >= 0 && age < 12 * 60 * 60 * 1000) return true
    const grant = await admin.from('managed_whatsapp_template_authorisations').select('template_id')
        .match({...scope,template_id:row.id,template_revision:1}).is('revoked_at',null).single()
    if (!grant.data || grant.error) return false
    const started = new Date().toISOString()
    const sender = await request(waba + '/phone_numbers?fields=id,display_phone_number,status&limit=100',token)
    if (!Array.isArray(sender.data) || !sender.data.some((item:{id:string;display_phone_number:string;status:string}) =>
        item.id===phone && item.status==='CONNECTED' && item.display_phone_number.replace(/\D/g,'').endsWith('1595'))) return false
    const live = await metaTemplateAdapter(request,waba,token).lookup(approved.name,approved.locale)
    if (!live || live.id!==approved.provider_id || live.status!=='APPROVED' || live.category!=='UTILITY' ||
        live.components?.length!==1 || live.name!==approved.name || live.language!=='en' || !metaTemplateMatchesDraft(live.components,row.draft)) return false
    // Log the provider observation first. A failed audit cannot advance freshness.
    const audit = await admin.from('whatsapp_template_review_events').insert({
        template_id:row.id,revision:approved.revision,source:'reconciliation',state:live.status,
        reason:scheduled ? 'MANAGED_SCHEDULED_META_CHECK' : 'MANAGED_PILOT_META_CHECK',at:started
    })
    if (audit.error) return false
    const change = admin.from('whatsapp_workspace_templates').update({synced_at:started,updated_at:started})
        .match(approved).eq('id',row.id).eq('synced_at',row.synced_at)
    const result = await (row.observed_at ? change.eq('observed_at',row.observed_at) : change.is('observed_at',null))
        .select('id').single()
    return !result.error && result.data?.id===row.id
}
