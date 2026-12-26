import { RelationshipSelect } from '../../common/RelationshipSelect'
import { InternationalTelephoneInput } from '../../common/InternationalTelephoneInput'
import { useEffect, useState, type FormEvent } from 'react'
import { supabase } from '../../../lib/supabaseClient'
import { RegistrationAddressFields, type RegistrationAddress } from '../../../pages/public/RegistrationAddressFields'

type Contact = { name: string; relationship: string; relationshipDescription?: string; phone: string; email?: string }
type Correction = {
    first: string; last: string; dob: string; guardian: string; relationship: string; email: string; mobile: string; whatsapp: string
    playerAddress?: RegistrationAddress; guardianAddress?: RegistrationAddress
    emergencyPrimary?: Contact; emergencySecondary?: Contact
}
const field = 'mt-1 block w-full rounded-lg border border-[#304335] bg-[#14241a] px-3 py-2 text-[#f5f7f5]'

export function StaffRegistrationCorrection({ organisationId, submissionId, initial, onCancel, onSaved }: {
    organisationId: string; submissionId: string; initial: Correction; onCancel: () => void; onSaved: () => void
}) {
    const [draft, setDraft] = useState(initial)
    const [original, setOriginal] = useState(initial)
    const [reason, setReason] = useState('')
    const [confirmation, setConfirmation] = useState('')
    const [loading, setLoading] = useState(true)
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState('')
    useEffect(() => {
        let active = true
        const args = { p_org: organisationId, p_submission: submissionId }
        void Promise.all([supabase.rpc('get_public_registration_address_review', args),
            supabase.rpc('get_public_registration_review', args)]).then(([address, review]) => {
            if (!active) return
            const scope = { ...initial, playerAddress: address.data?.player, guardianAddress: address.data?.guardian,
                emergencyPrimary: review.data?.emergencyPrimary, emergencySecondary: review.data?.emergencySecondary }
            setDraft(scope)
            setOriginal(scope)
        }).finally(() => { if (active) setLoading(false) })
        return () => { active = false }
    }, [organisationId, submissionId])

    const fields = [
        ['first', 'First name'], ['last', 'Last name'], ['dob', 'Date of birth'],
        ['guardian', 'Guardian name'], ['email', 'Email address'], ['mobile', 'Telephone'], ['whatsapp', 'Alternative WhatsApp number'],
    ] as const
    const patch = Object.fromEntries(Object.entries(draft).filter(([key, value]) =>
        value !== undefined && JSON.stringify(value) !== JSON.stringify(original[key as keyof Correction])))
    const saveProblem = busy ? 'Saving the correction.'
        : loading ? 'Loading the application.'
        : !draft.first.trim() ? 'Enter the player’s first name.'
        : !draft.last.trim() ? 'Enter the player’s last name.'
        : !draft.guardian.trim() ? 'Enter the applicant’s full name.'
        : draft.relationship !== 'self' && !draft.dob ? 'Enter the player’s date of birth.'
        : draft.relationship !== 'self' && !draft.relationship ? 'Select the guardian relationship.'
        : draft.email.trim() && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(draft.email.trim()) ? 'Enter a valid email address.'
        : Object.keys(patch).length === 0 ? 'Change at least one application field.'
        : !confirmation ? 'Select how the applicant or guardian confirmed the correction.'
        : !reason.trim() ? 'Enter the reason for the correction.' : null
    const canSave = !saveProblem

    async function save(event: FormEvent) {
        event.preventDefault()
        if (!canSave) return
        setBusy(true)
        setError('')
        try {
            const { error: failure } = await supabase.rpc('correct_staff_reviewed_registration', {
                p_org: organisationId, p_submission: submissionId, p_changes: patch, p_reason: reason.trim(), p_confirmed_via: confirmation,
            })
            if (failure) {
                setError(['42501','22023','23505'].includes(failure.code) ? failure.message : 'Could not save the correction. Check the fields and retry.')
                return
            }
            onSaved()
        } finally { setBusy(false) }
    }

    return <form className="space-y-4 rounded-2xl border border-[#304335] bg-[#17291c] p-4" onSubmit={event => void save(event)}>
        <h5 className="font-bold">Edit application</h5>
        <p className="text-sm text-[#aabcaf]">Use details confirmed by the applicant. The submitted signature, medical declaration and media permissions are preserved.</p>
        <fieldset disabled={busy || loading} className="grid gap-3 sm:grid-cols-2">
            {fields.map(([key, label]) => key === 'mobile' || key === 'whatsapp'
                ? <InternationalTelephoneInput key={key} label={label} fieldClassName={field} value={draft[key]}
                    preserveLegacy onChange={value => setDraft({ ...draft, [key]: value })} />
                : <label key={key}>{label}{(['first','last','guardian'].includes(key) || key === 'dob' && draft.relationship !== 'self') && ' (required)'}
                <input className={field} type={key === 'dob' ? 'date' : key === 'email' ? 'email' : 'text'}
                    required={key === 'first' || key === 'last' || key === 'guardian' || key === 'dob' && draft.relationship !== 'self'} value={draft[key]}
                    onChange={event => setDraft({ ...draft, [key]: event.target.value })} />
            </label>)}
            {draft.relationship !== 'self' && <RelationshipSelect fieldClassName={field} value={draft.relationship} onChange={relationship => setDraft({ ...draft, relationship })} />}
        </fieldset>
        {(['playerAddress','guardianAddress'] as const).map(key => {
            const address = draft[key]
            return address ? <details key={key} className="rounded-xl bg-[#14241a] p-3">
                <summary>{key === 'playerAddress' ? 'Player residential address' : 'Guardian residential address'}</summary>
                <RegistrationAddressFields label="Residential address" field={field} address={address}
                    onChange={value => setDraft({ ...draft, [key]: value })} />
            </details> : null
        })}
        {(['emergencyPrimary','emergencySecondary'] as const).map(key => {
            const contact = draft[key]
            return contact ? <details key={key} className="rounded-xl bg-[#14241a] p-3">
                <summary>{key === 'emergencyPrimary' ? 'Primary emergency contact' : 'Secondary emergency contact'}</summary>
                <div className="grid gap-3 pt-2 sm:grid-cols-2">
                    {(['name','relationship','phone','email'] as const).map(property => property === 'phone'
                        ? <InternationalTelephoneInput key={property} label="Telephone" fieldClassName={field} value={contact.phone}
                            preserveLegacy onChange={phone => setDraft({ ...draft, [key]: { ...contact, phone } })} />
                        : property === 'relationship' ? <RelationshipSelect key={property} emergency fieldClassName={field}
                            value={contact.relationship} description={contact.relationshipDescription}
                            onChange={relationship => setDraft({ ...draft, [key]: { ...contact, relationship, relationshipDescription: '' } })}
                            onDescriptionChange={relationshipDescription => setDraft({ ...draft, [key]: { ...contact, relationshipDescription } })} />
                        : <label key={property}>
                        {property === 'name' ? 'Name' : 'Email'}
                        <input className={field} value={contact[property] ?? ''}
                            onChange={event => setDraft({ ...draft, [key]: { ...contact, [property]: event.target.value } })} />
                    </label>)}
                </div>
            </details> : null
        })}
        <label className="block">How the applicant or guardian confirmed the change (required)
            <select className={field} required value={confirmation} onChange={event => setConfirmation(event.target.value)}>
                <option value="">Select confirmation method</option><option value="telephone">Telephone</option>
                <option value="in_person">In person</option><option value="written">Written confirmation</option>
            </select>
        </label>
        <label className="block">Reason for correction (required)<textarea className={field} required maxLength={500}
            value={reason} onChange={event => setReason(event.target.value)} /></label>
        {error && <p role="alert" className="text-[#fca5a5]">{error}</p>}
        {saveProblem && <p id="registration-correction-status" role="status">{saveProblem}</p>}
        <div className="flex flex-wrap justify-end gap-2">
            <button className="rounded-lg border border-[#304335] px-4 py-2" type="button" onClick={onCancel} disabled={busy}>Cancel</button>
            <button className="rounded-lg bg-[#a3e635] px-4 py-2 font-semibold text-[#142018] disabled:opacity-50" disabled={!canSave} aria-describedby={saveProblem ? "registration-correction-status" : undefined}>
                {busy ? 'Saving…' : 'Save correction'}
            </button>
        </div>
    </form>
}
