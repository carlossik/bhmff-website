import { useEffect, useRef, useState } from 'react'
import { SquadResidentialAddresses } from './SquadResidentialAddresses'
import { supabase } from '../../../lib/supabaseClient'
import { GuardianDialog, GuardianPhoneFields, GuardianPreferences, guardianSaveStyle, normaliseGuardianPhone, validGuardianPhone } from './GuardianDialog'

type Guardian = { contact_id: string; display_name: string; destination_hint: string; linked: boolean; has_relationship: boolean; relationship_label: string | null; is_primary: boolean }

type GuardianDetails = {
    display_name: string; email: string | null; phone_e164: string | null; whatsapp_e164: string | null
    squad_contact_preference: 'none' | 'email' | 'whatsapp' | null
    operational_email_enabled: boolean; operational_whatsapp_enabled: boolean
}

export function SquadGuardianMatch({ organisationId, teamId, playerId, playerName, addressMemberId, onClose, onChanged }: {
    organisationId: string; teamId: string; playerId: string; playerName: string; addressMemberId?: string; onClose: () => void; onChanged?: () => void
}) {
    const [guardians, setGuardians] = useState<Guardian[] | null>(null)
    const [selected, setSelected] = useState('')
    const [relationship, setRelationship] = useState('')
    const [replace, setReplace] = useState('')
    const [adding, setAdding] = useState(false)
    const [confirmed, setConfirmed] = useState(false)
    const [busy, setBusy] = useState(false)
    const [notice, setNotice] = useState('')
    const [saved, setSaved] = useState(false)
    const [saveError, setSaveError] = useState('')
    const [savingDetails, setSavingDetails] = useState(false)
    const savingLock = useRef(false)
    const [sharedNumber, setSharedNumber] = useState(true)
    const [original, setOriginal] = useState<GuardianDetails | null>(null)
    const [details, setDetails] = useState<GuardianDetails | null>(null)
    const [destinationsConfirmed, setDestinationsConfirmed] = useState(false)
    const normalised = details && {
        ...details,
        display_name: details.display_name.trim(),
        email: details.email?.trim().toLowerCase() || null,
        phone_e164: normaliseGuardianPhone(details.phone_e164 ?? '') || null,
        whatsapp_e164: normaliseGuardianPhone(details.whatsapp_e164 ?? '') || null,
    }
    const destinationChanged = normalised && original && (normalised.email !== original.email
        || normalised.phone_e164 !== original.phone_e164 || normalised.whatsapp_e164 !== original.whatsapp_e164)
    const baseline = original ?? { display_name: '', email: null, phone_e164: null, whatsapp_e164: null,
        squad_contact_preference: 'none', operational_email_enabled: false, operational_whatsapp_enabled: false }
    const dirty = Boolean(normalised && (Object.keys(normalised) as (keyof GuardianDetails)[]).some(key => normalised[key] !== baseline[key]))
        || Boolean(adding && (relationship || replace || confirmed))
    const valid = normalised && normalised.display_name && validGuardianPhone(normalised.phone_e164 ?? '')
        && (sharedNumber || validGuardianPhone(normalised.whatsapp_e164 ?? ''))
        && (!normalised.email || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalised.email))
        && (normalised.squad_contact_preference !== 'email' || Boolean(normalised.email))
    const guardian = guardians?.find(item => item.contact_id === selected)
    const canSave = Boolean(valid && (dirty || (guardian?.has_relationship && !guardian.linked && destinationsConfirmed)) && !busy && (!destinationChanged || destinationsConfirmed)
        && (!adding || (confirmed && relationship)))



    const initialLoad = useRef(false)

    useEffect(() => {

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
            setSharedNumber(!data.whatsapp_e164 || data.whatsapp_e164 === data.phone_e164)
            setSaved(false)
            setSaveError('')
            setOriginal(data as GuardianDetails)
            setDetails(data as GuardianDetails)
        } catch {
            setNotice('Could not open this guardian’s contact details.')
        } finally {
            setBusy(false)
        }
    }

    async function saveDetails() {
        if (!canSave || !normalised || savingLock.current || (!adding && !guardian)) return
        savingLock.current = true
        setSavingDetails(true)
        setBusy(true)
        setSaved(false)
        setSaveError('')
        setNotice('')
        try {
            const result = adding ? await supabase.rpc('save_squad_guardian_relationship', {
                p_org: organisationId, p_team: teamId, p_player: playerId, p_contact: null,
                p_relationship: relationship, p_confirmed: confirmed, p_replace: replace || null,
                p_details: { name: normalised.display_name, email: normalised.email, phone: normalised.phone_e164,
                    whatsapp: normalised.whatsapp_e164, preference: normalised.squad_contact_preference,
                    email_consent: normalised.operational_email_enabled, whatsapp_consent: normalised.operational_whatsapp_enabled },
            }) : await supabase.rpc('save_squad_guardian_details', {
                p_org: organisationId, p_team: teamId, p_player: playerId, p_contact: guardian?.contact_id,
                p_name: normalised.display_name, p_email: normalised.email, p_phone: normalised.phone_e164,
                p_whatsapp: normalised.whatsapp_e164, p_preference: normalised.squad_contact_preference ?? 'none',
                p_email_consent: normalised.operational_email_enabled, p_whatsapp_consent: normalised.operational_whatsapp_enabled,
                p_confirm_destinations: destinationsConfirmed,
            })
            if (result.error) throw result.error
            if (adding) {
                setAdding(false)
                setSelected(result.data)
                await load()
                await editDetails(result.data)
            } else {
                setOriginal(result.data as GuardianDetails)
                setDetails(result.data as GuardianDetails)
                await load()
            }
            setDestinationsConfirmed(false)
            setSaved(true)
            onChanged?.()
        } catch (error) {
            const reply = error as { code?: string; message?: string }
            setSaveError(reply?.code === '23505' ? 'Another guardian in this club already uses these details.'
                : reply?.code === '22023' && reply.message ? reply.message
                : reply?.code === '42501' ? 'You no longer have permission to update this guardian.'
                : 'The save could not be confirmed. Check your connection and retry.')
        } finally {
            savingLock.current = false
            setSavingDetails(false)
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
        <select className="mt-1 block w-full rounded border border-white/20 bg-[#102017] p-2 [color-scheme:dark]" value={relationship}
            disabled={busy} onChange={event => setRelationship(event.target.value)}>
            <option value="">Select relationship</option>
            <option value="mother">Mother</option><option value="father">Father</option>
            <option value="legal guardian">Legal guardian</option><option value="parent">Parent</option>
            <option value="other">Other authorised adult</option>
        </select>
    </label>
    const replaceField = <label className="block">Replace a linked guardian (optional)
        <select className="mt-1 block w-full rounded border border-white/20 bg-[#102017] p-2 [color-scheme:dark]" value={replace}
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
        <GuardianDialog title="Manage Parent / Guardian" player={playerName} onClose={onClose} dirty={Boolean(dirty)} busy={busy}
            footer={details && <>
                {saveError && <p role="alert" className="w-full text-sm text-red-300">{saveError}</p>}
                {saved && !dirty && <span role="status" className="self-center text-lime-300">✓ Changes saved</span>}
                <button type="button" className={guardianSaveStyle} disabled={!canSave} onClick={() => void saveDetails()}>
                    {savingDetails ? <span className="flex items-center gap-2"><span aria-hidden="true" className="size-4 animate-spin rounded-full border-2 border-current border-r-transparent" />Saving...</span> : 'Save Guardian Details'}
                </button>
            </>}>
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
                                <p className="text-slate-300">{item.relationship_label || 'Linked guardian'} · {item.linked ? 'Verified' : 'Contact details require confirmation'}{item.is_primary ? ' · Primary' : ' · Additional'}</p>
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
                        <select className="mt-1 block w-full rounded border border-white/20 bg-[#102017] p-2 [color-scheme:dark]" value={selected} disabled={busy}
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
                        setAdding(true); setSharedNumber(true); setSaved(false); setSelected(''); setConfirmed(false); setRelationship(''); setReplace(''); setOriginal(null); setNotice('')
                        setDetails({ display_name: '', email: null, phone_e164: null, whatsapp_e164: null,
                            squad_contact_preference: 'none', operational_email_enabled: false, operational_whatsapp_enabled: false })
                    }}>Add another guardian</button>}                    {guardian && !details && <button type="button" className="ml-3 text-lime-300" disabled={busy}
                        onClick={() => void editDetails()}>Edit Guardian Details</button>}
                    {details && <section className="space-y-2 rounded-xl border border-white/15 p-3 text-sm" aria-label="Edit guardian details">
                        <h4 className="font-bold">{adding ? 'New guardian' : 'Guardian contact details'}</h4>
                        {adding && <>{relationshipField}{authorityField}{replaceField}</>}
                        <p>Contact details are shared across linked children. Each child’s permission to respond is managed separately.</p>
                        {([['display_name','Guardian full name','text'],['email','Guardian email','email']] as const).map(([key,label,type]) =>
                            <label key={key} className="block">{label}<input className="mt-1 block w-full rounded border border-white/15 bg-[#102017] p-2"
                                type={type} value={details[key] ?? ''} disabled={busy} onChange={event => {
                                    const value = event.target.value
                                    setDestinationsConfirmed(false)
                                    setDetails(current => current ? { ...current, [key]: value,
                                        ...(key === 'email' ? { operational_email_enabled: false } : {}),
                                    } : null)
                                }} /></label>)}
                        <GuardianPhoneFields key={selected || 'new'} mobile={details.phone_e164 ?? ''} whatsapp={details.whatsapp_e164 ?? ''}
                            disabled={busy} onSharedChange={setSharedNumber} setMobile={value => {
                                setDestinationsConfirmed(false)
                                setDetails(current => current && { ...current, phone_e164: value, operational_whatsapp_enabled: Boolean(current.whatsapp_e164 && current.operational_whatsapp_enabled) })
                            }} setWhatsApp={value => {
                                setDestinationsConfirmed(false)
                                setDetails(current => current && { ...current, whatsapp_e164: value, operational_whatsapp_enabled: false })
                            }} />
                        {!details.phone_e164 && details.whatsapp_e164 && original?.whatsapp_e164 && <button type="button" disabled={busy}
                            className="text-lime-300" onClick={() => {
                                setDestinationsConfirmed(false)
                                setDetails(current => current && { ...current, phone_e164: current.whatsapp_e164 })
                            }}>Use the existing WhatsApp number as the mobile number</button>}
                        {!adding && guardian?.has_relationship && !guardian.linked && original && validGuardianPhone(original.phone_e164 ?? '') &&
                            <p className="text-amber-200">Contact details are recorded. Review the contact details for this player before using them for communications.</p>}
                        {!validGuardianPhone(details.phone_e164 ?? '') && <p className="text-amber-200">Enter a valid mobile number to save.</p>}
                        {!sharedNumber && !validGuardianPhone(details.whatsapp_e164 ?? '') && <p className="text-amber-200">Enter a valid alternative WhatsApp number.</p>}
                        <GuardianPreferences value={details.squad_contact_preference ?? 'none'} disabled={busy}
                            change={value => setDetails(current => current && { ...current, squad_contact_preference: value })} />
                        <h4 className="border-t border-white/10 pt-3 font-semibold">Communication permissions</h4>
                        <label className="block"><input type="checkbox" checked={details.operational_email_enabled} disabled={busy}
                            onChange={event => setDetails(current => current ? { ...current, operational_email_enabled: event.target.checked } : null)} /> Agreed to receive operational email</label>
                        <label className="block"><input type="checkbox" checked={details.operational_whatsapp_enabled} disabled={busy}
                            onChange={event => setDetails(current => current ? { ...current, operational_whatsapp_enabled: event.target.checked } : null)} /> Agreed to receive operational WhatsApp</label>
                        {(destinationChanged || (guardian?.has_relationship && !guardian.linked)) && <label className="block"><input type="checkbox" checked={destinationsConfirmed} disabled={busy}
                            onChange={event => setDestinationsConfirmed(event.target.checked)} /> I confirmed these contact details with this guardian.</label>}
                    </section>}
                </div>
            )}
            {addressMemberId && <SquadResidentialAddresses organisationId={organisationId} memberId={addressMemberId} />}
            {notice && <p className="mt-3 text-sm" role="alert">{notice}</p>}
        </GuardianDialog>
    )
}