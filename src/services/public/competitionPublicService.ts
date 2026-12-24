import { ACADEMY_PILOT_ORG } from '../../multisport/pilot'
import { supabase } from '../../lib/supabaseClient'
import type { Competition } from '../../types/competitionTypes'

const TABLE = 'competitions'

export const competitionPublicService = {
    async getPublishedCompetitions(
        organisationId: string,
    ): Promise<Competition[]> {
        const { data, error } = await supabase
            .from(TABLE)
            .select('*')
            .eq('organisation_id', organisationId)
            .eq('published', true)
            .order('start_date', {
                ascending: true,
                nullsFirst: false,
            })
            .order('created_at', {
                ascending: true,
            })

        if (error) {
            throw error
        }

        if (organisationId !== ACADEMY_PILOT_ORG) return (data ?? []) as Competition[]
        const { data: contests, error: unavailable } = await supabase.rpc('published_contests', { org: organisationId })
        if (unavailable) return (data ?? []) as Competition[]
        const byId = new Map<string,Competition>((data ?? []).map(c => [c.id,c as Competition]))
        for (const c of contests ?? []) {
            byId.set(c.id, { ...byId.get(c.id), ...c, sport: { slug: c.sport_slug } })
        }
        return [...byId.values()]
    },

    async getPublishedCompetitionBySlug(
        organisationId: string,
        slug: string,
    ): Promise<Competition | null> {
        const { data, error } = await supabase
            .from(TABLE)
            .select('*')
            .eq('organisation_id', organisationId)
            .eq('slug', slug)
            .eq('published', true)
            .maybeSingle()

        if (error) {
            throw error
        }

        return data as Competition | null
    },
}