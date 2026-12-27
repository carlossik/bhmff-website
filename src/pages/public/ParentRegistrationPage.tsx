import { AccountlessRegistrationCorrection } from './AccountlessRegistrationCorrection'
import { PrivateRegistrationCorrection } from './PrivateRegistrationCorrection'
import { RegistrationReceipt } from './RegistrationReceipt'
import { RegistrationSignature, type SignatureImage, type SignatureMethod } from './RegistrationSignature'
import { PlayerIdentifierField, usePlayerIdentifierScheme } from '../../components/common/PlayerIdentifier'
import { ReviewFields, ReviewSection } from './RegistrationReviewSummary'
import { RelationshipSelect } from '../../components/common/RelationshipSelect'
import { registrationAgeCheck } from './registrationAgeCheck'
import { RegistrationClubCrest } from './RegistrationClubCrest'
import { RegistrationFooter } from './RegistrationFooter'
import { registrationAppearance } from './registrationAppearance'
import { ParticipantSexField, eligibilityLabel } from './ParticipantSexField'
import { GuardianPhoneFields, GuardianPreferences, type GuardianPreference, validGuardianPhone } from '../../components/admin/Squad/GuardianDialog'
import { PublicRegistrationWizard, type PublicRegistrationContext } from './PublicRegistrationWizard'
import { RegistrationPhoto } from './RegistrationPhoto'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { supabase } from '../../lib/supabaseClient'

type RegistrationContext = {
    club: string; team: string; season: string; declarationId: string
    declarationVersion: string; declarationText: string
    registrationMode?: 'adult' | 'youth'; ageCutoff?: string | null; minimumAge?: number | null; maximumAge?: number | null
}
const steps = ['Player', 'Parent / Guardian', 'Permissions', 'Review and sign']
const field = 'mt-1 block min-h-11 w-full rounded-lg border px-3 py-2'
const primary = 'registration-primary min-h-11 rounded-lg px-4 py-2 font-bold disabled:opacity-50'
const initial = { first: '', last: '', dob: '', guardian: '', mobile: '', relationship: '', signature: '',
    authority: false, email: false, whatsapp: false, publicity: false }

const continuationKey = 'thq.registration.auth-continuation'

function currentRegistrationSecret() {
    const token = new URLSearchParams(location.hash.slice(1)).get('token')
    if (token) return token
    try {
        const value = JSON.parse(sessionStorage.getItem(continuationKey) ?? 'null')
        return value && value.expires > Date.now() && /^[a-f0-9]{64}$/.test(value.secret) ? value.secret : ''
    } catch { return '' }
}
export function ParentRegistrationPage() {
    const [secret, setSecret] = useState(currentRegistrationSecret)
    useEffect(() => {
        function switchRegistration() {
            const next = currentRegistrationSecret()
            if (next) setSecret(next)
        }
        window.addEventListener('hashchange', switchRegistration)
        return () => window.removeEventListener('hashchange', switchRegistration)
    }, [])
    return <RegistrationEntry key={secret} secret={secret} />
}

function RegistrationEntry({ secret }: { secret: string }) {
    const [context, setContext] = useState<PublicRegistrationContext | null>(null)
    const [loading, setLoading] = useState(true)
    useEffect(() => {
        let active = true
        if (new URLSearchParams(location.hash.slice(1)).has('token')) {
            history.replaceState(history.state, '', location.pathname + location.search)
        }
        async function open() {
            try {
                if (!/^[a-f0-9]{64}$/.test(secret)) return
                const { data } = await supabase.rpc('get_registration_context_with_category', { p_secret: secret })
                if (active) setContext(data)
            } finally {
                if (active) setLoading(false)
            }
        }
        void open()
        return () => { active = false }
    }, [secret])
    if (loading) return <main className="p-6" role="status">Checking registration link…</main>
    if (!context) return <main className="registration-wizard min-h-screen px-3 py-4 sm:p-6">
        <section className="mx-auto max-w-xl space-y-4 rounded-2xl bg-[var(--registration-surface)] p-5 sm:p-8">
            <h1 className="text-xl font-bold">Registration link unavailable</h1>
            <p>Ask the club for a current link.</p>
            <RegistrationFooter />
        </section>
    </main>
    if (context.accountlessCorrection) return <AccountlessRegistrationCorrection context={context} secret={secret} />
    if (context.privateCorrection) return <PrivateRegistrationCorrection context={context} secret={secret} />
    if (!context.individual) return <PublicRegistrationWizard context={context} secret={secret} />
    return <RegistrationFlow secret={secret} branding={context} />
}

