import { masterWhatsAppCatalogue } from './whatsapp/masterCatalogue.ts'
import type { SupabaseClient } from 'npm:@supabase/supabase-js@^2'
import { connectionReady, decryptToken, listWhatsAppTemplates, metaRequest, MetaRequestError, type WhatsAppConnection } from './clubWhatsApp.ts'
import { templateCanSend, validateTemplate, type TemplateDraft, type TemplateRecord } from './whatsapp/templates.ts'
import { metaTemplateAdapter, metaTemplateCanReuse, metaTemplateMatchesDraft, type MetaTemplateSnapshot } from './whatsapp/metaTemplates.ts'

export const workspaceTemplateActions = [
    'whatsapp_workspace_template_list', 'whatsapp_workspace_template_save', 'whatsapp_workspace_template_submit',
    'whatsapp_workspace_template_sync', 'whatsapp_workspace_template_history', 'whatsapp_workspace_template_inventory',
] as const
export type WorkspaceTemplateAction = typeof workspaceTemplateActions[number]

type Row = {
    id: string; organisation_id: string; waba_id: string; name: string; locale: string;
    revision: number; draft: TemplateDraft; local_state: TemplateRecord['localState'];
    provider_id: string | null; provider_state: string | null; provider_category: string | null;
    quality: string | null; reason: string | null; needs_sync: boolean; synced_at: string | null;
    observed_at: string | null; updated_at: string;
}

export class WorkspaceTemplateError extends Error {
    constructor(readonly status: number, message: string) { super(message) }
}
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
function templateId(value: unknown): string {
    if (typeof value !== 'string' || !uuid.test(value)) throw new WorkspaceTemplateError(400, 'Choose a valid template.')
    return value
}
function revision(value: unknown): number {
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1) {
        throw new WorkspaceTemplateError(400, 'Reload the template before continuing.')
    }
    return value
}
const present = (row: Row): TemplateRecord => ({
    id: row.id, revision: row.revision, draft: row.draft, localState: row.local_state, providerId: row.provider_id,
    providerState: row.provider_state, providerCategory: row.provider_category, reason: row.reason,
    quality: row.quality, needsSync: row.needs_sync, syncedAt: row.synced_at,
})

export async function verifyWorkspaceTemplateAccess(admin: SupabaseClient, organisationId: string, userId: string | null, connection: WhatsAppConnection | null) {
    const [profile, membership, organisation] = await Promise.all([
        userId ? admin.from('profiles').select('id').eq('id', userId).eq('active', true).maybeSingle() : { data: null, error: null },
        userId ? admin.from('organisation_memberships').select('role').eq('organisation_id', organisationId)
            .eq('user_id', userId).eq('active', true).maybeSingle() : { data: null, error: null },
        admin.from('organisations').select('status,enabled_modules').eq('id', organisationId).maybeSingle(),
    ])
    if (profile.error || membership.error || organisation.error) throw new WorkspaceTemplateError(503, 'Unable to verify workspace permissions.')
    const modules = organisation.data?.enabled_modules
    if ((userId && (!profile.data || membership.data?.role !== 'super_admin')) || organisation.data?.status !== 'active' ||
        (Array.isArray(modules) && modules.length > 0 && !modules.includes('Communications') && !modules.includes('Competition Communications'))) {
        throw new WorkspaceTemplateError(403, 'A workspace administrator with Communications access is required.')
    }
    if (!connection || !connectionReady(connection) || connection.organisation_id !== organisationId) {
        throw new WorkspaceTemplateError(409, 'Connect or reconnect the customerâ€™s WhatsApp account.')
    }
    await verifyTemplateAccount(admin, connection)
    return connection
}

async function verifyTemplateAccount(admin: SupabaseClient, connection: WhatsAppConnection) {
    const organisationId = connection.organisation_id
    const platformWaba = Deno.env.get('PLATFORM_CUSTOMER_META_WABA_ID')?.trim()
    const platformNumber = Deno.env.get('PLATFORM_CUSTOMER_META_PHONE_NUMBER_ID')?.trim()
    if (connection.waba_id === platformWaba || connection.waba_id === '1069738962552805' ||
        connection.phone_number_id === platformNumber || connection.phone_number_id === '1338033572733418') {
        throw new WorkspaceTemplateError(403, 'The platform sender is managed separately.')
    }
    const other = await admin.from('organisation_whatsapp_connections').select('organisation_id')
        .eq('waba_id', connection.waba_id).neq('organisation_id', organisationId).limit(1)
    if (other.error) throw new WorkspaceTemplateError(503, 'Unable to verify ownership of the connected account.')
    if (other.data?.length) throw new WorkspaceTemplateError(409, 'This WhatsApp account is connected to multiple workspaces. Review ownership first.')
}

