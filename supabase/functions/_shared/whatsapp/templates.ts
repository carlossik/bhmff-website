export const templateCategories = ['UTILITY', 'MARKETING'] as const
export const templateLocales = ['en_GB', 'en_US', 'en'] as const
export type TemplateCategory = typeof templateCategories[number]
export type TemplateLocale = typeof templateLocales[number]

export type TemplateExample = { label: string; sample: string }
export type TemplateDraft = {
    name: string
    purpose: string
    category: TemplateCategory
    locale: TemplateLocale
    body: string
    header: string
    footer: string
    examples: TemplateExample[]
    quickReplies: string[]
    blueprint?: { key: string; revision: number }
}
export type TemplateBlueprint = {
    key: string
    revision: number
    title: string
    eligibility: string
    draft: TemplateDraft
}
export type TemplateState = 'DRAFT' | 'SUBMITTING' | 'UNCONFIRMED' | 'PENDING' | 'APPROVED' | 'REJECTED' |
    'PAUSED' | 'DISABLED' | 'ARCHIVED' | 'UNKNOWN'

export type TemplateRecord = {
    id: string
    revision: number
    draft: TemplateDraft
    localState: 'draft' | 'submitting' | 'unconfirmed' | 'submitted'
    providerState: string | null
    providerCategory: string | null
    providerId: string | null
    reason: string | null
    quality: string | null
    needsSync: boolean
    syncedAt: string | null
}

export const emptyTemplateDraft = (): TemplateDraft => ({
    name: '', purpose: '', category: 'UTILITY', locale: 'en_GB', body: '', header: '', footer: '', examples: [], quickReplies: [],
})

export function templateSlug(value: string): string {
    return value.toLowerCase().trim().replace(/[^a-z0-9]+/g, '_').replace(/^[^a-z]+|_+$/g, '').slice(0, 80)
}

const variablePattern = /\{\{([1-9][0-9]?)\}\}/g
export function templateVariables(body: string): number[] {
    return [...new Set(Array.from(body.matchAll(variablePattern), match => Number(match[1])))]
}

const singleLine = (value: string, max: number) => value.length <= max && !/[\r\n\t{}]/.test(value)
const text = (value: unknown) => typeof value === 'string' ? value.trim() : ''

