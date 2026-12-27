import { useEffect, useState, type FormEvent } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { registrationCorrectionFields, type RegistrationCorrectionField } from '../../lib/registrationCorrectionFields'
import type { PublicRegistrationContext } from './PublicRegistrationWizard'
import { RegistrationClubCrest } from './RegistrationClubCrest'
import { RegistrationFooter } from './RegistrationFooter'
import { RegistrationSignature, type SignatureImage, type SignatureMethod } from './RegistrationSignature'
import { registrationAppearance } from './registrationAppearance'

type Address = { line1?: string; line2?: string; town?: string; county?: string; postcode?: string; country?: string }
type Contact = { name?: string; relationship?: string; phone?: string; email?: string }
type Correction = {
    reference: string; reason: string; fields: RegistrationCorrectionField[]; values: Record<RegistrationCorrectionField, string | null>
    guardian: string; relationship: string; email: string; contactPhone: string
    playerAddress?: Address; guardianAddress?: Address; emergencyPrimary?: Contact; emergencySecondary?: Contact
    medical?: { choice?: string; categories?: string[]; details?: string; instructions?: string }
    media?: Record<string, boolean>; declaration: string; declarationVersion: string
}

const field = 'mt-1 block min-h-11 w-full rounded-lg border px-3 py-2'
const primary = 'registration-primary min-h-11 rounded-lg px-4 py-2 font-bold disabled:opacity-50'
const secondary = 'min-h-11 rounded-lg border px-4 py-2 disabled:opacity-50'
const section = 'space-y-3 rounded-xl border p-4'

function addressText(address?: Address) {
    return address ? [address.line1, address.line2, address.town, address.county, address.postcode, address.country].filter(Boolean).join(', ') : ''
}