export async function manageWorkspaceTemplates(admin: SupabaseClient, organisationId: string, userId: string | null,
    connection: WhatsAppConnection | null, action: WorkspaceTemplateAction, input: Record<string, unknown>) {
    if (userId === null && (action !== 'whatsapp_workspace_template_sync' || typeof input.id !== 'string')) {
        throw new WorkspaceTemplateError(403, 'Background access is limited to reconciling an existing template.')
    }
    const connected = await verifyWorkspaceTemplateAccess(admin, organisationId, userId, connection)
    const account = connected.waba_id
    const table = () => admin.from('whatsapp_workspace_templates')
    const select = () => table().select('*').eq('organisation_id', organisationId).eq('waba_id', account)
    const update = (values: Record<string, unknown>) => table().update(values).eq('organisation_id', organisationId).eq('waba_id', account)
    const load = async (id: string): Promise<Row> => {
        const { data, error } = await select().eq('id', id).maybeSingle()
        if (error) throw new WorkspaceTemplateError(503, 'Unable to read the template.')
        if (!data) throw new WorkspaceTemplateError(404, 'Template unavailable in this workspace.')
        return data as Row
    }
    const list = async (): Promise<Row[]> => {
        const { data, error } = await select().order('updated_at', { ascending: false }).limit(200)
        if (error) throw new WorkspaceTemplateError(503, 'Unable to list workspace templates.')
        return (data ?? []) as Row[]
    }
    const provider = async () => metaTemplateAdapter(metaRequest, account, await decryptToken(connected))
    async function history(row: Row, state: string, reason: string | null = null) {
        const { error } = await admin.from('whatsapp_template_review_events')
            .insert({ template_id: row.id, revision: row.revision, source: 'reconciliation', state, reason, actor_id: userId })
        if (error) throw new WorkspaceTemplateError(503, 'Unable to record template review history.')
    }
    async function recordSnapshot(row: Row, snapshot: MetaTemplateSnapshot, started: string, confirmed: boolean) {
        const reason = snapshot.status === 'REJECTED' ? 'META_REVIEW_REJECTED' : null
        const query = update({
            local_state: 'submitted', provider_id: snapshot.id, provider_state: snapshot.status,
            provider_category: snapshot.category, quality: snapshot.quality, synced_at: started,
            reason, needs_sync: !confirmed, updated_at: started,
        }).eq('id', row.id).eq('revision', row.revision).eq('local_state', row.local_state)
        const result = await (row.observed_at ? query.eq('observed_at', row.observed_at) : query.is('observed_at', null))
            .select('*').maybeSingle()
        if (result.error) throw new WorkspaceTemplateError(503, 'Template review could not be recorded. Synchronise before retrying.')
        if (!result.data) return load(row.id)
        if (row.local_state !== 'submitted' || row.provider_state !== snapshot.status ||
            row.provider_category !== snapshot.category || row.quality !== snapshot.quality) {
            await history(row, snapshot.status, reason)
        }
        if (confirmed && ['APPROVED', 'REJECTED'].includes(snapshot.status)) {
            const { data: owners, error: ownerError } = await admin.from('organisation_memberships').select('user_id')
                .eq('organisation_id', organisationId).eq('active', true).eq('role', 'super_admin')
            if (ownerError) {
                await update({ needs_sync: true }).eq('id', row.id).eq('revision', row.revision).eq('synced_at', started)
                throw new WorkspaceTemplateError(503, 'Template status saved. Notification check could not finish.')
            }
            if (owners?.length) {
                const { error: noticeError } = await admin.from('admin_notifications').upsert(owners.map(owner => ({
                    recipient_id: owner.user_id, organisation_id: organisationId, scope: 'club',
                    kind: snapshot.status === 'APPROVED' ? 'communications.club.template.approved' : 'communications.club.template.rejected',
                    target_id: row.id, source_key: row.id + ':' + row.revision + ':' + snapshot.status,
                })), { onConflict: 'recipient_id,scope,kind,source_key', ignoreDuplicates: true })
                if (noticeError) {
                    await update({ needs_sync: true }).eq('id', row.id).eq('revision', row.revision).eq('synced_at', started)
                    throw new WorkspaceTemplateError(503, 'Template status saved. Notification delivery could not finish.')
                }
            }
        }
        return result.data as Row
    }

    if (action === 'whatsapp_workspace_template_inventory') return { templates: await (await provider()).inventory(masterWhatsAppCatalogue.map(item => item.draft)) }
    if (action === 'whatsapp_workspace_template_list') return { templates: (await list()).map(present) }
    if (action === 'whatsapp_workspace_template_history') {
        const row = await load(templateId(input.id))
        const { data, error } = await admin.from('whatsapp_template_review_events').select('at,source,state,reason')
            .eq('template_id', row.id).order('at', { ascending: false }).order('id', { ascending: false }).limit(100)
        if (error) throw new WorkspaceTemplateError(503, 'Unable to load review history.')
        return { events: data ?? [] }
    }
    if (action === 'whatsapp_workspace_template_save') {
        const validation = validateTemplate(input.draft)
        const draft = validation.draft
        if (!draft) throw new WorkspaceTemplateError(400, validation.errors.join(' '))
        const values = { name: draft.name, locale: draft.locale, draft, updated_at: new Date().toISOString() }
        const old = input.id === undefined ? null : await load(templateId(input.id))
        if (old && (old.revision !== revision(input.revision) ||
            (old.local_state !== 'draft' && !(old.local_state === 'submitted' && old.provider_state === 'REJECTED' && !old.needs_sync)))) {
            throw new WorkspaceTemplateError(409, 'Only drafts and current rejected templates can be revised.')
        }
        if (old?.provider_id && (draft.name !== old.name || draft.locale !== old.locale || draft.category !== old.draft.category)) {
            throw new WorkspaceTemplateError(400, 'A revision keeps its existing name, locale and category. Create a new template to change them.')
        }
        const query = old
            ? update({ ...values, local_state: 'draft', revision: old.revision + 1, reason: null, needs_sync: false })
                .eq('id', old.id).eq('revision', old.revision).eq('local_state', old.local_state)
            : table().insert({ ...values, organisation_id: organisationId, waba_id: account })
        const { data, error } = await query.select('*').maybeSingle()
        if (error?.code === '23505') throw new WorkspaceTemplateError(409, 'This workspace already has a template with that name and locale.')
        if (error) throw new WorkspaceTemplateError(503, 'Could not save the draft.')
        if (!data) throw new WorkspaceTemplateError(409, 'The template changed. Reload it before editing.')
        return { template: present(data as Row) }
    }
    if (action === 'whatsapp_workspace_template_sync') {
        const selected = input.id === undefined ? (await list()).filter(row =>
            row.local_state === 'unconfirmed' || row.local_state === 'submitted').slice(0, 15) : [await load(templateId(input.id))]
        if (!selected.length) return { templates: (await list()).map(present) }
        const meta = await provider()
        for (const row of selected) {
            if (row.local_state !== 'unconfirmed' && row.local_state !== 'submitted' && row.local_state !== 'submitting') continue
            if (row.local_state === 'submitting' && Date.now() - Date.parse(row.updated_at) < 120000) continue
            const started = new Date().toISOString()
            const snapshot = await meta.lookup(row.name, row.locale)
            if (!snapshot || (row.provider_id && row.provider_id !== snapshot.id) ||
                !metaTemplateMatchesDraft(snapshot.components, row.draft)) {
                const { error } = await update({ local_state: row.local_state === 'submitted' ? 'submitted' : 'unconfirmed',
                    needs_sync: true, reason: snapshot ? 'PROVIDER_CONTENT_CHANGED' : 'PROVIDER_RECORD_UNCONFIRMED' }).eq('id', row.id).eq('revision', row.revision).eq('local_state', row.local_state)
                if (error) throw new WorkspaceTemplateError(503, 'Unable to record reconciliation.')
                continue
            }
            await recordSnapshot(row, snapshot, started, true)
        }
        return { templates: (await list()).map(present) }
    }

    const id = templateId(input.id)
    const requestedRevision = revision(input.revision)
    if (input.confirmed !== true) throw new WorkspaceTemplateError(400, 'Review and confirm this template before submission.')
    const old = await load(id)
    if (old.revision !== requestedRevision || old.local_state !== 'draft') {
        throw new WorkspaceTemplateError(409, 'This revision was already claimed or changed. Synchronise its review status.')
    }
    const draft = validateTemplate(old.draft).draft
    if (!draft) throw new WorkspaceTemplateError(400, 'This draft needs validation before submission.')
    const meta = await provider()
    const previous = await meta.lookup(old.name, old.locale)
    if (!old.provider_id && previous) {
        if (!metaTemplateCanReuse(previous, draft) || !['APPROVED', 'PENDING'].includes(previous.status)) {
            throw new WorkspaceTemplateError(409, 'Review the existing Meta copy. Its content, category or approval status prevents reuse.')
        }
        const saved = await recordSnapshot(old, previous, new Date().toISOString(), true)
        return { template: present(saved) }
    }
    if (old.provider_id && (!previous || previous.id !== old.provider_id || previous.status !== 'REJECTED')) {
        throw new WorkspaceTemplateError(409, 'Meta no longer marks this template rejected. Synchronise before making another change.')
    }

    const { data, error } = await admin.rpc('claim_whatsapp_template_submission', {
        p_org: organisationId, p_waba: account, p_id: id, p_revision: requestedRevision, p_actor: userId,
    }).maybeSingle()
    if (error) throw new WorkspaceTemplateError(503, 'Unable to reserve the submission.')
    if (!data) throw new WorkspaceTemplateError(409, 'This revision was already claimed or changed.')
    const claimed = data as Row
    let snapshot: MetaTemplateSnapshot
    try {
        snapshot = old.provider_id ? await meta.edit(old.provider_id, draft) : await meta.create(draft)
    } catch (cause) {
        const definite = cause instanceof MetaRequestError && cause.providerHttpStatus >= 400 &&
            cause.providerHttpStatus < 500 && cause.providerHttpStatus !== 408 && cause.providerHttpStatus !== 429 &&
            ![4, 17, 32, 613, 130429, 131056].includes(cause.diagnostics.code ?? 0)
        const reason = definite ? 'META_REJECTED_REQUEST' : 'PROVIDER_RECORD_UNCONFIRMED'
        const failedUpdate = await update({
            local_state: definite ? 'draft' : 'unconfirmed', needs_sync: !definite,
            revision: definite ? claimed.revision + 1 : claimed.revision, reason,
        }).eq('id', id).eq('revision', claimed.revision).eq('local_state', 'submitting')
        if (!failedUpdate.error) await history(claimed, definite ? 'REQUEST_REJECTED' : 'UNCONFIRMED', reason)
        const rejection = cause instanceof MetaRequestError ? cause.diagnostics : null
        if (rejection) {
            // Log only validated metadata. Provider text can contain request data.
            console.warn('whatsapp_template_submission_rejected', {
                template_id: id, revision: claimed.revision,
                http_status: rejection.http_status, code: rejection.code,
                subcode: rejection.subcode, trace_id: rejection.trace_id,
            })
        }
        if (!definite || !rejection) {
            throw new WorkspaceTemplateError(503, 'The submission outcome is uncertain. Check the template in Meta before trying again.')
        }
        const guidance = rejection.code === 10 || rejection.code === 200
            ? 'Check that the connected WhatsApp account permits template management.'
            : rejection.code === 190
                ? 'Ask an account administrator to check the authorised WhatsApp connection.'
                : rejection.code === 100
                    ? 'Review the template language, examples and buttons against Meta’s requirements.'
                    : 'Check the template and account in WhatsApp Manager before submitting again.'
        const reference = [
            `HTTP ${rejection.http_status}`,
            rejection.code && `code ${rejection.code}`,
            rejection.subcode && `subcode ${rejection.subcode}`,
            rejection.trace_id && `trace ${rejection.trace_id}`,
        ].filter(Boolean).join(', ')
        throw new WorkspaceTemplateError(409, `Meta declined this template submission (${reference}). ${guidance}`)
    }
    return { template: present(await recordSnapshot(claimed, snapshot, new Date().toISOString(), false)) }
}