export function validateTemplate(value: unknown): { draft?: TemplateDraft; errors: string[] } {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return { errors: ['Enter a template.'] }
    const candidate = value as Record<string, unknown>
    const fields = ['name', 'purpose', 'category', 'locale', 'body', 'header', 'footer', 'examples', 'quickReplies']
    const errors: string[] = []
    if (Object.keys(candidate).some(key => key !== 'blueprint' && !fields.includes(key)) || fields.some(key => !(key in candidate))) {
        errors.push('The template includes missing or unsupported fields.')
    }
    if ([candidate.name, candidate.purpose, candidate.body, candidate.header, candidate.footer].some(value => typeof value !== 'string')) {
        errors.push('Enter text for each template field.')
    }
    const draft: TemplateDraft = {
        name: text(candidate.name), purpose: text(candidate.purpose),
        category: candidate.category as TemplateCategory, locale: candidate.locale as TemplateLocale,
        body: text(candidate.body), header: text(candidate.header), footer: text(candidate.footer),
        examples: Array.isArray(candidate.examples) ? candidate.examples.slice(0, 21).map(value => ({
            label: text(value?.label), sample: text(value?.sample),
        })) : [],
        quickReplies: Array.isArray(candidate.quickReplies) ? candidate.quickReplies.slice(0, 4).map(text) : [],
    }
    if (candidate.blueprint !== undefined) {
        const item = candidate.blueprint as Partial<NonNullable<TemplateDraft['blueprint']>> | null
        if (!item || Object.keys(item).length !== 2 || typeof item.key !== 'string' ||
            !/^[a-z][a-z0-9_]{0,79}$/.test(item.key) || typeof item.revision !== 'number' ||
            !Number.isSafeInteger(item.revision) || item.revision < 1) errors.push('The starter template revision is invalid.')
        else draft.blueprint = { key: item.key, revision: item.revision }
    }
    if (!/^[a-z][a-z0-9_]{0,79}$/.test(draft.name)) errors.push('Use a lowercase name with underscores, up to 80 characters.')
    if (!draft.purpose || !singleLine(draft.purpose, 180)) errors.push('Enter a purpose up to 180 characters.')
    if (!templateCategories.includes(draft.category)) errors.push('Choose Utility or Marketing.')
    if (!templateLocales.includes(draft.locale)) errors.push('Choose a supported English locale.')
    if (!draft.body || draft.body.length > 1024 || /[\t]| {5}/.test(draft.body)) {
        errors.push('Enter a message body up to 1,024 characters without tabs or runs of spaces.')
    }
    if (!singleLine(draft.header, 60) || !singleLine(draft.footer, 60)) {
        errors.push('Use single-line header and footer text up to 60 characters, without variables.')
    }
    const variables = templateVariables(draft.body)
    if (/[{}]/.test(draft.body.replace(variablePattern, '')) || variables.length > 20 ||
        variables.some((number, index) => number !== index + 1) ||
        /^\{\{|\}\}$|\}\}\s*\{\{/.test(draft.body)) {
        errors.push('Use sequential positional variables such as {{1}} inside the body, separated by text.')
    }
    if (!Array.isArray(candidate.examples) || draft.examples.length !== variables.length ||
        draft.examples.some(example => !example.label || !example.sample || !singleLine(example.label, 80) || !singleLine(example.sample, 120))) {
        errors.push('Enter a label and fictional sample for each variable.')
    }
    if (!Array.isArray(candidate.quickReplies) || draft.quickReplies.length > 3 ||
        draft.quickReplies.some(reply => !reply || !singleLine(reply, 25)) ||
        new Set(draft.quickReplies.map(reply => reply.toLowerCase())).size !== draft.quickReplies.length) {
        errors.push('Use up to three distinct quick replies of 25 characters or fewer.')
    }
    return errors.length ? { errors } : { draft, errors }
}

export function sampleMessage(draft: TemplateDraft): string {
    return draft.body.replace(variablePattern, (placeholder, position: string) =>
        draft.examples[Number(position) - 1]?.sample.trim() || placeholder)
}

export function templateState(record: TemplateRecord): TemplateState {
    if (record.localState === 'draft') return 'DRAFT'
    if (record.localState === 'submitting') return 'SUBMITTING'
    if (record.localState === 'unconfirmed') return 'UNCONFIRMED'
    if (record.needsSync && record.providerState === 'APPROVED') return 'UNKNOWN'
    switch (record.providerState) {
        case 'APPROVED': case 'PENDING': case 'REJECTED': case 'PAUSED': case 'DISABLED': return record.providerState
        case 'DELETED': case 'ARCHIVED': case 'PENDING_DELETION': return 'ARCHIVED'
        default: return 'UNKNOWN'
    }
}

export function templateCanSend(record: TemplateRecord, now = Date.now()): boolean {
    const age = record.syncedAt ? now - Date.parse(record.syncedAt) : Infinity
    return templateState(record) === 'APPROVED' && record.providerCategory === record.draft.category &&
        record.providerCategory === 'UTILITY' && age >= 0 && age <= 24 * 60 * 60 * 1000
}

export interface TemplateManagementService {
    list(): Promise<TemplateRecord[]>
    save(draft: TemplateDraft, current?: Pick<TemplateRecord, 'id' | 'revision'>): Promise<TemplateRecord>
    submit(current: Pick<TemplateRecord, 'id' | 'revision'>): Promise<TemplateRecord>
    sync(id?: string): Promise<TemplateRecord[]>
    history(id: string): Promise<TemplateReviewEvent[]>
    inventory?(): Promise<ProviderTemplateSummary[]>
}

export type TemplateReviewEvent = {
    at: string
    source: string
    state: string
    reason: string | null
}


export type ProviderTemplateSummary = {
    id: string
    name: string
    language: string
    status: string
    category: string | null
    quality: string | null
    compatibility?: 'exact' | 'different'
}
