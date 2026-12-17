import { createRoot } from 'react-dom/client'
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
createRoot(app).render(<WhatsAppTemplateManagement service={simulatedHost(host)} catalog={[booking]} accountLabel={host} />)
