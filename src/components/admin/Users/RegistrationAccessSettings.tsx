import { useEffect, useState } from 'react'
import { supabase } from '../../../lib/supabaseClient'

type Staff = { id: string; name: string; email: string; medical: boolean; addresses: boolean }

export function RegistrationAccessSettings({ organisationId }: { organisationId: string }) {
    const [staff, setStaff] = useState<Staff[]>([])
    const [selected, setSelected] = useState('')
    const [draft, setDraft] = useState({ medical: false, addresses: false })
    const [notice, setNotice] = useState('')
    const [ready, setReady] = useState(false)
    const [saving, setSaving] = useState(false)
    useEffect(() => {
        let active = true
        void supabase.rpc('manage_club_registration_access', { p_org: organisationId }).then(({ data, error }) => {
            if (!active) return
            if (error) { if (error.code !== '42501') setNotice('Registration permissions could not be loaded.') }
            else { setStaff(data ?? []); setReady(true) }
        })
        return () => { active = false }
    }, [organisationId])
    const selection = staff.find(item => item.id === selected)
    const changed = selection && (selection.medical !== draft.medical || selection.addresses !== draft.addresses)
    async function save() {
        if (!selection || !changed || saving) return
        setSaving(true)
        setNotice('')
        try {
            const { data, error } = await supabase.rpc('manage_club_registration_access', {
                p_org: organisationId, p_user: selection.id, p_medical: draft.medical, p_addresses: draft.addresses,
            })
            if (error) setNotice(error.message)
            else { setStaff(data ?? []); setNotice('Registration permissions saved.') }
        } finally { setSaving(false) }
    }
    if (!ready && !notice) return null
    return <section className="space-y-3 rounded-2xl border border-lime-900/50 bg-[#0b150a] p-5">
        <h3 className="text-lg font-bold">Registration safeguarding access</h3>
        <p className="text-sm text-slate-300">Grant medical and residential-address access to designated club administrators. Existing team permissions still apply. Safeguarding-restricted addresses require separate authorisation.</p>
        <label className="block">Club administrator
            <select className="mt-1 block w-full max-w-lg rounded-lg border border-white/20 bg-[#14241a] p-2 text-white [color-scheme:dark]"
                value={selected} disabled={!ready || saving} onChange={event => {
                    const member = staff.find(item => item.id === event.target.value)
                    setSelected(event.target.value)
                    setDraft({ medical: Boolean(member?.medical), addresses: Boolean(member?.addresses) })
                    setNotice('')
                }}>
                <option value="">Choose an administrator</option>
                {staff.map(item => <option key={item.id} value={item.id}>{item.name || item.email}{item.name && item.email ? ' · ' + item.email : ''}</option>)}
            </select>
        </label>
        {selection && <fieldset className="space-y-2" disabled={saving}>
            <label className="flex items-center gap-2"><input type="checkbox" checked={draft.medical}
                onChange={event => setDraft({ ...draft, medical: event.target.checked })} /> Review medical declarations and record participation clearance</label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={draft.addresses}
                onChange={event => setDraft({ ...draft, addresses: event.target.checked })} /> Manage residential addresses</label>
            <button type="button" disabled={!changed || saving} onClick={() => void save()}
                className="rounded-lg bg-lime-300 px-4 py-2 font-semibold text-black disabled:bg-slate-700 disabled:text-slate-200">
                {saving ? 'Saving…' : 'Save registration permissions'}
            </button>
        </fieldset>}
        {notice && <p role="status">{notice}</p>}
    </section>
}
