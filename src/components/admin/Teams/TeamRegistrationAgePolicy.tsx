import { useEffect, useState } from 'react'
import { supabase } from '../../../lib/supabaseClient'

type Policy = { minimumAge: number | null; maximumAge: number | null; ageCutoff: string | null }

export function TeamRegistrationAgePolicy({ organisationId, teamId }: { organisationId: string; teamId: string }) {
    const [policy, setPolicy] = useState<Policy | null>(null)
    const [message, setMessage] = useState('')
    const [saving, setSaving] = useState(false)
    useEffect(() => {
        let active = true
        setPolicy(null)
        void supabase.rpc('registration_link_setup', { p_org: organisationId, p_team: teamId })
            .then(({ data }) => { if (active) setPolicy(data ?? null) })
        return () => { active = false }
    }, [organisationId, teamId])
    if (!policy) return null

    async function save(current: Policy) {
        setSaving(true)
        const { error } = await supabase.rpc('set_registration_team_age_policy', {
            p_org: organisationId, p_team: teamId, p_min: current.minimumAge, p_max: current.maximumAge, p_reference: current.ageCutoff,
        })
        setSaving(false)
        setMessage(error ? 'Could not save the age policy. Check the limits and reference date.' : 'Registration age policy saved.')
    }
    return <fieldset className="space-y-2 rounded-xl border border-current/20 p-3">
        <legend className="font-semibold">Registration age policy</legend>
        <p className="text-sm">Optional. New links inherit this policy. Applicants outside the range can apply for review.</p>
        <div className="grid gap-2 sm:grid-cols-2">
            {(['minimumAge', 'maximumAge'] as const).map(key => <label key={key}>
                {key === 'minimumAge' ? 'Minimum age' : 'Maximum age'}
                <input className="block w-full rounded-lg border border-current/25 bg-transparent p-2" type="number" min={0} max={110}
                    value={policy[key] ?? ''} onChange={event => setPolicy({ ...policy, [key]: event.target.value === '' ? null : Number(event.target.value) })} />
            </label>)}
            <label>Reference date<input className="block w-full rounded-lg border border-current/25 bg-transparent p-2" type="date"
                value={policy.ageCutoff ?? ''} onChange={event => setPolicy({ ...policy, ageCutoff: event.target.value || null })} /></label>
        </div>
        <button type="button" className="btn secondary" disabled={saving} onClick={() => void save(policy)}>Save registration age policy</button>
        {message && <p role="status">{message}</p>}
    </fieldset>
}