// The existing provider lookup stays authoritative for external templates. Managed
// templates must also have a current, workspace-owned approval with its original category.
export async function listSendableWorkspaceTemplates(admin: SupabaseClient, connection: WhatsAppConnection) {
    await verifyTemplateAccount(admin, connection)
    const approved = await listWhatsAppTemplates(connection)
    const { data, error } = await admin.from('whatsapp_workspace_templates').select('*')
        .eq('organisation_id', connection.organisation_id).eq('waba_id', connection.waba_id)
    if (error && ['42P01', 'PGRST205'].includes(error.code)) return approved
    if (error) throw new WorkspaceTemplateError(503, 'Unable to confirm customer template approvals.')
    const managed = new Map((data as Row[]).map(row => [row.name + ':' + row.locale, present(row)]))
    return approved.filter(template => {
        const item = managed.get(template.name + ':' + template.language)
        return !item || (templateCanSend(item) && metaTemplateMatchesDraft(template.components, item.draft))
    })
}

export async function eligibleControlledTemplate(admin: SupabaseClient, connection: WhatsAppConnection, value: unknown) {
    const id = templateId(value)
    const { data, error } = await admin.from('whatsapp_workspace_templates').select('*').eq('id', id)
        .eq('organisation_id', connection.organisation_id).eq('waba_id', connection.waba_id).maybeSingle()
    if (error) throw new WorkspaceTemplateError(503, 'Unable to verify the selected template.')
    if (!data || !templateCanSend(present(data as Row))) {
        throw new WorkspaceTemplateError(409, 'Select a current approved Utility template.')
    }
    return present(data as Row)
}
