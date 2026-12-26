import { useEffect, useState } from 'react'
import { supabase } from '../../../lib/supabaseClient'

export const registrationReviewChanged = 'registration-review-changed'
export const registrationSubmissionReceived = 'registration-submission-received'

export function usePendingRegistrations(organisationId?: string, teamId?: string, seasonId?: string) {
    const [result, setResult] = useState<{ scope: string; count: number | null }>()
    const scope = JSON.stringify([organisationId, teamId, seasonId])

    useEffect(() => {
        if (!organisationId) return
        let current = true
        let requestId = 0
        async function refresh() {
            const request = ++requestId
            const { data } = await supabase.rpc('count_pending_club_registrations', {
                p_org: organisationId, p_team: teamId || null, p_season: seasonId || null,
            })
            if (current && request === requestId) setResult({ scope, count: typeof data === 'number' ? data : null })
        }
        void refresh()
        const timer = window.setInterval(refresh, 60_000)
        window.addEventListener('focus', refresh)
        window.addEventListener(registrationReviewChanged, refresh)
        const onSubmission = (event: Event) => {
            if ((event as CustomEvent<string>).detail === organisationId) void refresh()
        }
        window.addEventListener(registrationSubmissionReceived, onSubmission)
        return () => {
            current = false
            window.clearInterval(timer)
            window.removeEventListener('focus', refresh)
            window.removeEventListener(registrationReviewChanged, refresh)
            window.removeEventListener(registrationSubmissionReceived, onSubmission)
        }
    }, [organisationId, teamId, seasonId, scope])

    return result?.scope === scope ? result.count : null
}
