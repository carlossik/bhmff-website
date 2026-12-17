import { buildMetaTemplate, metaTemplateAdapter, metaTemplateMatchesDraft, parseMetaTemplateNotice, parseMetaWebhookPayload } from '../../supabase/functions/_shared/whatsapp/metaTemplates.ts'
import { emptyTemplateDraft, sampleMessage, templateCanSend, templateState, validateTemplate } from '../../supabase/functions/_shared/whatsapp/templates.ts'
import { parseEmbeddedSignupEvent } from '../../supabase/functions/_shared/whatsapp/embeddedSignupProtocol.ts'
import { manageWorkspaceTemplates, WorkspaceTemplateError } from '../../supabase/functions/_shared/workspaceWhatsAppTemplates.ts'
import { strict as assert } from 'node:assert'

const draft = {
    ...emptyTemplateDraft(), name: 'booking_confirmation', purpose: 'Confirm a fictional appointment already booked.',
    body: 'Hello {{1}}, your booking is on {{2}}. Thanks.', header: 'Booking confirmation', footer: 'Test fixture',
    quickReplies: ['Acknowledge', 'Need help'], examples: [{ label: 'Customer', sample: 'Taylor' }, { label: 'Day', sample: 'Friday' }],
}

Deno.test('constructs a positional payload and live preview independently of the host', () => {
    assert.deepEqual(validateTemplate(draft).errors, [])
    assert.equal(sampleMessage(draft), 'Hello Taylor, your booking is on Friday. Thanks.')
    assert.deepEqual(buildMetaTemplate(draft), {
        name: 'booking_confirmation', language: 'en_GB', category: 'UTILITY', parameter_format: 'POSITIONAL',
        components: [
            { type: 'HEADER', format: 'TEXT', text: 'Booking confirmation' },
            { type: 'BODY', text: draft.body, example: { body_text: [['Taylor', 'Friday']] } },
            { type: 'FOOTER', text: 'Test fixture' },
            { type: 'BUTTONS', buttons: [{ type: 'QUICK_REPLY', text: 'Acknowledge' }, { type: 'QUICK_REPLY', text: 'Need help' }] },
        ],
    })
})

Deno.test('rejects forged component options, incomplete samples and invalid parameter layouts', () => {
    for (const bad of [
        { ...draft, wabaId: '1234' }, { ...draft, locale: 'fake' }, { ...draft, category: 'AUTHENTICATION' },
        { ...draft, name: 'UPPER' }, { ...draft, body: 'Hello {{2}} then {{1}}. Thanks.' },
        { ...draft, body: '{{1}} lorem {{2}}' }, { ...draft, examples: [] }, { ...draft, quickReplies: ['Yes', 'yes'] },
        { ...draft, header: '{{1}}' }, { ...draft, footer: null },
    ]) assert.ok(validateTemplate(bad).errors.length)
})

Deno.test('scopes the provider reads and creates, and supports a separately confirmed revision', async () => {
    const requests: [string, string][] = []
    const payload = buildMetaTemplate(draft)
    const api = metaTemplateAdapter(async (path, token, method = 'GET', body) => {
        assert.equal(token, 'synthetic-token')
        requests.push([path, method])
        if (method === 'GET' && !path.includes('after=')) return { data: [{ id: '31', name: draft.name, language: 'en_US' }],
            paging: { next: 'ignored-provider-url', cursors: { after: 'mock page 2' } } }
        if (method === 'GET') return { data: [{ id: '43', name: draft.name, language: 'en_GB', status: 'REJECTED',
            category: 'UTILITY', components: payload.components }] }
        if (path === '43') {
            assert.deepEqual(body, { components: payload.components })
            return { success: true }
        }
        assert.deepEqual(body, payload)
        return { id: '43', status: 'PENDING', category: 'UTILITY' }
    }, '924', 'synthetic-token')
    const found = await api.lookup(draft.name, draft.locale)
    assert.ok(found)
    assert.equal(metaTemplateMatchesDraft(found.components, draft), true)
    assert.equal(metaTemplateMatchesDraft(found.components, { ...draft, body: 'Different draft' }), false)
    assert.equal((await api.create(draft)).status, 'PENDING')
    assert.equal((await api.edit(found.id, draft)).status, 'UNKNOWN')
    assert.ok(requests[1][0].includes('mock%20page%202'))
    assert.deepEqual(requests.slice(2), [['924/message_templates', 'POST'], ['43', 'POST']])
})

