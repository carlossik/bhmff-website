import { deepStrictEqual as assertEquals } from 'node:assert/strict'

let handler: (request: Request) => Promise<Response>
const serve = Deno.serve
;(Deno as any).serve = (callback: typeof handler) => { handler = callback }
try {
    await import('../../supabase/functions/fixture-rsvp-admin/index.ts')
} finally {
    ;(Deno as any).serve = serve
}

const id = (suffix: number) => '00000000-0000-4000-8000-' + String(suffix).padStart(12, '0')
const [org, fixture, team, season, member, player, staff, requestId, recipientId] = Array.from({ length: 9 }, (_, i) => id(i + 1))
const playerEmail = 'player@example.invalid'
const guardianEmail = 'guardian@example.invalid'

Deno.test('Fixture RSVP preview and reminder use only the current verified youth guardian', async () => {
    const originalFetch = globalThis.fetch
    const environment = {
        SUPABASE_URL: 'http://localhost:54321', SUPABASE_SERVICE_ROLE_KEY: 'local',
        RESEND_API_KEY: 'synthetic', THQ_EMAIL_FROM: 'club@example.invalid',
    }
    const previous = Object.fromEntries(Object.keys(environment).map(key => [key, Deno.env.get(key)]))
    for (const [key, value] of Object.entries(environment)) Deno.env.set(key, value)
    let ageGroup: string | null = 'U15'
    let activeStaff = true
    let guardian: 'current' | 'missing' | 'revoked_before_submission' = 'current'
    let guardianReads = 0
    let tokenWrites = 0
    const sends: string[] = []
    const requestRow = { id: requestId, organisation_id: org, fixture_id: fixture, team_id: team, season_id: season,
        response_deadline: null, message_note: null, status: 'active', sent_at: '2026-12-29T10:00:00Z' }
    const stored = { id: recipientId, request_id: requestId, squad_member_id: member, player_id: player,
        player_name: 'Synthetic Player', recipient_email: guardianEmail, recipient_phone: null,
        response: null, delivery_status: 'accepted', provider_message_id: 'synthetic-prior' }
    globalThis.fetch = async (input, init) => {
        const url = new URL(String(input))
        const method = init?.method ?? 'GET'
        const body = init?.body ? JSON.parse(String(init.body)) : null
        if (url.hostname === 'api.resend.com') {
            sends.push(...body.to)
            return Response.json({ id: 'synthetic-accepted' })
        }
        assertEquals(url.hostname, 'localhost')
        if (url.pathname === '/auth/v1/user') return Response.json({ id: staff })
        const resource = url.pathname.split('/').at(-1)
        if (resource === 'fixture_guardian_email_targets') {
            assertEquals(body, { p_org: org, p_team: team, p_season: season })
            guardianReads++
            return Response.json(guardian === 'missing' || (guardian === 'revoked_before_submission' && guardianReads > 1)
                ? [] : [{ squad_member_id: member, email: guardianEmail }])
        }
        if (method !== 'GET') {
            if (resource === 'club_fixture_availability_recipients' && 'recipient_email' in body) Object.assign(stored, body)
            if (resource?.includes('token')) tokenWrites++
            return new Response(null, { status: 204 })
        }
        const rows = {
            organisations: [{ id: org, name: 'Synthetic Club', status: 'active', organisation_type: 'club' }],
            platform_admins: [],
            organisation_memberships: activeStaff ? [{ role: 'super_admin', active: true }] : [],
            club_fixtures: [{ id: fixture, organisation_id: org, team_id: team, season_id: season,
                fixture_date: '2090-01-12', kickoff_time: '18:30', home_away: 'home', fixture_type: 'league',
                match_format: '5v5', status: 'scheduled' }],
            teams: [{ name: 'Synthetic Team', age_group: ageGroup }],
            club_squad_members: [{ id: member, player_id: player, registration_status: 'registered' }],
            club_players: [{ id: player, first_name: 'Synthetic', last_name: 'Player', email: playerEmail, phone: '+447700900001' }],
            club_fixture_availability_requests: [requestRow],
            club_fixture_availability_recipients: [stored],
        }[resource as string]
        if (!rows) throw new Error('Unexpected mocked resource ' + resource)
        return Response.json(rows)
    }
    const call = async (action: 'preview' | 'remind') => {
        const response = await handler(new Request('http://localhost/fixture-rsvp-admin', {
            method: 'POST', headers: { Authorization: 'Bearer synthetic', 'Content-Type': 'application/json' },
            body: JSON.stringify({ action, organisationId: org, fixtureId: fixture }),
        }))
        return { status: response.status, body: await response.json() }
    }
    try {
        guardian = 'missing'
        ageGroup = null
        const preview = await call('preview')
        assertEquals(preview.status, 200)
        assertEquals(preview.body.emailReadyPlayers, 0)
        assertEquals(JSON.stringify(preview.body).includes(playerEmail), false)
        ageGroup = 'U15'
        guardian = 'revoked_before_submission'
        guardianReads = 0
        assertEquals((await call('remind')).body.accepted, 0)
        assertEquals(tokenWrites, 0)
        assertEquals(sends, [])
        guardian = 'current'
        assertEquals((await call('remind')).body.accepted, 1)
        assertEquals(sends, [guardianEmail])
        activeStaff = false
        assertEquals((await call('remind')).status, 403)
        assertEquals(sends, [guardianEmail])
        activeStaff = true
        ageGroup = 'Adults'
        assertEquals((await call('remind')).body.accepted, 1)
        assertEquals(sends, [guardianEmail, playerEmail])
    } finally {
        globalThis.fetch = originalFetch
        for (const [key, value] of Object.entries(previous)) value === undefined ? Deno.env.delete(key) : Deno.env.set(key, value)
    }
})
