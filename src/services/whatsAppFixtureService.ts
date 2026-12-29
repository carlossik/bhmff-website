import { communicationsService } from './communicationsService'
import { supabase } from '../lib/supabaseClient'
import type { WhatsAppTemplate } from './whatsAppConnectionService'
import { clubFixtureWhatsAppBody,clubFixtureWhatsAppDetails,clubFixtureWhatsAppParameters } from '../../supabase/functions/_shared/whatsapp/clubFixture'

export type WhatsAppFixture = { id: string; match: string; date: string; kickoff: string; venue: string }
export function fixtureUpdateTemplate(templates: WhatsAppTemplate[]): WhatsAppTemplate | null {
    return templates.find(t => t.name === 'fixture_update' && t.language === 'en' && t.category === 'UTILITY' &&
        t.components.filter(c => c.text).length === 1 &&
        t.components.some(c => c.type.toUpperCase() === 'BODY' && c.text?.replace(/\r\n/g, '\n').trim() === clubFixtureWhatsAppBody)) ?? null
}
export function fixtureParameters(fixture: WhatsAppFixture): Record<string, string> {
    return clubFixtureWhatsAppParameters(fixture)
}
export async function loadWhatsAppFixtures(organisationId: string, competitionId?: string, publishedOnly = false): Promise<WhatsAppFixture[]> {
    if (competitionId) {
        const result = await communicationsService.whatsAppAction<{ fixtures: WhatsAppFixture[] }>(organisationId, 'tournament_fixtures', { competitionId })
        return result.fixtures
    }
    let fixtures = supabase.from('club_fixtures')
        .select('id,team_id,opponent_id,fixture_date,kickoff_time,home_away,venue_name,venue_address,status')
        .eq('organisation_id', organisationId).in('status', ['scheduled', 'confirmed'])
        .order('fixture_date', { ascending: false }).order('kickoff_time')
    if (publishedOnly) fixtures = fixtures.eq('published',true)
    const { data, error } = await fixtures
    if (error) throw new Error(error.message)
    const rows = data ?? []
    if (!rows.length) return []
    const teamIds = [...new Set(rows.map(r => r.team_id).filter(Boolean))]
    const opponentIds = [...new Set(rows.map(r => r.opponent_id).filter(Boolean))]
    const [teams, opponents] = await Promise.all([
        teamIds.length ? supabase.from('teams').select('id,name').in('id', teamIds) : Promise.resolve({ data: [], error: null }),
        opponentIds.length ? supabase.from('club_opponents').select('id,name').eq('organisation_id', organisationId).in('id', opponentIds) : Promise.resolve({ data: [], error: null }),
    ])
    if (teams.error || opponents.error) throw new Error((teams.error || opponents.error)!.message)
    return rows.map(r => {
        const team = teams.data?.find(t => t.id === r.team_id)?.name ?? ''
        const opponent = opponents.data?.find(t => t.id === r.opponent_id)?.name ?? ''
        return clubFixtureWhatsAppDetails(r,team,opponent)
    })
}
