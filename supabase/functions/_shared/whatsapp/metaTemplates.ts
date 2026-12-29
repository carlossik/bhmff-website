import type { ProviderTemplateSummary, TemplateDraft } from './templates.ts'

export function buildMetaTemplate(draft: TemplateDraft) {
    const components: Record<string, unknown>[] = []
    if (draft.header) components.push({ type: 'HEADER', format: 'TEXT', text: draft.header })
    components.push({
        type: 'BODY', text: draft.body,
        ...(draft.examples.length ? { example: { body_text: [draft.examples.map(example => example.sample)] } } : {}),
    })
    if (draft.footer) components.push({ type: 'FOOTER', text: draft.footer })
    if (draft.quickReplies.length) components.push({
        type: 'BUTTONS', buttons: draft.quickReplies.map(text => ({ type: 'QUICK_REPLY', text })),
    })
    return {
        name: draft.name, language: draft.locale, category: draft.category,
        ...(draft.examples.length ? { parameter_format: 'POSITIONAL' } : {}),
        components,
    }
}

type MetaRequest = (path: string, token: string, method?: string, body?: unknown) => Promise<unknown>
export type MetaTemplateSnapshot = {
    id: string; name: string; language: string; status: string; category: string | null; quality: string | null; components?: unknown[]
}
const record = (value: unknown): Record<string, unknown> =>
    value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
export const metaNumericId = (value: unknown): string | null => {
    if (typeof value !== 'string' && !(typeof value === 'number' && Number.isSafeInteger(value))) return null
    const id = String(value)
    return /^[0-9]{1,32}$/.test(id) ? id : null
}
export const safeProviderCode = (value: unknown, max = 48): string | null =>
    typeof value === 'string' && value.length <= max && /^[A-Z_0-9]+$/.test(value) ? value : null

const fields = 'id,name,language,status,category,quality_score,components'
export function metaTemplateAdapter(request: MetaRequest, wabaId: string, token: string) {
    if (!metaNumericId(wabaId)) throw new Error('Invalid connected account.')
    const endpoint = wabaId + '/message_templates'
    async function* rows(name?: string): AsyncGenerator<MetaTemplateSnapshot> {
        let cursor: string | null = null
        for (let page = 0; page < 20; page++) {
            const data = record(await request(endpoint + '?fields=' + fields + '&limit=100' +
                (name ? '&name=' + encodeURIComponent(name) : '') + (cursor ? '&after=' + encodeURIComponent(cursor) : ''), token))
            if (!Array.isArray(data.data)) throw new Error('Meta returned an unreadable template list.')
            for (const raw of data.data) {
                const item = record(raw)
                const id = metaNumericId(item.id)
                if (!id || typeof item.name !== 'string' || typeof item.language !== 'string') {
                    throw new Error('Meta returned an incomplete template inventory.')
                }
                yield { id, name: item.name, language: item.language, status: safeProviderCode(item.status) ?? 'UNKNOWN',
                    category: safeProviderCode(item.category), quality: safeProviderCode(record(item.quality_score).score),
                    components: Array.isArray(item.components) ? item.components : undefined }
            }
            const paging = record(data.paging)
            if (!paging.next) return
            const next = record(paging.cursors).after
            if (typeof next !== 'string' || !next || next === cursor) break
            cursor = next
        }
        throw new Error('Meta template pagination was incomplete. Try synchronising again.')
    }
    return {
        async lookup(name: string, locale: string): Promise<MetaTemplateSnapshot | null> {
            for await (const item of rows(name)) if (item.name === name && item.language === locale) return item
            return null
        },
        async inventory(catalog: readonly TemplateDraft[] = []): Promise<ProviderTemplateSummary[]> {
            const summaries: ProviderTemplateSummary[] = []
            for await (const item of rows()) {
                const { components: _components, ...summary } = item
                const target = catalog.find(draft => draft.name === item.name && draft.locale === item.language)
                summaries.push(target && item.components && item.category ? { ...summary, compatibility: metaTemplateCanReuse(item, target)
                    ? 'exact' as const : 'different' as const } : summary)
            }
            return summaries
        },
        async edit(id: string, draft: TemplateDraft): Promise<MetaTemplateSnapshot> {
            if (!metaNumericId(id)) throw new Error('Invalid provider template identifier.')
            const item = record(await request(id, token, 'POST', { components: buildMetaTemplate(draft).components }))
            if (item.success !== true && metaNumericId(item.id) !== id) throw new Error('Meta did not confirm the revision.')
            return { id, name: draft.name, language: draft.locale, status: safeProviderCode(item.status) ?? 'UNKNOWN',
                category: safeProviderCode(item.category), quality: null }
        },
        async create(draft: TemplateDraft): Promise<MetaTemplateSnapshot> {
            const item = record(await request(endpoint, token, 'POST', buildMetaTemplate(draft)))
            const id = metaNumericId(item.id)
            if (!id) throw new Error('Meta did not return a template receipt. Synchronise before continuing.')
            return { id, name: draft.name, language: draft.locale, status: safeProviderCode(item.status) ?? 'UNKNOWN',
                category: safeProviderCode(item.category), quality: null }
        },
    }
}

export function metaTemplateMatchesDraft(components: unknown[] | undefined, draft: TemplateDraft): boolean {
    if (!components) return false
    const shape = (component: unknown) => {
        const item = record(component)
        if (item.type === 'BUTTONS') {
            return [item.type, Array.isArray(item.buttons) ? item.buttons.map(button => [record(button).type, record(button).text]) : []]
        }
        return [item.type, item.type === 'HEADER' ? item.format ?? null : null, item.text ?? null]
    }
    return JSON.stringify(components.map(shape)) === JSON.stringify(buildMetaTemplate(draft).components.map(shape))
}

export function metaTemplateCanReuse(snapshot: MetaTemplateSnapshot, draft: TemplateDraft): boolean {
    return snapshot.name === draft.name && snapshot.language === draft.locale
        && snapshot.category === draft.category && metaTemplateMatchesDraft(snapshot.components, draft)
}

export async function parseMetaTemplateNotice(waba: unknown, field: unknown, change: unknown, entryTime: unknown) {
    if (field !== 'message_template_status_update' && field !== 'message_template_quality_update' &&
        field !== 'template_category_update' && field !== 'message_template_components_update') return null
    const wabaId = metaNumericId(waba)
    const item = record(change)
    const templateId = metaNumericId(item.message_template_id)
    const seconds = typeof entryTime === 'number' ? entryTime : NaN
    if (!wabaId || !templateId || !Number.isSafeInteger(seconds) || seconds < 1 || seconds > 4102444800) return null
    const state = safeProviderCode(item.event) ?? 'CHANGED'
    const reason = safeProviderCode(item.reason, 64)
    const at = new Date(seconds * 1000).toISOString()
    const bytes = new TextEncoder().encode(JSON.stringify([
        wabaId, templateId, field, state, reason, at, safeProviderCode(item.new_quality_score), safeProviderCode(item.new_category),
    ]))
    const digest = await crypto.subtle.digest('SHA-256', bytes)
    return { wabaId, templateId, state, reason, at,
        key: Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('') }
}


// Meta can encode a template ID as a JSON number wider than JavaScript's safe
// integer range. Preserve the signed source digits for that field only.
export function parseMetaWebhookPayload(raw: string) {
    return JSON.parse(raw, (key: string, value: unknown, context?: { source?: string }) =>
        key === 'message_template_id' && typeof value === 'number' && context?.source && /^[0-9]{1,32}$/.test(context.source)
            ? context.source : value)
}
