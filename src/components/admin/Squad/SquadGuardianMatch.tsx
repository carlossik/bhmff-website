import { useEffect, useRef, useState } from 'react'
import { supabase } from '../../../lib/supabaseClient'

type Guardian = { contact_id: string; display_name: string; destination_hint: string; linked: boolean }

type GuardianDetails = {
    display_name: string; email: string | null; phone_e164: string | null; whatsapp_e164: string | null
    squad_contact_preference: 'none' | 'email' | 'whatsapp' | null
    operational_email_enabled: boolean; operational_whatsapp_enabled: boolean
}

export function SquadGuardianMatch({ organisationId, teamId, playerId, playerName, onClose, onChanged }: {
    organisationId: string; teamId: string; playerId: string; playerName: string; onClose: () => void; onChanged?: () => void
}) {
    const [guardians, setGuardians] = useState<Guardian[] | null>(null)
    const [selected, setSelected] = useState('')
    const [confirmed, setConfirmed] = useState(false)
    const [busy, setBusy] = useState(false)
    const [notice, setNotice] = useState('')
    const [original, setOriginal] = useState<GuardianDetails | null>(null)
    const [details, setDetails] = useState<GuardianDetails | null>(null)
    const [destinationsConfirmed, setDestinationsConfirmed] = useState(false)
    const destinationChanged = details && original && (details.email !== original.email
        || details.phone_e164 !== original.phone_e164 || details.whatsapp_e164 !== original.whatsapp_e164)
    const guardian = guardians?.find(item => item.contact_id === selected)

    const dialog = useRef<HTMLDialogElement>(null)
    const initialLoad = useRef(false)

    useEffect(() => {
        dialog.current?.showModal()
        if (!initialLoad.current) {
            initialLoad.current = true
            void load(true)
        }
    }, [])

    async function load(openLinked = false) {
        setBusy(true)
        setNotice('')
        try {
            const { data, error } = await supabase.rpc('list_squad_guardian_matches', {
                p_org: organisationId, p_team: teamId, p_player: playerId,
            })
            if (error) throw error
            const contacts: Guardian[] = data ?? []
            setGuardians(contacts)
            const linked = contacts.find(contact => contact.linked)
            if (openLinked && linked) {
                setSelected(linked.contact_id)
                await editDetails(linked.contact_id)
            }
        } catch {
            setNotice('Could not load guardian contacts.')
        } finally {
            setBusy(false)
        }
    }

    async function editDetails(contactId = guardian?.contact_id) {
        if (!contactId) return
        setBusy(true)
        setNotice('')
        setDestinationsConfirmed(false)
        try {
            const { data, error } = await supabase.from('communication_contacts')
                .select('display_name,email,phone_e164,whatsapp_e164,squad_contact_preference,operational_email_enabled,operational_whatsapp_enabled')
                .eq('organisation_id', organisationId).eq('team_id', teamId).eq('id', contactId)
                .eq('subject_type', 'guardian').eq('active', true).single()
            if (error || !data) throw error ?? new Error('Contact unavailable')
            setOriginal(data as GuardianDetails)
            setDetails(data as GuardianDetails)
        } catch {
            setNotice('Could not open this guardian’s contact details.')
        } finally {
            setBusy(false)
        }
    }

    async function saveDetails() {
        if (!guardian || !details || busy || (destinationChanged && !destinationsConfirmed)) return
        setBusy(true)
        setNotice('')
        try {
            const { error } = await supabase.rpc('update_squad_guardian_contact', {
                p_org: organisationId, p_team: teamId, p_contact: guardian.contact_id,
                p_name: details.display_name, p_email: details.email, p_phone: details.phone_e164,
                p_whatsapp: details.whatsapp_e164, p_preference: details.squad_contact_preference ?? 'none',
                p_email_consent: details.operational_email_enabled, p_whatsapp_consent: details.operational_whatsapp_enabled,
                p_confirm_destinations: destinationsConfirmed,
            })
            if (error) throw error
            setDetails(null)
            setOriginal(null)
            await load()
            onChanged?.()
            setNotice(destinationChanged
                ? 'Contact details saved. Verify and link each affected player before using the new destination.'
                : 'Guardian contact details saved.')
        } catch (error) {
            setNotice(error && typeof error === 'object' && 'code' in error && error.code === '23505'
                ? 'Another guardian in this club already uses these details.'
                : 'Could not save guardian details. Check the email, phone numbers and preferences.')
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
        <dialog ref={dialog} aria-labelledby="guardian-management-heading" onClose={onClose}
            className="m-auto max-h-[90dvh] w-[calc(100%-2rem)] max-w-xl overflow-y-auto rounded-2xl border border-white/15 bg-[#101a14] p-5 text-white backdrop:bg-black/70">
            <div className="mb-4 flex items-start justify-between gap-4">
                <div>
                    <h3 id="guardian-management-heading" className="text-xl font-bold">Manage guardian</h3>
                    <p className="text-sm text-slate-300">{playerName}</p>
                </div>
                <button type="button" autoFocus onClick={() => dialog.current?.close()}>Close</button>
            </div>
            {guardians === null ? (
                busy ? <p role="status">Loading guardians…</p> :
                    <button type="button" className="text-lime-300" onClick={() => void load(true)}>Retry loading guardians</button>
            ) : guardians.length ? (
                <div className="space-y-3 text-sm">
                    <h4 className="font-semibold">Linked guardians</h4>
                    {guardians.some(item => item.linked) ? <ul className="space-y-1">
                        {guardians.filter(item => item.linked).map(item => <li key={item.contact_id} className="flex flex-wrap items-center justify-between gap-2">
                            <span>{item.display_name} · Verified</span>
                            <button type="button" className="text-lime-300" disabled={busy} onClick={() => {
                                setSelected(item.contact_id)
                                void editDetails(item.contact_id)
                            }}>Edit details<span className="sr-only"> for {item.display_name}</span></button>
                        </li>)}
                    </ul> : <p className="text-slate-300">No verified guardians are linked to this player.</p>}                    <label className="block">Existing team guardian
                        <select className="mt-1 block w-full rounded border border-white/20 bg-slate-900 p-2" value={selected} disabled={busy}
                            onChange={event => { setSelected(event.target.value); setConfirmed(false); setNotice(''); setDetails(null); setOriginal(null) }}>
                            <option value="">Select guardian</option>
                            {guardians.map(item => <option key={item.contact_id} value={item.contact_id}>
                                {item.display_name} · {item.destination_hint}{item.linked ? ' · Verified' : ''}
                            </option>)}
                        </select>
                    </label>
                    {guardian && !details && !guardian.linked && <label className="flex gap-2">
                        <input type="checkbox" checked={confirmed} disabled={busy} onChange={event => setConfirmed(event.target.checked)} />
                        I verified this adult’s relationship to the player.
                    </label>}
                    {guardian && !details && <button type="button" className="text-lime-300" disabled={busy || (!guardian.linked && !confirmed)}
                        onClick={() => void save(guardian.linked)}>
                        {guardian.linked ? 'Revoke verified link' : 'Verify and link'}
                    </button>}
                    {guardian && !details && <button type="button" className="ml-3 text-lime-300" disabled={busy}
                        onClick={() => void editDetails()}>Edit Guardian Details</button>}
                    {details && <section className="space-y-2 rounded-xl border border-white/15 p-3 text-sm" aria-label="Edit guardian details">
                        <h4 className="font-bold">Edit Guardian Details</h4>
                        <p>Contact details are shared across linked children. Each child’s permission to respond is managed separately.</p>
                        {([['display_name','Guardian full name','text'],['email','Guardian email','email'],
                            ['phone_e164','Guardian mobile','tel'],['whatsapp_e164','Guardian WhatsApp number','tel']] as const).map(([key,label,type]) =>
                            <label key={key} className="block">{label}<input className="mt-1 block w-full rounded border border-white/15 bg-[#102017] p-2"
                                type={type} value={details[key] ?? ''} disabled={busy} onChange={event => {
                                    const value = event.target.value
                                    setDestinationsConfirmed(false)
                                    setDetails(current => current ? { ...current, [key]: value,
                                        ...(key === 'email' ? { operational_email_enabled: false } : {}),
                                        ...(key === 'phone_e164' || key === 'whatsapp_e164' ? { operational_whatsapp_enabled: false } : {}),
                                    } : null)
                                }} /></label>)}
                        <label className="block">Preferred contact method <select value={details.squad_contact_preference ?? 'none'} disabled={busy}
                            onChange={event => setDetails(current => current ? { ...current, squad_contact_preference: event.target.value as GuardianDetails['squad_contact_preference'] } : null)}>
                            <option value="none">No preference</option><option value="email">Email</option><option value="whatsapp">WhatsApp</option>
                        </select></label>
                        <label className="block"><input type="checkbox" checked={details.operational_email_enabled} disabled={busy}
                            onChange={event => setDetails(current => current ? { ...current, operational_email_enabled: event.target.checked } : null)} /> Agreed to receive operational email</label>
                        <label className="block"><input type="checkbox" checked={details.operational_whatsapp_enabled} disabled={busy}
                            onChange={event => setDetails(current => current ? { ...current, operational_whatsapp_enabled: event.target.checked } : null)} /> Agreed to receive operational WhatsApp</label>
                        {destinationChanged && <label className="block"><input type="checkbox" checked={destinationsConfirmed} disabled={busy}
                            onChange={event => setDestinationsConfirmed(event.target.checked)} /> I confirmed the new contact details with this guardian.</label>}
                        <button type="button" className="text-lime-300" disabled={busy || (!!destinationChanged && !destinationsConfirmed)}
                            onClick={() => void saveDetails()}>Save Guardian Details</button>
                        <button type="button" className="ml-3" disabled={busy} onClick={() => { setDetails(null); setOriginal(null) }}>Cancel edit</button>
                    </section>}
                </div>
            ) : <p>No eligible guardian contacts for this team.</p>}
            {notice && <p className="mt-3 text-sm" role="alert">{notice}</p>}
        </dialog>
    )
}