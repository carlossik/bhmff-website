export const clubFixtureWhatsAppBody = 'Your scheduled fixture has been updated.\n\nMatch: {{1}}\nDate: {{2}}\nKick-off: {{3}}\nVenue: {{4}}\n\nPlease check these updated details before travelling.'

export function clubFixtureWhatsAppDetails(fixture: {
    id: string; fixture_date: string | null; kickoff_time: string | null; home_away: string
    venue_name: string | null; venue_address: string | null
}, team: string, opponent: string) {
    return {
        id:fixture.id,
        match:team && opponent ? (fixture.home_away==='away' ? `${opponent} vs ${team}` : `${team} vs ${opponent}`) : '',
        date:fixture.fixture_date ? new Intl.DateTimeFormat('en-GB',{
            day:'numeric',month:'long',year:'numeric',timeZone:'Europe/London',
        }).format(new Date(fixture.fixture_date+'T12:00:00Z')) : '',
        kickoff:fixture.kickoff_time?.slice(0,5) ?? '',
        venue:[fixture.venue_name,fixture.venue_address].filter(Boolean).join(', '),
    }
}

export function clubFixtureWhatsAppParameters(fixture: ReturnType<typeof clubFixtureWhatsAppDetails>) {
    return {'body:1':fixture.match,'body:2':fixture.date,'body:3':fixture.kickoff,'body:4':fixture.venue}
}
