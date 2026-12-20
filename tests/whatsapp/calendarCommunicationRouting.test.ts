import { selectDeliveryChannels } from '../../supabase/functions/_shared/communicationRouting.ts'
import { sessionReminderText } from '../../supabase/functions/_shared/calendarReminders.ts'

Deno.test('routing respects eligibility, explicit mode and preferred channel', () => {
    const checks = [
        [selectDeliveryChannels('automatic', { email: true, whatsapp: false }, 'whatsapp'), ['email']],
        [selectDeliveryChannels('automatic', { email: true, whatsapp: true }, 'whatsapp'), ['whatsapp']],
        [selectDeliveryChannels('preferred', { email: true, whatsapp: false }, 'whatsapp'), []],
        [selectDeliveryChannels('whatsapp', { email: true, whatsapp: false }), []],
        [selectDeliveryChannels('both', { email: true, whatsapp: true }), ['email', 'whatsapp']],
        [selectDeliveryChannels('email', { email: false, whatsapp: true }), []],
    ]
    for (const [actual, expected] of checks) {
        if (actual.join(',') !== expected.join(',')) throw new Error(`Expected ${expected}, got ${actual}`)
    }
})

Deno.test('email invitation supplies three explicit-confirmation choices', () => {
    const link = 'https://example.invalid/calendar/respond#token=synthetic'
    const event = { title: 'Training', starts_at: '2027-01-09T10:00:00Z', timezone: 'Europe/London', venue: '' }
    const message = sessionReminderText(event, 'Synthetic club', link)
    for (const choice of ['yes', 'no', 'maybe']) {
        if (!message.includes(`${link}&response=${choice}`)) throw new Error(`Missing ${choice} confirmation link`)
    }
    if (sessionReminderText(event, 'Synthetic club', null).includes('#token=')) throw new Error('Follow-up must not create a link')
})
