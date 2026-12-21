type EventDetails = {
    id: string
    title: string
    starts_at: string
    ends_at: string
    timezone: string
    venue: string
}

function htmlText(value: string) {
    return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;')
}

function calendarText(value: string) {
    return value.replace(/\\/g, '\\\\').replace(/\r\n|\r|\n/g, '\\n')
        .replace(/,/g, '\\,').replace(/;/g, '\\;')
}

function utcCalendarTime(value: string | Date) {
    return new Date(value).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z')
}

function foldCalendarLine(line: string, encoder: TextEncoder) {
    let result = ''
    let length = 0
    for (const char of line) {
        const bytes = encoder.encode(char).length
        if (length + bytes > 75) {
            result += '\r\n '
            length = 1
        }
        result += char
        length += bytes
    }
    return result
}

export function calendarEmailInvitation(event: EventDetails, organisation: string, rsvpUrl: string, now = new Date()) {
    const target = new URL(rsvpUrl)
    if (target.protocol !== 'https:' && target.protocol !== 'http:') throw new Error('Invalid invitation URL.')
    const date = new Intl.DateTimeFormat('en-GB', {
        timeZone: event.timezone, dateStyle: 'full', timeStyle: 'short',
    }).format(new Date(event.starts_at))
    const venue = event.venue || 'To be confirmed'
    const start = utcCalendarTime(event.starts_at)
    const end = utcCalendarTime(event.ends_at)
    const google = new URL('https://calendar.google.com/calendar/render')
    google.search = new URLSearchParams({
        action: 'TEMPLATE', text: event.title, dates: start + '/' + end, location: venue,
    }).toString()
    const encoder = new TextEncoder()
    const calendar = [
        'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//TournamentHQ//Calendar Invitation//EN',
        'BEGIN:VEVENT', 'UID:' + calendarText(event.id) + '@tournamenthq.co.uk',
        'DTSTAMP:' + utcCalendarTime(now), 'DTSTART:' + start, 'DTEND:' + end,
        'SUMMARY:' + calendarText(event.title), 'LOCATION:' + calendarText(venue),
        'END:VEVENT', 'END:VCALENDAR',
    ].map(line => foldCalendarLine(line, encoder)).join('\r\n') + '\r\n'
    return {
        subject: `Invitation: ${event.title.replace(/[\r\n]+/g, ' ')}`,
        body: `${organisation}\nYou’re invited to ${event.title}\n${date}\nVenue: ${venue}\n\nRespond to invite: ${target}\nAdd to Google Calendar: ${google}\nFor Apple Calendar or Outlook, open the attached event.ics file.`,
        emailPresentation: {
            html: `<main style="max-width:560px;margin:0 auto;padding:24px;font:16px Arial,sans-serif;color:#15261a">
                <p style="font-weight:bold;color:#275b35">${htmlText(organisation)}</p>
                <h1 style="font-size:26px">You’re invited</h1>
                <h2 style="font-size:20px">${htmlText(event.title)}</h2>
                <p>${htmlText(date)}<br>Venue: ${htmlText(venue)}</p>
                <p><a style="display:inline-block;background:#215c35;color:white;padding:12px 18px;border-radius:8px" href="${htmlText(target.href)}">Respond to Invite</a></p>
                <p><a href="${htmlText(google.href)}">Add to Google Calendar</a></p>
                <p>For Apple Calendar or Outlook, open the attached event.ics file.</p>
                <p style="font-size:13px;color:#42634d">Sent via TournamentHQ</p>
            </main>`,
            attachments: [{ filename: 'event.ics', content: btoa(String.fromCharCode(...encoder.encode(calendar))) }],
        },
    }
}
