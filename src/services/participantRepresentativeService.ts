import { supabase } from '../lib/supabaseClient'

export type ParticipantRepresentativeAssignment = {
    organisation_id: string
    club_id: string
    user_id: string
    created_at: string
    created_by: string | null
}

export const participantRepresentativeService = {
    async list(organisationId: string): Promise<ParticipantRepresentativeAssignment[]> {
        const { data, error } = await supabase
            .from('participant_representative_assignments')
            .select('organisation_id,club_id,user_id,created_at,created_by')
            .eq('organisation_id', organisationId)
            .order('created_at', { ascending: false })
        if (error) throw new Error(error.message)
        return (data ?? []) as ParticipantRepresentativeAssignment[]
    },

    async setAssignment(input: {
        organisationId: string
        userId: string
        clubId: string
        assigned: boolean
    }): Promise<void> {
        const { error } = await supabase.rpc('set_participant_representative_assignment', {
            p_organisation: input.organisationId,
            p_user: input.userId,
            p_club: input.clubId,
            p_assigned: input.assigned,
        })
        if (error) throw new Error(error.message)
    },
}
