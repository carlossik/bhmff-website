import { Sport } from './sportTypes'

export type CompetitionFormat =
    | 'LEAGUE'
    | 'ROUND_ROBIN'
    | 'GROUP_AND_KNOCKOUT'
    | 'KNOCKOUT'
    | 'SINGLE_MATCH'
    | 'FRIENDLY'
    | 'CUSTOM'

export type CompetitionStatus =
    | 'DRAFT'
    | 'ACTIVE'
    | 'COMPLETED'
    | 'ARCHIVED'

export interface CompetitionEligibility {
    eligibility_category?: string | null
    eligibility_sex_rule?: string | null
    eligibility_born_from?: string | null
    eligibility_born_through?: string | null
}

export interface Competition extends CompetitionEligibility {
    id: string
    organisation_id: string

    // Multi-Sport
    sport_id: string
    sport?: Sport

    name: string
    slug: string
    season: string | null
    format: CompetitionFormat
    description: string | null
    start_date: string | null
    end_date: string | null
    status: CompetitionStatus
    published: boolean
    legacy_festival_id: string | null
    created_at: string
    updated_at: string
}

export interface CreateCompetitionInput extends CompetitionEligibility {
    organisation_id: string

    // Multi-Sport
    sport_id: string

    name: string
    slug: string
    season?: string | null
    format: CompetitionFormat
    description?: string | null
    start_date?: string | null
    end_date?: string | null
    status?: CompetitionStatus
    published?: boolean
}

export interface UpdateCompetitionInput extends CompetitionEligibility {
    // Multi-Sport
    sport_id?: string

    name?: string
    slug?: string
    season?: string | null
    format?: CompetitionFormat
    description?: string | null
    start_date?: string | null
    end_date?: string | null
    status?: CompetitionStatus
    published?: boolean
}