import { useEffect, useRef, useState } from 'react'
import { supabase } from '../../../lib/supabaseClient'

type Guardian = { contact_id: string; display_name: string; destination_hint: string; linked: boolean; has_relationship: boolean; relationship_label: string | null; is_primary: boolean }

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
    const [relationship, setRelationship] = useState('')
    const [replace, setReplace] = useState('')
    const [adding, setAdding] = useState(false)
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
            const { data, error } = await supabase.rpc('list_squad_guardian_relationships', {
                p_org: organisationId, p_team: teamId, p_player: playerId,
            })
            if (error) throw error
            const contacts: Guardian[] = data ?? []
            setGuardians(contacts)
            const linked = contacts.find(contact => contact.is_primary) ?? contacts.find(contact => contact.has_relationship || contact.linked)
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
        if ((!guardian && !adding) || !details || busy || (destinationChanged && !destinationsConfirmed)) return
        setBusy(true)
        setNotice('')
        try {
            const result = adding ? await supabase.rpc('save_squad_guardian_relationship', {
                p_org: organisationId, p_team: teamId, p_player: playerId, p_contact: null,
                p_relationship: relationship, p_confirmed: confirmed, p_replace: replace || null,
                p_details: { name: details.display_name, email: details.email, phone: details.phone_e164,
                    whatsapp: details.whatsapp_e164, preference: details.squad_contact_preference,
                    email_consent: details.operational_email_enabled, whatsapp_consent: details.operational_whatsapp_enabled },
            }) : await supabase.rpc('update_squad_guardian_contact', {
                p_org: organisationId, p_team: teamId, p_contact: guardian?.contact_id,
                p_name: details.display_name, p_email: details.email, p_phone: details.phone_e164,
                p_whatsapp: details.whatsapp_e164, p_preference: details.squad_contact_preference ?? 'none',
                p_email_consent: details.operational_email_enabled, p_whatsapp_consent: details.operational_whatsapp_enabled,
                p_confirm_destinations: destinationsConfirmed,
            })
            if (result.error) throw result.error
            setAdding(false)
            setDetails(null)
            setOriginal(null)
            await load()
            onChanged?.()
            setNotice(destinationChanged
                ? 'Contact details saved. Verify and link each affected player before using the new destination.'
                : adding ? 'Guardian added and linked.' : 'Guardian contact details saved.')
        } catch (error) {
            setNotice(error && typeof error === 'object' && 'code' in error && error.code === '23505'
                ? 'Another guardian in this club already uses these details.'
                : 'Could not save guardian details. Check the email, phone numbers and preferences.')
        } finally {
            setBusy(false)
        }
    }

    async function makePrimary(contactId: string) {
        setBusy(true)
        setNotice('')
        try {
            const { error } = await supabase.rpc('set_squad_primary_guardian', {
                p_org: organisationId, p_team: teamId, p_player: playerId, p_contact: contactId,
            })
            if (error) throw error
            await load()
            setNotice('Primary guardian updated.')
        } catch {
            setNotice('Could not change the primary guardian.')
        } finally {
            setBusy(false)
        }
    }

    async function save(revoke: boolean, contactId = guardian?.contact_id) {
        if (!contactId || busy || (!revoke && !confirmed)) return
        setBusy(true)
        setNotice('')
        try {
            const { error } = revoke ? await supabase.rpc('verify_calendar_guardian', {
                p_contact: contactId, p_player: playerId, p_revoke: true,
            }) : await supabase.rpc('save_squad_guardian_relationship', {
                p_org: organisationId, p_team: teamId, p_player: playerId, p_contact: contactId,
                p_relationship: relationship, p_confirmed: confirmed, p_replace: replace || null,
            })
            if (error) throw error
            await load()
            if (selected === contactId) { setSelected(''); setDetails(null); setOriginal(null) }
            setConfirmed(false)
            onChanged?.()
        } catch {
            setNotice('The guardian link could not be updated.')
        } finally {
            setBusy(false)
        }
    }

    const relationshipField = <label className="block">Relationship to player
        <select className="mt-1 block w-full rounded border border-white/20 bg-slate-900 p-2" value={relationship}
            disabled={busy} onChange={event => setRelationship(event.target.value)}>
            <option value="">Select relationship</option>
            <option value="mother">Mother</option><option value="father">Father</option>
            <option value="legal guardian">Legal guardian</option><option value="parent">Parent</option>
            <option value="other">Other authorised adult</option>
        </select>
    </label>
    const replaceField = <label className="block">Replace a linked guardian (optional)
        <select className="mt-1 block w-full rounded border border-white/20 bg-slate-900 p-2" value={replace}
            disabled={busy} onChange={event => setReplace(event.target.value)}>
            <option value="">Keep all current guardians</option>
            {guardians?.filter(item => item.contact_id !== selected && (item.has_relationship || item.linked)).map(item =>
                <option key={item.contact_id} value={item.contact_id}>{item.display_name}</option>)}
        </select>
    </label>
    const authorityField = <label className="flex gap-2">
        <input type="checkbox" checked={confirmed} disabled={busy} onChange={event => setConfirmed(event.target.checked)} />
        I verified this adult is authorised to respond for this player.
    </label>
    return (
        <dialog ref={dialog} aria-labelledby="guardian-management-heading" onClose={onClose}
            className="m-auto w-[calc(100%-2rem)] max-w-xl overflow-hidden rounded-2xl border border-white/15 bg-[#101a14] p-0 text-white backdrop:bg-black/70">
            <div className="flex max-h-[90dvh] flex-col"> <header className="flex shrink-0 items-start justify-between gap-4 border-b border-white/10 p-4 sm:px-6">
                <div>
                    <h3 id="guardian-management-heading" className="text-xl font-bold">Manage Parent / Guardian</h3>
                    <p className="text-sm text-slate-300">{playerName}</p>
                </div>
                <button type="button" autoFocus onClick={() => dialog.current?.close()}>Close</button>
            </header>
            <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:px-6">
            {guardians === null ? (
                busy ? <p role="status">Loading guardians…</p> :
                    <button type="button" className="text-lime-300" onClick={() => void load(true)}>Retry loading guardians</button>
            ) : (
                <div className="space-y-3 text-sm">
                    <h4 className="font-semibold">Linked guardians</h4>
                    {guardians.some(item => item.has_relationship || item.linked) ? <ul className="space-y-1">
                        {guardians.filter(item => item.has_relationship || item.linked).map(item => <li key={item.contact_id} className="flex flex-wrap items-center justify-between gap-2">
                            <div className="min-w-0 break-words">
                                <strong>{item.display_name}</strong>
                                <p className="text-slate-300">{item.relationship_label || 'Linked guardian'} · {item.linked ? 'Verified' : 'Needs reverification'}{item.is_primary ? ' · Primary' : ' · Additional'}</p>
                            </div>
                            {item.linked && !item.is_primary && <button type="button" className="text-lime-300" disabled={busy}
                                onClick={() => void makePrimary(item.contact_id)}>Make primary<span className="sr-only"> guardian {item.display_name}</span></button>}
                            <button type="button" className="text-red-300" disabled={busy} onClick={() => {
                                if (window.confirm('Remove this guardian’s link to this player?')) void save(true, item.contact_id)
                            }}>Remove link<span className="sr-only"> for {item.display_name}</span></button>
                            <button type="button" className="text-lime-300" disabled={busy} onClick={() => {
                                setAdding(false); setSelected(item.contact_id)
                                void editDetails(item.contact_id)
                            }}>Edit details<span className="sr-only"> for {item.display_name}</span></button>
                        </li>)}
                    </ul> : <p className="text-slate-300">No verified guardians are linked to this player.</p>}                    <label className="block">Existing team guardian
                        <select className="mt-1 block w-full rounded border border-white/20 bg-slate-900 p-2" value={selected} disabled={busy}
                            onChange={event => { setAdding(false); setSelected(event.target.value); setRelationship(''); setReplace(''); setConfirmed(false); setNotice(''); setDetails(null); setOriginal(null) }}>
                            <option value="">Select guardian</option>
                            {guardians.map(item => <option key={item.contact_id} value={item.contact_id}>
                                {item.display_name} · {item.destination_hint}{item.linked ? ' · Verified' : ''}
                            </option>)}
                        </select>
                    </label>
                    {guardian && !details && <>
                        {relationshipField}
                        {authorityField}
                        {!guardian.linked && replaceField}
                        <button type="button" className="text-lime-300" disabled={busy || !confirmed || !relationship}
                            onClick={() => void save(false)}>{guardian.linked ? 'Save relationship' : 'Verify and link'}</button>
                    </>}
                    {!adding && <button type="button" className="block text-lime-300" disabled={busy} onClick={() => {
                        setAdding(true); setSelected(''); setConfirmed(false); setRelationship(''); setReplace(''); setOriginal(null); setNotice('')
                        setDetails({ display_name: '', email: null, phone_e164: null, whatsapp_e164: null,
                            squad_contact_preference: 'none', operational_email_enabled: false, operational_whatsapp_enabled: false })
                    }}>Add another guardian</button>}                    {guardian && !details && <button type="button" className="ml-3 text-lime-300" disabled={busy}
                        onClick={() => void editDetails()}>Edit Guardian Details</button>}
                    {details && <section className="space-y-2 rounded-xl border border-white/15 p-3 text-sm" aria-label="Edit guardian details">
                        <h4 className="font-bold">{adding ? 'New guardian' : 'Guardian contact details'}</h4>
                        {adding && <>{relationshipField}{authorityField}{replaceField}</>}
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
                    </section>}
                </div>
            )}
            {notice && <p className="mt-3 text-sm" role="alert">{notice}</p>}
            </div>
            <footer className="flex shrink-0 flex-wrap justify-end gap-2 border-t border-white/10 p-4 sm:px-6">
                <button type="button" className="rounded-lg border border-white/20 px-4 py-2" disabled={busy}
                    onClick={() => dialog.current?.close()}>Cancel</button>
                {details && <button type="button" className="rounded-lg bg-lime-300 px-4 py-2 font-semibold text-[#102017] disabled:opacity-50"
                    disabled={busy || (adding && (!confirmed || !relationship)) || (!!destinationChanged && !destinationsConfirmed)}
                    onClick={() => void saveDetails()}>Save Guardian Details</button>}
            </footer>
            </div>
        </dialog>
    )
}