Deno.test('webhook output is deterministic and omits payload and credentials', async () => {
    const event = { message_template_id: '222', event: 'APPROVED', reason: 'private text that should never be copied', token: 'hidden' }
    const parse = () => parseMetaTemplateNotice('111', 'message_template_status_update', event, 1797510000)
    const result = await parse()
    assert.ok(result)
    assert.equal(result.reason, null)
    assert.equal(result.key, (await parse())?.key)
    assert.equal(await parseMetaTemplateNotice('111', 'message_template_status_update', {message_template_id: 1e20}, 1797510000), null)
    assert.equal(await parseMetaTemplateNotice('111', 'messages', event, 1797510000), null)
    assert.doesNotMatch(JSON.stringify(result), /private|hidden/)
    const large = parseMetaWebhookPayload('{"message_template_id":9007199254740993}') as { message_template_id: string }
    assert.equal(large.message_template_id, '9007199254740993')
})

Deno.test('only a fresh matching Utility approval is eligible to send', () => {
    const now = 1797510000000
    const record = { id: 'fixture', revision: 1, draft, localState: 'submitted' as const, providerId: '43',
        providerState: 'APPROVED', providerCategory: 'UTILITY', syncedAt: new Date(now - 1000).toISOString(),
        needsSync: false, reason: null, quality: null }
    assert.ok(templateCanSend(record, now))
    assert.equal(templateState({...record, providerState: 'PENDING', needsSync: true}), 'PENDING')
    for (const change of [{ needsSync: true }, { providerState: 'REJECTED' }, {providerState:'PAUSED'},
        {providerState:'DISABLED'}, {providerState:'UNKNOWN'}, {providerCategory:'MARKETING'},
        {syncedAt:new Date(now - 90000000).toISOString()}]) assert.equal(templateCanSend({...record,...change}, now), false)
})

Deno.test('accepts only official matching Embedded Signup completions and handles cancellation', () => {
    const origin = 'https://www.facebook.com'
    const event = {type:'WA_EMBEDDED_SIGNUP',event:'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING',data:{waba_id:'42'}}
    assert.equal(parseEmbeddedSignupEvent('https://www.facebook.com.example.invalid', event, 'business_app'), null)
    assert.equal(parseEmbeddedSignupEvent(origin, event, 'platform'), null)
    assert.equal(parseEmbeddedSignupEvent(origin, JSON.stringify(event), 'business_app')?.kind, 'complete')
    assert.equal(parseEmbeddedSignupEvent(origin, { ...event, event:'CANCEL' }, 'business_app')?.kind, 'cancelled')
    assert.equal(parseEmbeddedSignupEvent(origin, '{broken', 'business_app'), null)
})

Deno.test('inactive actors and cross-tenant or unentitled membership cannot reach template persistence', async () => {
    function db(data: Record<string, unknown>) {
        return { from(table: string) {
            assert.ok(Object.hasOwn(data, table), 'Unauthorised actor reached ' + table)
            const query = { select: () => query, eq: () => query, maybeSingle: async () => ({ data: data[table], error: null }) }
            return query
        } } as unknown as Parameters<typeof manageWorkspaceTemplates>[0]
    }
    for (const values of [
        { profiles:null, organisation_memberships:{role:'super_admin'}, organisations:{status:'active'} },
        { profiles:{id:'operator'}, organisation_memberships:null, organisations:{status:'active'} },
        { profiles:{id:'operator'}, organisation_memberships:{role:'super_admin'}, organisations:{status:'active',enabled_modules:['Dashboard']} },
    ]) await assert.rejects(manageWorkspaceTemplates(db(values), 'org-fixture','actor-fixture',null,
        'whatsapp_workspace_template_list', {}), (err: unknown) => err instanceof WorkspaceTemplateError && err.status === 403)
})