export function AccountlessRegistrationCorrection({ context, secret }: { context: PublicRegistrationContext; secret: string }) {
    const [masked, setMasked] = useState<string | null>(null)
    const [loading, setLoading] = useState(true)
    const [requestSent, setRequestSent] = useState(false)
    const [code, setCode] = useState('')
    const [session, setSession] = useState('')
    const [correction, setCorrection] = useState<Correction | null>(null)
    const [values, setValues] = useState<Partial<Record<RegistrationCorrectionField, string>>>({})
    const [signature, setSignature] = useState('')
    const [method, setMethod] = useState<SignatureMethod>('type')
    const [image, setImage] = useState<SignatureImage | null>(null)
    const [confirmed, setConfirmed] = useState(false)
    const [receipt, setReceipt] = useState('')
    const [busy, setBusy] = useState(false)
    const [message, setMessage] = useState('')

    useEffect(() => {
        let active = true
        void supabase.rpc('accountless_correction_contact', { p_secret: secret }).then(({ data }) => {
            if (active) { setMasked(data); setLoading(false) }
        })
        return () => { active = false }
    }, [secret])

    async function sendCode() {
        setBusy(true)
        setMessage('')
        try {
            const { error } = await supabase.functions.invoke('public-registration-verification', { body: { purpose: 'correction', secret } })
            if (error) setMessage('Verification email is unavailable. Contact the club if you need help.')
            else { setRequestSent(true); setMessage('If available, a code will arrive at the original email address. Allow a minute before requesting another.') }
        } catch {
            setMessage('Verification email is unavailable. Try again or contact the club.')
        } finally { setBusy(false) }
    }

    async function verify(event: FormEvent) {
        event.preventDefault()
        setBusy(true)
        setMessage('')
        try {
            const { data: token } = await supabase.rpc('confirm_accountless_correction_code', { p_secret: secret, p_code: code })
            const { data } = token ? await supabase.rpc('read_accountless_registration_correction', { p_secret: secret, p_session: token }) : { data: null }
            if (!data) setMessage('Could not verify the code. Check it, request a new code or contact the club.')
            else {
                setSession(token)
                setCorrection(data)
                setValues(Object.fromEntries((data as Correction).fields.map(key => [key, data.values[key] ?? ''])))
                setCode('')
            }
        } catch { setMessage('Could not verify the code. Try again.') }
        finally { setBusy(false) }
    }

    async function submit(event: FormEvent) {
        event.preventDefault()
        setBusy(true)
        setMessage('')
        try {
            const { data, error } = await supabase.rpc('submit_accountless_registration_correction', {
                p_secret: secret, p_session: session, p_changes: values, p_name: signature,
                p_confirmed: confirmed, p_image: image,
            })
            if (typeof data === 'string' && !error) { setReceipt(data); setCorrection(null); setSession(''); setImage(null); setValues({}); setSignature('') }
            else setMessage(error?.code === '22023' ? error.message : 'The correction could not be saved. Your verification may have expired or the application may have changed. Verify again or contact the club.')
        } catch { setMessage('Could not confirm submission. Try submitting again to recover the same reference.') }
        finally { setBusy(false) }
    }

    function display(key: RegistrationCorrectionField) {
        const editable = correction?.fields.includes(key)
        const type = key === 'dateOfBirth' ? 'date' : key === 'emergencyPhone' ? 'tel' : 'text'
        return <label className="block" key={key}>{registrationCorrectionFields[key]} <small>· {editable ? 'Correction required' : 'Locked'}</small>
            <input className={field} type={type} readOnly={!editable} required={editable}
                value={(editable ? values[key] : correction?.values[key]) ?? ''}
                onChange={event => { if (editable) setValues({ ...values, [key]: event.target.value }) }} />
        </label>
    }

    function locked(label: string, value?: string | null) {
        return value ? <div><dt className="font-semibold">{label} <small>· Locked</small></dt><dd className="break-words">{value}</dd></div> : null
    }

    return <main className="registration-wizard min-h-screen px-3 py-4 sm:p-6" style={registrationAppearance(context)}>
        <section className="mx-auto max-w-2xl space-y-4 rounded-2xl bg-[var(--registration-surface)] p-5 sm:p-8">
            <RegistrationClubCrest src={context.crest} />
            <p className="font-semibold">{context.club}</p>
            <p className="text-sm">{context.team} · {context.season}</p>
            <h1 className="text-xl font-bold">{receipt || correction ? 'Registration correction' : 'Verify your identity'}</h1>
            {receipt ? <div role="status">Your corrected application is with the club for review. Application reference {receipt}</div>
                : loading ? <p role="status">Checking the private link…</p>
                : correction ? <form className="space-y-4" onSubmit={submit}>
                    <div className={section}>
                        <h2 className="font-semibold">What the club asked you to correct</h2>
                        <p className="whitespace-pre-wrap">{correction.reason}</p>
                        <p className="text-sm">Application {correction.reference}. Other details are locked.</p>
                        <nav aria-label="Correction sections" className="flex flex-wrap gap-3 underline">
                            {correction.fields.some(key => key !== 'emergencyPhone') && <button type="button" onClick={() => document.getElementById('correction-player')?.scrollIntoView()}>Player details</button>}
                            {correction.fields.includes('emergencyPhone') && <button type="button" onClick={() => document.getElementById('correction-emergency')?.scrollIntoView()}>Emergency contact</button>}
                            <button type="button" onClick={() => document.getElementById('correction-sign')?.scrollIntoView()}>Declaration</button>
                        </nav>
                    </div>
                    <section id="correction-player" className={section}><h2 className="font-semibold">Player details</h2>
                        {(['firstName','surname','dateOfBirth'] as const).map(display)}
                        <dl>{locked('Residential address',addressText(correction.playerAddress))}</dl>
                    </section>
                    <section className={section}><h2 className="font-semibold">Applicant contact</h2><dl className="space-y-2">
                        {locked('Name',correction.guardian)}{locked('Relationship',correction.relationship)}
                        {locked('Email',correction.email)}{locked('Telephone',correction.contactPhone)}
                        {locked('Residential address',addressText(correction.guardianAddress))}
                    </dl></section>
                    <section id="correction-emergency" className={section}><h2 className="font-semibold">Emergency contacts</h2>
                        <dl className="space-y-2">{locked('Primary contact name',correction.emergencyPrimary?.name)}
                            {locked('Primary contact relationship',correction.emergencyPrimary?.relationship)}
                            {locked('Primary contact email',correction.emergencyPrimary?.email)}</dl>
                        {display('emergencyPhone')}
                        <dl>{locked('Secondary contact',[correction.emergencySecondary?.name,correction.emergencySecondary?.relationship,
                            correction.emergencySecondary?.phone,correction.emergencySecondary?.email].filter(Boolean).join(' · '))}</dl>
                    </section>
                    {correction.medical && <section className={section}><h2 className="font-semibold">Medical information</h2><dl className="space-y-2">
                        {locked('Declaration',correction.medical.choice === 'none' ? 'No conditions reported' :
                            correction.medical.choice === 'private' ? 'Discuss privately with the club' : 'Conditions reported')}
                        {locked('Conditions',correction.medical.categories?.join(', '))}
                        {locked('Details',correction.medical.details)}{locked('Instructions',correction.medical.instructions)}
                    </dl></section>}
                    {correction.media && <section className={section}><h2 className="font-semibold">Media permissions</h2><dl className="space-y-2">
                        {locked('Club website and match reports',correction.media.website ? 'Allowed' : 'Declined')}
                        {locked('Club social media',correction.media.social ? 'Allowed' : 'Declined')}
                        {locked('Match highlights',correction.media.highlights ? 'Allowed' : 'Declined')}
                        {locked('Livestreams',correction.media.livestream ? 'Allowed' : 'Declined')}
                        {locked('Promotional materials',correction.media.promotion ? 'Allowed' : 'Declined')}
                    </dl></section>}
                    <section id="correction-sign" className={section}><h2 className="font-semibold">Declaration and new signature</h2>
                        <details><summary>Read declaration {correction.declarationVersion}</summary>
                            <p className="whitespace-pre-wrap">{correction.declaration}</p></details>
                        <label className="flex gap-2"><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} />
                            I confirm the corrected information is accurate.</label>
                        <RegistrationSignature name={signature} onName={setSignature} image={image} onImage={setImage}
                            method={method} onMethod={setMethod} field={field} label="Signatory full name" />
                        <button className={primary} disabled={busy || !confirmed || !signature.trim() || method !== 'type' && !image}>Submit corrected application</button>
                        <button type="button" className={secondary} disabled={busy}
                            onClick={() => { setCorrection(null); setSession(''); setValues({}); setImage(null); setSignature(''); setConfirmed(false); setMethod('type'); setRequestSent(false); setMessage('') }}>Back</button>
                    </section>
                </form> : masked ? <div className={section}>
                    <p>Verify the original registered email to open the application. No account or password is required.</p>
                    <p>Original email <strong>{masked}</strong></p>
                    <button type="button" className={requestSent ? secondary : primary} disabled={busy} onClick={() => void sendCode()}>
                        {requestSent ? 'Resend code' : 'Send verification code'}
                    </button>
                    {requestSent && <form className="space-y-3" onSubmit={verify}>
                        <label className="block">Verification code<input className={field} inputMode="numeric" autoComplete="one-time-code"
                            value={code} maxLength={6} onChange={event => setCode(event.target.value.replace(/\D/g,''))} required /></label>
                        <button type="submit" className={primary} disabled={busy || code.length !== 6}>Verify and continue</button>
                    </form>}
                </div> : <p>This private correction is unavailable. Ask the club for a current link.</p>}
            {message && <p role="status">{message}</p>}
            <RegistrationFooter />
        </section>
    </main>
}
