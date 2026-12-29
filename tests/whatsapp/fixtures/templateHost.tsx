import { masterWhatsAppCatalogue } from '../../../supabase/functions/_shared/whatsapp/masterCatalogue'
import { createRoot } from 'react-dom/client'
import { WhatsAppConnectionReadiness, type ControlledTestStatus } from '../../../src/features/whatsapp/WhatsAppConnectionReadiness'
import { WhatsAppTemplateManagement } from '../../../src/features/whatsapp/WhatsAppTemplateManagement'
import { emptyTemplateDraft, type TemplateBlueprint, type TemplateManagementService, type TemplateRecord } from '../../../supabase/functions/_shared/whatsapp/templates'

const booking: TemplateBlueprint = {
    key: 'booking_confirmation', revision: 1, title: 'Booking confirmation', eligibility: 'A fictional adult customer.',
    draft: { ...emptyTemplateDraft(), name: 'booking_confirmation', purpose: 'Confirm an already scheduled booking.',
        body: 'Hello {{1}}, your appointment is confirmed. See you soon.',
        examples: [{ label: 'Customer', sample: 'Taylor' }] },
}

function simulatedHost(hostId: string): TemplateManagementService {
    let entries: TemplateRecord[] = []
    return {
        async list() { return entries },
        async save(draft, current) {
            const item: TemplateRecord = { id: current?.id ?? hostId + '-1', revision: (current?.revision ?? 0) + 1, draft,
                localState: 'draft', providerId: null, providerCategory: null, providerState: null,
                quality: null, reason: null, needsSync: false, syncedAt: null }
            entries = [item]
            return item
        },
        async submit(current) {
            const found = entries.find(item => item.id === current.id && item.revision === current.revision)
            if (!found) throw new Error('Revision unavailable.')
            const item = { ...found, localState: 'submitted' as const, providerId: '71', providerCategory: 'UTILITY', providerState: 'PENDING' }
            entries = [item]
            return item
        },
        async sync() {
            entries = entries.map(item => ({ ...item, providerState: 'REJECTED', reason: 'META_REVIEW_REJECTED',
                syncedAt: '2026-12-17T16:00:00.000Z', needsSync: false }))
            return entries
        },
        async history() {
            return [{ at: '2026-12-17T16:00:00.000Z', source: 'webhook', state: 'REJECTED', reason: 'META_REVIEW_REJECTED' }]
        },
    }
}
const app = document.getElementById('root')
if (!app) throw new Error('Missing fixture host')
const host = new URLSearchParams(window.location.search).get('host') === 'second' ? 'Second host' : 'First host'
if (new URLSearchParams(window.location.search).has('catalogue')) {
    const status = host === 'Second host' ? 'PENDING' : 'APPROVED'
    const service = { ...simulatedHost(host), async inventory() {
        return [{ id: '71', name: 'payment_due_reminder', language: 'en_GB', status, category: 'UTILITY',
            quality: null, compatibility: 'exact' as const }]
    }}
    createRoot(app).render(<WhatsAppTemplateManagement service={service} catalog={masterWhatsAppCatalogue}
        accountLabel={host === 'Second host' ? 'Synthetic customer-owned WABA' : 'Synthetic managed WABA'} />)
} else if (new URLSearchParams(window.location.search).has('readiness')) {
    let result: ControlledTestStatus = { configured: true, recipientEnding: '0456' }
    const approved: TemplateRecord = { id: 'approved-fixture', revision: 1, draft: booking.draft, localState: 'submitted',
        providerId: '12', providerState: 'APPROVED', providerCategory: 'UTILITY', quality: 'GREEN', reason: null,
        needsSync: false, syncedAt: new Date().toISOString() }
    const service = { ...simulatedHost(host), async list() { return [approved] } }
    createRoot(app).render(<WhatsAppConnectionReadiness accountLabel={host} connected ready service={service}
        getStatus={async () => {
            if (result.outcome === 'recorded') result = { ...result, delivery: 'delivered', reply: true, canActivate: !result.activated }
            return result
        }}
        send={async id => {
            if (id !== approved.id || result.outcome) throw new Error('Duplicate or incorrect test attempt.')
            result = { ...result, outcome: 'recorded' }
            return result
        }}
        activate={async () => {
            if (!result.canActivate) throw new Error('Await delivery and reply.')
            result = { ...result, activated: true, canActivate: false }
            return result
        }} />)
} else createRoot(app).render(<WhatsAppTemplateManagement service={simulatedHost(host)} catalog={[booking]} accountLabel={host} />)
