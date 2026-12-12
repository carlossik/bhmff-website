import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../../../lib/supabaseClient'
import { participantRepresentativeService } from '../../../services/participantRepresentativeService'

type Delegate = {
    user_id: string
    full_name: string | null
    email: string | null
    role: string
    active: boolean
}

type ClubRow = { id: string; name: string }
type Assignment = { user_id: string; club_id: string }

type Props = {
    organisationId: string
    delegates: Delegate[]
    title: string
}

export function DelegatedAssignmentsManager({ organisationId, delegates, title }: Props) {
    const [clubs, setClubs] = useState<ClubRow[]>([])
    const [assignments, setAssignments] = useState<Assignment[]>([])
    const [busyKey, setBusyKey] = useState<string | null>(null)
    const [loading, setLoading] = useState(true)
    const [error, setError] = useState('')
    const [notice, setNotice] = useState('')

    const load = useCallback(async () => {
        setLoading(true)
        setError('')
        try {
            const [clubsResult, assigned] = await Promise.all([
                supabase.from('clubs')
                    .select('id,name')
                    .eq('organisation_id', organisationId)
                    .order('name'),
                participantRepresentativeService.list(organisationId),
            ])
            if (clubsResult.error) throw clubsResult.error
            setClubs((clubsResult.data ?? []) as ClubRow[])
            setAssignments(assigned.map(({ user_id, club_id }) => ({ user_id, club_id })))
        } catch (caught) {
            setError(caught instanceof Error ? caught.message : 'Could not load delegated assignments.')
        } finally {
            setLoading(false)
        }
    }, [organisationId])

    useEffect(() => { void load() }, [load])

    async function toggle(userId: string, clubId: string, assigned: boolean) {
        const key = `${userId}:${clubId}`
        setBusyKey(key)
        setError('')
        setNotice('')
        try {
            await participantRepresentativeService.setAssignment({
                organisationId,
                userId,
                clubId,
                assigned,
            })
            // Reload authoritative assignments from the database, not an optimistic guess.
            const updated = await participantRepresentativeService.list(organisationId)
            setAssignments(updated.map(({ user_id, club_id }) => ({ user_id, club_id })))
            setNotice(assigned ? 'Assignment saved.' : 'Assignment revoked.')
        } catch (caught) {
            setError(caught instanceof Error ? caught.message : 'Assignment could not be changed.')
        } finally {
            setBusyKey(null)
        }
    }

    const activeDelegates = delegates.filter(user => user.role === 'delegated_admin' && user.active)
    return (
        <section aria-labelledby="delegated-assignment-heading" className="rounded-3xl border border-lime-900/50 bg-[#0b150a] p-6">
            <h3 id="delegated-assignment-heading" className="text-lg font-black text-white">
                {title} — assigned participants
            </h3>
            <p className="mt-2 text-sm text-slate-300">
                Invite a {title.toLowerCase()} using User Access, then grant access to the
                registered institutions they represent. New delegates have no assignments by default.
                Assignments do not yet grant access to private players or squad data.
            </p>
            {error && <p role="alert" className="mt-3 text-sm text-red-300">{error}</p>}
            {notice && <p role="status" className="mt-3 text-sm text-lime-300">{notice}</p>}
            {loading ? <p className="mt-4 text-sm text-slate-300">Loading assignments…</p> :
             !activeDelegates.length ? <p className="mt-4 text-sm text-slate-300">No active delegates yet. Invite one using the role selector above.</p> :
             !clubs.length ? <p className="mt-4 text-sm text-slate-300">No registered participants. Add them in the Clubs/Participants module first.</p> :
             <div className="mt-4 space-y-4">
                {activeDelegates.map(delegate => (
                    <div key={delegate.user_id} className="rounded-xl border border-lime-900/60 bg-[#071006] p-4">
                        <p className="font-semibold text-white">{delegate.full_name || delegate.email || 'Delegate'}</p>
                        <p className="mb-3 text-xs text-slate-400">{delegate.email}</p>
                        <div className="grid gap-2 sm:grid-cols-2">
                            {clubs.map(club => {
                                const checked = assignments.some(a => a.user_id === delegate.user_id && a.club_id === club.id)
                                const key = `${delegate.user_id}:${club.id}`
                                return (
                                    <label key={club.id} className="flex items-center gap-3 rounded-lg border border-lime-900/40 p-3 text-sm text-white">
                                        <input type="checkbox" className="h-4 w-4 accent-lime-400"
                                            checked={checked} disabled={busyKey !== null}
                                            onChange={event => { void toggle(delegate.user_id, club.id, event.target.checked) }} />
                                        <span>{club.name}</span>
                                        {busyKey === key && <span className="text-xs text-slate-400">Saving…</span>}
                                    </label>
                                )
                            })}
                        </div>
                    </div>
                ))}
             </div>}
        </section>
    )
}
