import { resolveManagedWhatsAppSend } from '../../supabase/functions/_shared/managedWhatsAppOutbound.ts'
import { emptyTemplateDraft } from '../../supabase/functions/_shared/whatsapp/templates.ts'

function check(value: unknown): asserts value {
    if (!value) throw new Error('Managed WhatsApp outbound assertion failed.')
}

Deno.test('shared sender requires the explicit workspace grant and the exact approved provider copy', async () => {
    const settings = {
        THQ_MANAGED_SHARED_WHATSAPP_ENABLED:'true', THQ_WHATSAPP_DRY_RUN:'false',
        THQ_MANAGED_SHARED_WHATSAPP_WABA_ID:'10', THQ_MANAGED_SHARED_WHATSAPP_PHONE_ID:'20',
        THQ_MANAGED_SHARED_WHATSAPP_ACCESS_TOKEN:'synthetic', THQ_META_GRAPH_VERSION:'v25.0',
    }
    const previous = Object.keys(settings).map(key => [key,Deno.env.get(key)] as const)
    for (const [key,value] of Object.entries(settings)) Deno.env.set(key,value)
    const original = globalThis.fetch
    const draft = { ...emptyTemplateDraft(), name:'fixture_update', body:'The published fixture has changed.' }
    let providerId = '30'
    let status = 'APPROVED'
    let providerReads = 0
    globalThis.fetch = async (input, init) => {
        const url = new URL(String(input))
        check(url.host === 'graph.facebook.com' && url.pathname.endsWith('/10/message_templates'))
        check(init?.method === 'GET')
        providerReads++
        return Response.json({ data:[{
            id:providerId, name:draft.name, language:draft.locale, category:'UTILITY', status,
            components:[{type:'BODY',text:draft.body}],
        }] })
    }
    const admin = { from(table: string) {
        const filters = new Map()
        const request = {
            select: () => request,
            eq: (key: string,value: unknown) => { filters.set(key,value);return request },
            is: (key: string,value: unknown) => { filters.set(key,value);return request },
            maybeSingle: () => {
                if (filters.get('organisation_id') !== 'club' || filters.get('waba_id') !== '10') return {data:null,error:null}
                if (table === 'managed_whatsapp_inbound_bindings') return {data:{outbound_active:true},error:null}
                if (table === 'whatsapp_workspace_templates') return {data:{
                    id:'template',revision:1,name:draft.name,locale:draft.locale,draft,provider_id:'30',
                    provider_state:'APPROVED',provider_category:'UTILITY',needs_sync:false,
                    local_state:'submitted',synced_at:new Date().toISOString(),
                },error:null}
                check(table === 'managed_whatsapp_template_authorisations')
                check(filters.get('phone_number_id') === '20' && filters.get('template_revision') === 1)
                return {data:{template_id:'template'},error:null}
            },
        }
        return request
    }} as unknown as Parameters<typeof resolveManagedWhatsAppSend>[0]
    try {
        check(await resolveManagedWhatsAppSend(admin,'foreign',draft.name,draft.locale) === null)
        check(providerReads === 0)
        const approved = await resolveManagedWhatsAppSend(admin,'club',draft.name,draft.locale)
        check(approved?.sender.phone_number_id === '20' && approved.template.providerId === '30')
        providerId = '31'
        check(await resolveManagedWhatsAppSend(admin,'club',draft.name,draft.locale) === null)
        providerId = '30'
        status = 'PENDING'
        check(await resolveManagedWhatsAppSend(admin,'club',draft.name,draft.locale) === null)
        Deno.env.set('THQ_MANAGED_SHARED_WHATSAPP_ENABLED','false')
        check(await resolveManagedWhatsAppSend(admin,'club',draft.name,draft.locale) === null)
        check(Number(providerReads) === 3)
    } finally {
        globalThis.fetch = original
        for (const [key,value] of previous) value === undefined ? Deno.env.delete(key) : Deno.env.set(key,value)
    }
})
