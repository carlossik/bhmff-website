import { communicationsService } from './communicationsService'
import { launchEmbeddedSignup, prepareEmbeddedSignup, type PreparedWhatsAppSignup, type SignupSession } from '../features/whatsapp/embeddedSignup'
import type { ControlledTestStatus } from '../features/whatsapp/WhatsAppConnectionReadiness'
import type { ProviderTemplateSummary, TemplateManagementService, TemplateRecord, TemplateReviewEvent } from '../../supabase/functions/_shared/whatsapp/templates'

export type WhatsAppConnectionStatus = {
    setupAvailable: boolean
    connected: boolean
    ready: boolean
    canManage: boolean
    canRefreshToken?: boolean
    sender: { displayPhoneNumber: string; verifiedName: string; onboardingMode: 'business_app' | 'platform'; tokenExpiresAt: string | null } | null
}
export type WhatsAppTemplate = {
    name: string
    language: string
    category: string
    components: { type: string; format?: string; text?: string }[]
}
export type WhatsAppCustomerReadiness = {
    assignment: 'found' | 'missing' | 'unverified'
    webhookSubscription?: 'subscribed' | 'missing' | 'unverified'
    tasks: string[]
    diagnostics?: { operation: string; method: string; fields: string; message: string; failure: {
        kind: string; http_status?: number; code?: number; subcode?: number; trace_id?: string
    }}[]
    accountHealthErrors?: { entity: string; code: number; description?: string; possibleSolution?: string }[]
    senderHealthErrors?: { entity: string; code: number; description?: string; possibleSolution?: string }[]
    coexistence?: { isOnBusinessApp: boolean | null; platformType: string }
    credential?: { source: string; valid: boolean | null; appMatches: boolean | null; grantedScopes: string[];
        granularManagement: string; granularMessaging: string; expiresAtUnix?: number | null }
    accountHealth: string
    senderHealth: string
    accountSipCalling?: string
    senderSipCalling?: string
    senderStatus: string
    onboarding?: { lastSuccessfulCheck: string | null; activatedAt: string | null }
    billingConfirmation?: { confirmedAt: string | null; paymentRestriction: boolean; canConfirm: boolean }
    funding: 'linked' | 'not_returned' | 'unverified'
}
export const whatsAppConnectionService = {
    status: (organisationId: string, competitionId?: string) => communicationsService.whatsAppAction<WhatsAppConnectionStatus>(organisationId, 'whatsapp_status', { competitionId }),
    templates: async (organisationId: string, competitionId?: string, whatsappSenderModel?: 'managed_shared'): Promise<WhatsAppTemplate[]> => {
        const result = await communicationsService.whatsAppAction<{ templates: WhatsAppTemplate[] }>(organisationId, 'whatsapp_templates', { competitionId, whatsappSenderModel })
        return result.templates
    },
    customerReadiness: (organisationId: string, competitionId?: string) =>
        communicationsService.whatsAppAction<WhatsAppCustomerReadiness>(organisationId, 'whatsapp_customer_readiness', { competitionId }),
    confirmCustomerBilling: (organisationId: string) =>
        communicationsService.whatsAppAction<WhatsAppCustomerReadiness>(organisationId, 'whatsapp_confirm_customer_billing', { confirmed: true }),
    refreshToken: (organisationId: string, accessToken: string, competitionId?: string) => communicationsService.whatsAppAction<{ updated: boolean }>(organisationId, 'whatsapp_refresh_token', { accessToken, competitionId }),
    disconnect: (organisationId: string, competitionId?: string) => communicationsService.whatsAppAction(organisationId, 'whatsapp_disconnect', { competitionId }),
    controlledTest(organisationId: string, competitionId?: string) {
        return {
            getStatus: () => communicationsService.whatsAppAction<ControlledTestStatus>(organisationId, 'whatsapp_controlled_test_status', { competitionId }),
            activate: () => communicationsService.whatsAppAction<ControlledTestStatus>(organisationId, 'whatsapp_controlled_test_activate',
                { competitionId, confirmed: true }),
            send: (id: string) => communicationsService.whatsAppAction<ControlledTestStatus>(organisationId, 'whatsapp_controlled_test_send',
                { id, competitionId, confirmed: true }),
        }
    },
    workspaceTemplates(organisationId: string, competitionId?: string): TemplateManagementService {
        const call = <T>(action: string, input: Record<string, unknown> = {}) =>
            communicationsService.whatsAppAction<T>(organisationId, 'whatsapp_workspace_template_' + action, { ...input, competitionId })
        return {
            inventory: async () => (await call<{ templates: ProviderTemplateSummary[] }>('inventory')).templates,
            list: async () => (await call<{ templates: TemplateRecord[] }>('list')).templates,
            save: async (draft, current) => (await call<{ template: TemplateRecord }>('save', {
                draft, ...(current ? { id: current.id, revision: current.revision } : {}),
            })).template,
            submit: async current => (await call<{ template: TemplateRecord }>('submit', {
                id: current.id, revision: current.revision, confirmed: true,
            })).template,
            sync: async id => (await call<{ templates: TemplateRecord[] }>('sync', id ? { id } : {})).templates,
            history: async id => (await call<{ events: TemplateReviewEvent[] }>('history', { id })).events,
        }
    },
    async prepare(organisationId: string, onboardingMode: 'business_app' | 'platform', competitionId?: string) {
        const signup = await communicationsService.whatsAppAction<SignupSession>(organisationId, 'whatsapp_begin', { onboardingMode, competitionId })
        return prepareEmbeddedSignup(signup, onboardingMode)
    },
    connect(organisationId: string, prepared: PreparedWhatsAppSignup, competitionId?: string) {
        return launchEmbeddedSignup(prepared, completion => communicationsService.whatsAppAction(
            organisationId, 'whatsapp_connect', { ...completion, competitionId, ownershipConfirmed: true },
        ))
    },
}

export function whatsAppTemplateFields(template: WhatsAppTemplate): string[] {
    return template.components.flatMap((component) => [...new Set(
        [...(component.text ?? '').matchAll(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g)].map((match) => `${component.type.toLowerCase()}:${match[1]}`),
    )])
}
export function previewWhatsAppTemplate(template: WhatsAppTemplate, parameters: Record<string, string>): string {
    return template.components.map((component) => (component.text ?? '').replace(
        /\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (match, name: string) => parameters[`${component.type.toLowerCase()}:${name}`] || match,
    )).join('\n\n')
}