function RegistrationFlow({ secret, branding }: { secret: string; branding: PublicRegistrationContext }) {
    const [request] = useState(() => crypto.randomUUID())
    const [context, setContext] = useState<RegistrationContext | null>(null)
    const [sex,setSex] = useState('')
    const [draft, setDraft] = useState(initial)
    const [step, setStep] = useState(0)
    const [busy, setBusy] = useState(true)
    const [error, setError] = useState('')
    const [signIn, setSignIn] = useState(false)
    const [accountAction, setAccountAction] = useState<'signIn' | 'create' | 'recover'>('signIn')
    const [accountNotice, setAccountNotice] = useState('')
    const registrationAuthEnabled = import.meta.env.VITE_REGISTRATION_AUTH_EMAIL_PREVIEW === 'true'
    const [accountEmail, setAccountEmail] = useState('')
    const [signedInEmail, setSignedInEmail] = useState('')
    const [applicantEmail, setApplicantEmail] = useState('')
    const [accountAccepted, setAccountAccepted] = useState(false)
    const [password, setPassword] = useState('')
    const [sessionRevision, setSessionRevision] = useState(0)
    const identifierScheme = usePlayerIdentifierScheme(secret)
    const [identifier, setIdentifier] = useState('')
    const [receipt, setReceipt] = useState('')
    const [registered, setRegistered] = useState(false)
    const [whatsappNumber, setWhatsAppNumber] = useState('')
    const [sharedMobile, setSharedMobile] = useState(true)
    const [preference, setPreference] = useState<GuardianPreference>('none')
    const [photo, setPhoto] = useState<File | null>(null)
    const [photoPreview, setPhotoPreview] = useState('')
    const [editSnapshot, setEditSnapshot] = useState<(() => void) | null>(null)
    useEffect(() => {
        if (!photo) { setPhotoPreview(''); return }
        const preview = URL.createObjectURL(photo)
        setPhotoPreview(preview)
        return () => URL.revokeObjectURL(preview)
    }, [photo])
    const [photoUploaded, setPhotoUploaded] = useState(false)
    const heading = useRef<HTMLHeadingElement>(null)
    const submitting = useRef(false)

    useEffect(() => {
        if (location.pathname === '/register/player' && new URLSearchParams(location.hash.slice(1)).has('token')) history.replaceState(history.state, '', location.pathname + location.search)
        let active = true
        async function load() {
            const session = await supabase.auth.getSession()
            if (!active) return
            if (!session.data.session) {
                setSignIn(true)
                setBusy(false)
                return
            }
            setSignedInEmail(session.data.session.user.email ?? '')
            const { data, error: failure } = await supabase.rpc('get_club_registration_context', { p_secret: secret })
            if (!active) return
            if (failure || !data) setError('This link is unavailable for your account. Contact the club for a current link.')
            else {
                setContext(data)
                try { sessionStorage.removeItem(continuationKey) } catch { /* Storage may be unavailable. */ }
            }
            setBusy(false)
        }
        void load()
        return () => { active = false }
    }, [secret, sessionRevision])

    const adult = context?.registrationMode === 'adult'
    const requiresDob = branding.dateOfBirthRequired || !adult || context?.minimumAge != null || context?.maximumAge != null

    function change<K extends keyof typeof draft>(key: K, value: (typeof draft)[K]) {
        setDraft(current => ({ ...current, [key]: value }))
    }

    function editReview(destination: number) {
        setEditSnapshot(() => () => {
            setDraft(draft); setSex(sex); setIdentifier(identifier); setPhoto(photo); setApplicantEmail(applicantEmail)
            setWhatsAppNumber(whatsappNumber); setSharedMobile(sharedMobile); setPreference(preference)
        })
        goTo(destination)
    }

    const [signatureImage,setSignatureImage] = useState<SignatureImage | null>(null)
    const [signatureMethod,setSignatureMethod] = useState<SignatureMethod>('type')
    const signatureSubject = JSON.stringify([context?.declarationId,context?.declarationText,draft.first,draft.last,
        draft.dob,draft.guardian,draft.mobile,draft.relationship,draft.email,draft.whatsapp,draft.publicity,
        sex,identifier,applicantEmail,whatsappNumber,sharedMobile,preference])
    useEffect(()=>{
        if (editSnapshot) return
        setDraft(current=>current.authority || current.signature ? {...current,authority:false,signature:''} : current)
        setSignatureImage(null)
        setSignatureMethod('type')
    },[signatureSubject,photo])
    function returnToReview(save: boolean) {
        if (!save) editSnapshot?.()
        else {
            setDraft(current => ({ ...current, authority:false, signature:'' }))
            setSignatureImage(null)
            setSignatureMethod('type')
        }
        setEditSnapshot(null)
        goTo(3)
    }

    function goTo(next: number) {
        setStep(next)
        setError('')
        requestAnimationFrame(() => heading.current?.focus())
    }

    async function switchAccount() {
        setBusy(true)
        setError('')
        const { error: failure } = await supabase.auth.signOut({ scope: 'local' })
        if (failure) {
            setError('Could not switch accounts. Try again before continuing.')
            setBusy(false)
            return
        }
        setContext(null)
        setSignedInEmail('')
        setAccountEmail('')
        setApplicantEmail('')
        setAccountAccepted(false)
        setEditSnapshot(null)
        setDraft(initial)
        setIdentifier('')
        setPhoto(null)
        setPhotoUploaded(false)
        setSharedMobile(true)
        setWhatsAppNumber('')
        setPreference('none')
        setStep(0)
        setSignIn(true)
        setBusy(false)
    }

    async function next(event: FormEvent<HTMLFormElement>) {
        event.preventDefault()
        if (!context || busy || submitting.current) return
        if (step === 0 && !sex) { setError('Choose a sex option, including Prefer not to say.'); return }
        if (step === 0) {
            const birth = new Date(draft.dob + 'T00:00:00')
            const today = new Date()
            const adultCutoff = new Date(today.getFullYear() - 18, today.getMonth(), today.getDate())
            if (!draft.first.trim() || !draft.last.trim()) { setError('Enter the player’s first and last names.'); return }
            if ((requiresDob || draft.dob) && (!Number.isFinite(birth.getTime()) || birth > today ||
                (adult ? birth > adultCutoff : birth <= adultCutoff))) {
                setError(adult ? 'Enter a valid date of birth for an adult player.' : 'Enter a valid date of birth for a player under 18.'); return
            }

        }
        if (step === 1 && (!applicantEmail.trim() ||
            applicantEmail.trim().toLowerCase() !== signedInEmail.toLowerCase())) {
            setError('Enter the email address for your verified account, or switch to the applicant’s account.')
            return
        }
        if (step === 1 && ((!adult && !draft.guardian.trim()) || !validGuardianPhone(draft.mobile))) {
            setError(adult ? 'Enter a valid mobile number.' : 'Enter the parent or guardian’s name and a valid mobile number.'); return
        }
        if (step === 1 && !sharedMobile && !validGuardianPhone(whatsappNumber)) {
            setError('Enter a valid alternative WhatsApp number.'); return
        }
        if (editSnapshot) { returnToReview(true); return }
        if (step < steps.length - 1) { goTo(step + 1); return }
        if (!draft.signature.trim() || (signatureMethod!=='type' && !signatureImage)) { setError('Enter your full name as your signature.'); return }
        submitting.current = true
        setBusy(true)
        setError('')
        try {
            if (photo && !photoUploaded) {
                const { error: uploadError } = await supabase.functions.invoke('club-registration-photo', {
                    body: photo, headers: { 'x-registration-link': secret, 'x-registration-request': request },
                })
                if (uploadError) {
                    setError('The private photograph could not be uploaded. Check the file or submit without a photograph.')
                    return
                }
                setPhotoUploaded(true)
            }
            const { data, error: failure } = await supabase.rpc(signatureImage ? 'submit_individual_registration_with_signature_image' : identifierScheme ? 'submit_individual_registration_with_external_identifier' : 'submit_individual_registration_with_participant_sex', {
                ...(identifierScheme && { p_identifier: identifier.trim() || null }),
                ...(signatureImage && { p_signature_image: signatureImage }),
                p_sex: sex,
                p_applicant_email: applicantEmail,
                p_secret: secret, p_request: request, p_declaration: context.declarationId,
                p_first: draft.first, p_last: draft.last, p_dob: draft.dob || null, p_guardian: adult ? draft.first.trim() + ' ' + draft.last.trim() : draft.guardian,
                p_mobile: draft.mobile, p_relationship: adult ? 'self' : draft.relationship, p_signature: draft.signature,
                p_authority: draft.authority, p_email_consent: draft.email, p_whatsapp_consent: draft.whatsapp,
                p_publicity: draft.publicity, p_preferred_channel: preference,
                p_alternative_whatsapp: sharedMobile ? null : whatsappNumber,
            })
            if (failure || !data) {
                setError(failure?.code === '22023' || failure?.code === '23505' || failure?.code === '42501'
                    ? failure.message : 'The application could not be submitted. Please retry or contact the club.')
                return
            }
            const status = await supabase.rpc('get_club_registration_receipt', { p_receipt: data })
            setRegistered(status.data === 'registered')
            setReceipt(data)
        } finally {
            submitting.current = false
            setBusy(false)
        }
    }

    async function submitAccount(event: FormEvent<HTMLFormElement>) {
        event.preventDefault()
        if (busy) return
        setBusy(true)
        setError('')
        setAccountNotice('')
        const email = accountEmail.trim()
        try {
            if (accountAction === 'signIn') {
                const { error: failure } = await supabase.auth.signInWithPassword({ email, password })
                if (failure) setError('Sign-in failed. Check your verified account or reset your password.')
                else { setSignIn(false); setSessionRevision(value => value + 1) }
                return
            }
            if (!registrationAuthEnabled || !/^[a-f0-9]{64}$/.test(secret)) {
                setError('Open your registration invitation before continuing.')
                return
            }
            const { data: allowed, error: checkError } = await supabase.rpc('can_start_registration_account', { p_secret: secret, p_email: email })
            if (checkError || !allowed) {
                setError('This registration link is unavailable for that email address. Check the invitation and try again.')
                return
            }
            try { sessionStorage.setItem(continuationKey, JSON.stringify({ secret, expires: Date.now() + 60 * 60 * 1000 })) } catch { /* Reopening the invitation also works. */ }
            const result = accountAction === 'create'
                ? await supabase.auth.signUp({ email, password, options: { emailRedirectTo: location.origin + '/register/player' } })
                : await supabase.auth.resetPasswordForEmail(email, { redirectTo: location.origin + '/admin/reset-password' })
            if (result.error) {
                setError('The account request could not be completed. Check your details and try again.')
                return
            }
            setAccountNotice(accountAction === 'create'
                ? 'Check your mailbox for a verification link. After verifying, return here or reopen your original invitation to sign in.'
                : 'If this account exists, a password reset email will arrive. After resetting, return here or reopen your original invitation.')
            setAccountAction('signIn')
        } catch {
            setError('The account service is temporarily unavailable. Try again.')
        } finally { setPassword(''); setBusy(false) }
    }

    const appearance=registrationAppearance(branding)
    const ageWarning = context ? registrationAgeCheck(draft.dob, context) : null
    return <main className="registration-wizard min-h-screen p-4 sm:p-8"
        style={appearance}>
        <section className="mx-auto max-w-xl space-y-5 rounded-2xl border border-[var(--registration-pending)] bg-[var(--registration-surface)] p-5 sm:p-8">
            <header className="space-y-1 text-center">
                {branding.crest && /^https:\/\//i.test(branding.crest) &&
                    <RegistrationClubCrest src={branding.crest} />}
                <h1 className="text-2xl font-bold">{branding.club}</h1>
                <p className="text-lg font-semibold">Player Registration</p>
                <p className="text-[var(--registration-progress-muted)]">{branding.team}{branding.ageGroup && ' · ' + branding.ageGroup} · {branding.season}{branding.eligibilityCategory && ' · '+eligibilityLabel(branding.eligibilityCategory)}</p>
            </header>
            {ageWarning?.discrepant && <p role="status" className="registration-warning rounded-xl border p-3">
                {ageWarning.description} You can submit the application for club review.
            </p>}
            {error && <p role="alert" className="registration-validation rounded-lg border p-3">{error}</p>}
            {accountNotice && <p role="status" className="rounded-lg border border-[var(--registration-pending)] p-3">{accountNotice}</p>}
            {signIn && <form className="space-y-3" onSubmit={submitAccount}>
                <p>{accountAction === 'create' ? 'Create a verified account to continue.' :
                    accountAction === 'recover' ? 'Reset the password for your registration account.' :
                        'Sign in with your verified account to open this registration.'}</p>
                <label className="block">Account email<input className={field} autoComplete="username" type="email" required value={accountEmail} onChange={e => setAccountEmail(e.target.value)} /></label>
                {accountAction !== 'recover' && <label className="block">Password
                    <input className={field} autoComplete={accountAction === 'create' ? 'new-password' : 'current-password'}
                        type="password" minLength={accountAction === 'create' ? 10 : undefined} required value={password} onChange={e => setPassword(e.target.value)} />
                </label>}
                <button className={primary} disabled={busy}>{accountAction === 'create' ? 'Create account' : accountAction === 'recover' ? 'Request reset link' : 'Sign in'}</button>
                {registrationAuthEnabled && <div className="flex flex-wrap gap-4">
                    {accountAction === 'signIn' ? <>
                        <button type="button" className="registration-text-action" disabled={busy} onClick={() => { setPassword(''); setError(''); setAccountAction('create') }}>Create an account</button>
                        <button type="button" className="registration-text-action" disabled={busy} onClick={() => { setPassword(''); setError(''); setAccountAction('recover') }}>Forgot password</button>
                    </> : <button type="button" className="registration-text-action" disabled={busy} onClick={() => { setPassword(''); setError(''); setAccountAction('signIn') }}>Back to sign in</button>}
                </div>}
            </form>}
            {!context && busy && !signIn && <p role="status">Checking registration link…</p>}
            {receipt && <RegistrationReceipt registered={registered} reference={receipt}>
                {registered ? 'The player has been registered with this club.' : 'Your club will review your application and let you know the outcome.'}
                {' Official league registration is handled separately.'}
            </RegistrationReceipt>}
            {signedInEmail && !signIn && !receipt && <section className="space-y-2 rounded-xl border border-[var(--registration-pending)] p-4" aria-label="Registration account">
                <p>Signed in as <strong className="break-all">{signedInEmail}</strong></p>
                <div className="flex flex-wrap gap-3">
                    {context && !accountAccepted && <button type="button" className={primary} disabled={!signedInEmail || busy} onClick={() => setAccountAccepted(true)}>Continue with this account</button>}
                    <button type="button" className="rounded-lg border border-[var(--registration-pending)] px-4 py-2" disabled={busy} onClick={() => void switchAccount()}>Switch account</button>
                </div>
                {!accountAccepted && <p className="text-sm text-[var(--registration-progress-muted)]">Use the verified account of the person completing this application.</p>}
            </section>}
            {context && accountAccepted && !receipt && <form className="space-y-4" onSubmit={next}>
                <progress className="registration-native-progress w-full" max={steps.length} value={step + 1} aria-label="Registration progress" />
                <h2 ref={heading} tabIndex={-1} className="text-xl font-bold">Step {step + 1} of {steps.length} · {adult && step === 1 ? 'Player contact' : steps[step]}</h2>
                {step === 0 && <div className="space-y-3">
                    <label className="block">First name<input className={field} required maxLength={100} value={draft.first} onChange={e => change('first', e.target.value)} /></label>
                    <label className="block">Last name<input className={field} required maxLength={100} value={draft.last} onChange={e => change('last', e.target.value)} /></label>
                    <label className="block">Date of birth{!requiresDob && ' (optional)'}<input className={field} type="date" required={requiresDob} value={draft.dob} onChange={e => change('dob', e.target.value)} /></label>
                    <ParticipantSexField value={sex} onChange={setSex} disabled={busy} />
                    {identifierScheme && <PlayerIdentifierField scheme={identifierScheme} value={identifier} onChange={setIdentifier} field={field} guardian={!adult} />}
                    <RegistrationPhoto photo={photo} onChange={setPhoto} disabled={busy || photoUploaded} />
                </div>}
                {step === 1 && <div className="space-y-3">
                    {!adult && <label className="block">Guardian full name<input className={field} required maxLength={160} value={draft.guardian} onChange={e => change('guardian', e.target.value)} /></label>}
                    <GuardianPhoneFields organisationCountry={branding.country} mobile={draft.mobile} whatsapp={whatsappNumber} initialShared={sharedMobile} onSharedChange={setSharedMobile}
                        setMobile={value => { change('mobile', value); if (sharedMobile) change('whatsapp', false) }}
                        setWhatsApp={value => { setWhatsAppNumber(value); change('whatsapp', false) }} />
                    <GuardianPreferences value={preference} change={setPreference} />
                    {!adult && <RelationshipSelect fieldClassName={field} value={draft.relationship}
                        onChange={relationship => change('relationship', relationship)} />}
                    <label className="block">{adult ? 'Player email address' : 'Parent or guardian email address'}
                        <input className={field} type="email" required maxLength={254} autoComplete="email"
                            value={applicantEmail} onChange={event => setApplicantEmail(event.target.value)} />
                    </label>
                    <p className="text-sm text-[var(--registration-progress-muted)]">The address must match the verified account completing this application.</p>
                </div>}
                {step === 2 && <div className="space-y-3">
                    <fieldset className="space-y-2"><legend className="font-semibold">Optional registration and club updates</legend>
                        <p className="text-sm">Your contact preference does not turn on automatic updates. Choose which channels the club may use after verification. These choices are separate from publicity permission.</p>
                        <label className="flex gap-2"><input type="checkbox" checked={draft.email} onChange={e => change('email', e.target.checked)} /> I agree to receive operational email</label>
                        <label className="flex gap-2"><input type="checkbox" checked={draft.whatsapp} onChange={e => change('whatsapp', e.target.checked)} /> I agree to receive operational WhatsApp messages</label>
                    </fieldset>
                    <fieldset className="border-t border-[var(--registration-pending)] pt-3"><legend className="font-semibold">Optional publicity permission</legend>
                        <label className="flex gap-2"><input type="checkbox" checked={draft.publicity} onChange={e => change('publicity', e.target.checked)} /> I give permission for club publicity use</label>
                    </fieldset>
                </div>}
                {step === 3 && <div className="space-y-3">
                    <p className="text-sm">Check your information before signing and submitting.</p>
                    {photoPreview && <img src={photoPreview} alt="Player photograph preview" className="size-20 rounded-xl object-cover" />}
                    <ReviewSection label="Player details" onEdit={() => editReview(0)}>
                        <ReviewFields rows={[
                            ['Full name',draft.first+' '+draft.last],['Date of birth',draft.dob],['Sex',sex.replace(/_/g,' ')],
                            ...(identifierScheme ? [[identifierScheme.label,identifier] as const] : []),
                            ['Club',branding.club],['Team',branding.team],['Season',branding.season],['Photograph',photo ? 'Attached' : 'Not attached'],
                        ]} />
                    </ReviewSection>
                    <ReviewSection label={adult ? 'Contact details' : 'Parent or guardian details'} onEdit={() => editReview(1)}>
                        <ReviewFields rows={[
                            ...(!adult ? [['Name',draft.guardian],['Relationship',draft.relationship]] as const : []),
                            ['Email',applicantEmail],['Telephone',draft.mobile],['WhatsApp',sharedMobile ? draft.mobile : whatsappNumber],
                            ['Preferred contact method',preference==='none' ? 'No preference' : preference],
                        ]} />
                    </ReviewSection>
                    <ReviewSection label="Permissions" onEdit={() => editReview(2)}>
                        <ReviewFields rows={[
                            ['Operational email',draft.email ? 'Permitted' : 'Not permitted'],
                            ['Operational WhatsApp',draft.whatsapp ? 'Permitted' : 'Not permitted'],
                            ['Club publicity',draft.publicity ? 'Permitted' : 'Not permitted'],
                        ]} />
                    </ReviewSection>
                    <section className="rounded-lg border border-[var(--registration-pending)] p-3" aria-label="Club declaration">
                        <h3 className="font-bold">Club declaration · {context.declarationVersion}</h3>
                        <p className="whitespace-pre-wrap">{context.declarationText}</p>
                        <p className="mt-2 text-sm text-[var(--registration-progress-muted)]">The submission time is recorded when you sign.</p>
                    </section>
                    <label className="flex gap-2"><input type="checkbox" required checked={draft.authority} onChange={e => change('authority', e.target.checked)} /> {adult ? 'I am at least 18, am registering myself and confirm these details are accurate.' : 'I am authorised to register this child and confirm the details are accurate.'}</label>
                    <RegistrationSignature label="Type your full name to sign" field={field} name={draft.signature}
                        onName={name=>change('signature',name)} image={signatureImage} onImage={setSignatureImage}
                        method={signatureMethod} onMethod={setSignatureMethod} />
                </div>}
                <footer className="flex justify-between gap-3 border-t border-[var(--registration-pending)] pt-4">
                    {(step > 0 || editSnapshot) && <button type="button" className="rounded-lg border border-[var(--registration-pending)] px-4 py-2" disabled={busy} onClick={() => editSnapshot ? returnToReview(false) : goTo(step - 1)}>{editSnapshot ? 'Cancel and return to review' : 'Back'}</button>}
                    {step === 3 && <p className="text-sm">If your invitation requires club approval, the club will review your application before registration is complete.</p>}
                    <button className={primary + ' ml-auto'} disabled={busy}>{busy ? 'Submitting…' : editSnapshot ? 'Save and return to review' : step === 3 ? 'Submit application' : 'Continue'}</button>
                </footer>
            </form>}
            <RegistrationFooter />
        </section>
    </main>
}
