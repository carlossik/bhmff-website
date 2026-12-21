import { useState } from 'react'
import { supabase } from '../../../lib/supabaseClient'

type Guardian = { contact_id: string; display_name: string; destination_hint: string; linked: boolean }

export function SquadGuardianMatch({ organisationId, teamId, playerId, onChanged }: {
    organisationId: string; teamId: string; playerId: string; onChanged?: () => void
}) {
    const [guardians, setGuardians] = useState<Guardian[] | null>(null)
    const [selected, setSelected] = useState('')
    const [confirmed, setConfirmed] = useState(false)
    const [busy, setBusy] = useState(false)
    const [notice, setNotice] = useState('')
    const guardian = guardians?.find(item => item.contact_id === selected)

    async function load() {
        setBusy(true)
        setNotice('')
        try {
            const { data, error } = await supabase.rpc('list_squad_guardian_matches', {
                p_org: organisationId, p_team: teamId, p_player: playerId,
            })
            if (error) throw error
            setGuardians(data ?? [])
        } catch {
            setNotice('Could not load guardian contacts.')
        } finally {
            setBusy(false)
        }
    }

    async function save(revoke: boolean) {
        if (!guardian || (!revoke && !confirmed)) return
        setBusy(true)
        setNotice('')
        try {
            const { error } = await supabase.rpc('verify_calendar_guardian', {
                p_contact: guardian.contact_id, p_player: playerId, p_revoke: revoke,
            })
            if (error) throw error
            await load()
            setSelected('')
            setConfirmed(false)
            onChanged?.()
        } catch {
            setNotice('The guardian link could not be updated.')
        } finally {
            setBusy(false)
        }
    }

    return (
        <div className="mt-2 text-left text-xs">
            {guardians === null ? (
                <button type="button" className="text-lime-300" disabled={busy} onClick={() => void load()}>
                    Verify or revoke guardian links
                </button>
            ) : guardians.length ? (
                <div className="space-y-2">
                    <label className="block">Existing team guardian
                        <select className="ml-2 rounded border border-white/20 bg-slate-900 p-1" value={selected} disabled={busy}
                            onChange={event => { setSelected(event.target.value); setConfirmed(false) }}>
                            <option value="">Select guardian</option>
                            {guardians.map(item => <option key={item.contact_id} value={item.contact_id}>
                                {item.display_name} · {item.destination_hint}{item.linked ? ' · Verified' : ''}
                            </option>)}
                        </select>
                    </label>
                    {guardian && !guardian.linked && <label className="flex gap-2">
                        <input type="checkbox" checked={confirmed} disabled={busy} onChange={event => setConfirmed(event.target.checked)} />
                        I verified this adult’s relationship to the player.
                    </label>}
                    {guardian && <button type="button" className="text-lime-300" disabled={busy || (!guardian.linked && !confirmed)}
                        onClick={() => void save(guardian.linked)}>
                        {guardian.linked ? 'Revoke verified link' : 'Verify and link'}
                    </button>}
                </div>
            ) : <p>No eligible guardian contacts for this team.</p>}
            {notice && <p role="alert">{notice}</p>}
        </div>
    )
}