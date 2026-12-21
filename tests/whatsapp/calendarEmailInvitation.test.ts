import { calendarEmailInvitation } from '../../supabase/functions/_shared/calendarEmailInvitation.ts'

Deno.test('branded event email keeps the RSVP token out of calendar exports', () => {
    const invitation = calendarEmailInvitation({
        id: 'synthetic-event',
        title: 'Training <script>\nBEGIN:VALARM',
        starts_at: '2027-01-09T10:00:00Z',
        ends_at: '2027-01-09T11:30:00Z',
        timezone: 'Europe/London',
        venue: 'Synthetic field, pitch 1',
    }, 'Synthetic & Club', 'https://example.invalid/calendar/respond#token=private-fixture',
    new Date('2027-01-01T00:00:00Z'))
    const { html, attachments } = invitation.emailPresentation
    if (!html.includes('Respond to Invite') || !html.includes('Add to Google Calendar') ||
        !html.includes('Synthetic &amp; Club') || html.includes('<script>')) {
        throw new Error('Invitation HTML did not contain the escaped branded content and both actions.')
    }
    if (!html.includes('#token=private-fixture') || html.match(/private-fixture/g)?.length !== 1)
        throw new Error('RSVP token leaked outside the response action.')
    const calendar = new TextDecoder().decode(Uint8Array.from(atob(attachments[0].content), char => char.charCodeAt(0)))
    if (attachments[0].filename !== 'event.ics' || !calendar.includes('DTSTART:20270109T100000Z\r\n') ||
        !calendar.includes('DTEND:20270109T113000Z\r\n') || calendar.includes('\r\nBEGIN:VALARM') ||
        calendar.includes('private-fixture')) {
        throw new Error('Calendar attachment has invalid dates or an unexpected payload.')
    }
})
