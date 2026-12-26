import { PlayerIdentifierField, usePlayerIdentifierScheme } from '../../components/common/PlayerIdentifier'
import { ReviewFields, ReviewSection } from './RegistrationReviewSummary'
import { RelationshipSelect } from '../../components/common/RelationshipSelect'
import { registrationAgeCheck } from './registrationAgeCheck'
import { RegistrationClubCrest } from './RegistrationClubCrest'
import { RegistrationFooter } from './RegistrationFooter'
import { registrationAppearance } from './registrationAppearance'
import { ParticipantSexField, eligibilityLabel } from './ParticipantSexField'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Check, ShieldCheck } from 'lucide-react'
import { supabase } from '../../lib/supabaseClient'
import { InternationalTelephoneInput } from '../../components/common/InternationalTelephoneInput'
import { parseTelephone } from '../../lib/telephone'
import { RegistrationAddressFields, emptyRegistrationAddress, registrationCountryName, validRegistrationAddress } from './RegistrationAddressFields'
import { RegistrationPhoto } from './RegistrationPhoto'
import './registrationWizard.css'

export type PublicRegistrationContext = {
    club: string; team: string; season: string; ageGroup?: string; crest?: string
    primaryColour?: string; secondaryColour?: string; country?: string; individual: boolean
    registrationMode: 'youth' | 'adult'; declarationId: string; declarationVersion: string
    theme?: import('../../theme/organisationTheme').OrganisationThemeSource; dateOfBirthRequired?: boolean
    eligibilityCategory?: string | null; declarationText: string; minimumAge?: number; maximumAge?: number; ageCutoff?: string
}

const stages = ['Player details', 'Contact details', 'Emergency contacts', 'Medical information', 'Media permissions', 'Review and sign']
const mediaLabels = {
    website: 'Club website and match reports',
    social: 'Social media publications',
    highlights: 'Match photographs and video highlights',
    livestream: 'Public livestreams',
    promotion: 'Promotional and marketing materials',
}
const conditions = ['Asthma', 'Diabetes', 'Severe allergies', 'Epilepsy', 'Heart condition', 'Previous serious injury', 'Medication needs', 'Other']
const emptyContact = { name: '', relationship: '', relationshipDescription: '', phone: '', email: '' }
const field = 'mt-1 block min-h-11 w-full rounded-xl border border-[var(--registration-pending)] bg-[var(--registration-input)] px-3 py-2 text-[var(--registration-text)]'
const primary = 'min-h-12 rounded-xl bg-[var(--registration-accent)] px-5 py-2 font-semibold text-[var(--registration-action-text)] disabled:opacity-50'
const panel = 'rounded-2xl border border-[var(--registration-pending)] bg-[var(--registration-card)] p-4'
const emailValid = (email: string) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim()) && email.trim().length <= 254
const contactValid = (contact: typeof emptyContact) => contact.name.trim() && contact.relationship.trim() &&
    parseTelephone(contact.phone) && (!contact.email.trim() || emailValid(contact.email))

function displayRelationship(value: string) {
    return value ? value[0].toUpperCase() + value.slice(1) : ''
}

function formatReviewDate(value: string) {
    return new Intl.DateTimeFormat('en-GB', { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(value + 'T00:00:00Z'))
}

function displayRegistrationAddress(address: ReturnType<typeof emptyRegistrationAddress>) {
    return [address.line1, address.line2, address.town, address.region, address.postcode, registrationCountryName(address.country)].filter(Boolean).join(', ')
}

function emergencyRows(contact: typeof emptyContact) {
    return [
        ['Full name',contact.name], ['Relationship to player', contact.relationship==='other' && contact.relationshipDescription
            ? contact.relationshipDescription : displayRelationship(contact.relationship)],
        ['Telephone',contact.phone], ['Email',contact.email],
    ] as const
}

export function PublicRegistrationWizard({ context, secret }: { context: PublicRegistrationContext; secret: string }) {
    const [editSession, setEditSession] = useState<{ cancel: () => void } | null>(null)
    const [step, setStep] = useState(-1)
    const [error, setError] = useState('')
    const [busy, setBusy] = useState(false)
    const identifierScheme = usePlayerIdentifierScheme(secret)
    const [identifier, setIdentifier] = useState('')
    const [receipt, setReceipt] = useState('')
    const [verification, setVerification] = useState<'unverified' | 'pending' | 'verified' | 'failed' | 'invalid'>('unverified')
    const [verificationCode, setVerificationCode] = useState('')
    const [verificationBusy, setVerificationBusy] = useState(false)
    const [verifiedAddress, setVerifiedAddress] = useState('')
    const [recovering, setRecovering] = useState(false)
    const [recoveryReference, setRecoveryReference] = useState('')
    const [recoveryEmail, setRecoveryEmail] = useState('')
    const [playerAddress, setPlayerAddress] = useState(() => emptyRegistrationAddress(context.country))
    const [guardianAddress, setGuardianAddress] = useState(() => emptyRegistrationAddress(context.country))
    const [sameAddress, setSameAddress] = useState(true)
    const [sex,setSex] = useState('')
    const [player, setPlayer] = useState({ first: '', last: '', dob: '' })
    const [contact, setContact] = useState(emptyContact)
    const [preference, setPreference] = useState('none')
    const [alternative, setAlternative] = useState('')
    const [shareMobile, setShareMobile] = useState(true)
    const [emailConsent, setEmailConsent] = useState(false)
    const [whatsAppConsent, setWhatsAppConsent] = useState(false)
    const [reuse, setReuse] = useState(context.registrationMode === 'youth')
    const [emergency, setEmergency] = useState(emptyContact)
    const [additional, setAdditional] = useState(false)
    const [secondary, setSecondary] = useState(emptyContact)
    const [medical, setMedical] = useState({ choice: '', categories: [] as string[], details: '', instructions: '' })
    const [media, setMedia] = useState<Partial<Record<keyof typeof mediaLabels, boolean>>>({})
    const [authority, setAuthority] = useState(false)
    const [signature, setSignature] = useState('')
    const [photo, setPhoto] = useState<File | null>(null)
    const [photoPreview, setPhotoPreview] = useState('')
    const [uploaded, setUploaded] = useState(false)
    const inFlight = useRef(false)
    const request = useRef(crypto.randomUUID())
    const focus = useRef<HTMLHeadingElement>(null)
    const adult = context.registrationMode === 'adult'
    const stageLabels = adult ? stages : stages.map((stage, index) => index === 1 ? 'Parent or guardian details' : stage)
    const dateRequired = context.dateOfBirthRequired || !adult || context.minimumAge != null || context.maximumAge != null
    const crest = context.crest && /^https:\/\//i.test(context.crest) ? context.crest : ''
    const appearance=registrationAppearance(context)

    const emergencyPrimary = reuse ? contact : emergency

    useEffect(() => {
        const previous = document.title
        document.title = context.club + ' | Player Registration'
        return () => { document.title = previous }
    }, [context.club])

    useEffect(() => {
        if (!photo) { setPhotoPreview(''); return }
        const url = URL.createObjectURL(photo)
        setPhotoPreview(url)
        return () => URL.revokeObjectURL(url)
    }, [photo])

    function navigate(destination: number) {
        setError('')
        setStep(destination)
        requestAnimationFrame(() => focus.current?.focus())
    }

    function beginReviewEdit(destination: number) {
        const restoreSections = [
            () => { setPlayer(player); setSex(sex); setIdentifier(identifier); setPlayerAddress(playerAddress); setPhoto(photo) },
            () => {
                setContact(contact); setPreference(preference); setAlternative(alternative); setShareMobile(shareMobile)
                setEmailConsent(emailConsent); setWhatsAppConsent(whatsAppConsent); setSameAddress(sameAddress); setGuardianAddress(guardianAddress)
            },
            () => { setReuse(reuse); setEmergency(emergency); setAdditional(additional); setSecondary(secondary) },
            () => setMedical(medical),
            () => setMedia(media),
        ]
        setEditSession({ cancel: restoreSections[destination] })
        navigate(destination)
    }

    function returnToReview(save: boolean) {
        if (!editSession) return
        if (!save) editSession.cancel()
        else {
            // A committed review edit always requires a fresh declaration.
            setAuthority(false)
            setSignature('')
        }
        setEditSession(null)
        navigate(5)
    }

    function contactFields(value: typeof emptyContact, change: (next: typeof emptyContact) => void, label: string) {
        return <>
            <label className="block">{label} full name<input className={field} required maxLength={160} value={value.name} onChange={e => change({ ...value, name: e.target.value })} /></label>
            <RelationshipSelect value={value.relationship} onChange={relationship => change({ ...value, relationship, relationshipDescription: '' })}
                fieldClassName={field} emergency description={value.relationshipDescription}
                onDescriptionChange={relationshipDescription => change({ ...value, relationshipDescription })} />
            <InternationalTelephoneInput label="Emergency telephone" value={value.phone} onChange={phone => change({ ...value, phone })} fieldClassName={field} organisationCountry={context.country} required />
            <label className="block">Emergency email (optional)<input className={field} type="email" maxLength={254} value={value.email} onChange={e => change({ ...value, email: e.target.value })} /></label>
        </>
    }

    async function advance(event: FormEvent<HTMLFormElement>) {
        event.preventDefault()
        if (inFlight.current) return
        if (step === 0 && !sex) { setError('Choose a sex option, including Prefer not to say.'); return }
        if (step === 0 && (!player.first.trim() || !player.last.trim() || (dateRequired && !player.dob))) {
            setError('Complete the player details.')
            return
        }
        if ((step === 0 && !validRegistrationAddress(playerAddress)) ||
            (step === 1 && !adult && !sameAddress && !validRegistrationAddress(guardianAddress))) {
            setError('Complete the residential address, including a valid postcode where required.')
            return
        }
        if (step === 0 && player.dob) {
            const birth = new Date(player.dob + 'T00:00:00')
            const today = new Date()
            const adultCutoff = new Date(today.getFullYear() - 18, today.getMonth(), today.getDate())
            if (!Number.isFinite(birth.getTime()) || birth > today || (adult ? birth > adultCutoff : birth <= adultCutoff)) {
                setError(adult && birth <= today && birth > adultCutoff
                    ? 'Ask the club for a registration link for players under 18. A parent or guardian must complete the application.'
                    : adult ? 'Enter a valid date of birth for an adult player.' : 'Enter a valid date of birth for a player under 18.')
                return
            }

        }
        if (step === 1) {
            const hasEmail = emailValid(contact.email)
            const hasPhone = parseTelephone(contact.phone)
            const hasWhatsApp = parseTelephone(shareMobile ? contact.phone : alternative)
            if ((contact.email.trim() && !hasEmail) || (contact.phone.trim() && !hasPhone) ||
                (!shareMobile && !hasWhatsApp) || (!adult && (!contact.name.trim() || !contact.relationship)) ||
                (preference === 'email' && !hasEmail) || (preference === 'telephone' && !hasPhone) ||
                (preference === 'whatsapp' && !hasWhatsApp) || (preference === 'none' && !hasEmail && !hasPhone)) {
                setError('Enter valid contact details for the selected contact method.')
                return
            }
        }
        if (step === 2 && (!contactValid(emergencyPrimary) || (additional && !contactValid(secondary)))) {
            setError('Enter a name, relationship and valid telephone number for each emergency contact.')
            return
        }
        if (step === 3 && (!medical.choice || (medical.choice === 'conditions' && !medical.details.trim()))) {
            setError('Complete the medical declaration and relevant precautions.')
            return
        }
        if (step === 4 && Object.keys(media).length !== Object.keys(mediaLabels).length) {
            setError('Choose yes or no for every media permission.')
            return
        }
        if (editSession && step === 1 && reuse && !contactValid(emergencyPrimary)) {
            setError('Enter a valid telephone number for the guardian used as the primary emergency contact.')
            return
        }
        if (editSession) { returnToReview(true); return }
        if (step < 5) { navigate(step + 1); return }
        if (!authority || !signature.trim()) { setError('Confirm the declaration and enter your signature.'); return }

        inFlight.current = true
        setBusy(true)
        setError('')
        try {
            if (photo && !uploaded) {
                const { error: photoError } = await supabase.functions.invoke('club-registration-photo', {
                    body: photo, headers: {
                        'x-registration-link': secret, 'x-registration-request': request.current, 'x-registration-public': 'true',
                    },
                })
                if (photoError) { setError('The private photograph could not be uploaded. Try again or remove it.'); return }
                setUploaded(true)
            }
            const { data, error: failure } = await supabase.rpc(identifierScheme ? 'submit_public_registration_with_external_identifier' : 'submit_public_registration_with_participant_sex', {
                ...(identifierScheme && { p_identifier: identifier.trim() || null }),
                p_sex: sex,
                p_secret: secret, p_request: request.current, p_declaration: context.declarationId,
                p_first: player.first, p_last: player.last, p_dob: player.dob || null,
                p_guardian: adult ? player.first.trim() + ' ' + player.last.trim() : contact.name,
                p_applicant_email: contact.email, p_mobile: contact.phone, p_relationship: adult ? 'self' : contact.relationship,
                p_signature: signature, p_authority: authority, p_email_consent: emailConsent, p_whatsapp_consent: whatsAppConsent,
                p_publicity: false, p_preferred_channel: preference, p_alternative_whatsapp: shareMobile ? null : alternative,
                p_details: {
                    emergencyPrimary, emergencySecondary: additional ? secondary : null,
                    playerAddress, guardianAddress: adult ? null : sameAddress ? playerAddress : guardianAddress,
                    medical, media, includePhoto: uploaded || Boolean(photo),
                },
            })
            if (failure || !data) { setError(failure?.message || 'The application could not be submitted. Please retry.'); return }
            setReceipt(data)
            resetVerification()
            if (contact.email.trim()) {
                const result = await supabase.rpc('registration_receipt_mailbox_verified', {
                    p_secret: secret, p_request: request.current, p_submission: data, p_email: contact.email,
                })
                if (result.data === true) {
                    setVerifiedAddress(contact.email.trim().toLowerCase())
                    setVerification('verified')
                }
            }
        } catch {
            setError('The application service is temporarily unavailable. Please retry.')
        } finally {
            inFlight.current = false
            setBusy(false)
        }
    }

    const verificationEmail = (recovering ? recoveryEmail : contact.email).trim().toLowerCase()
    const mailboxVerified = verificationEmail !== '' && verificationEmail === verifiedAddress

    function resetVerification() {
        setVerification('unverified')
        setVerificationCode('')
        setVerifiedAddress('')
    }

    async function verifyMailbox(action: 'send' | 'confirm') {
        if (!emailValid(verificationEmail) || verificationBusy || mailboxVerified) return
        const submissionId = (recovering ? recoveryReference.trim().toLowerCase() : receipt) || null
        if (recovering && !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(submissionId ?? '')) return
        const requestId = recovering ? null : request.current
        setVerificationBusy(true)
        try {
            if (action === 'send') {
                const { data, error: sendError } = await supabase.functions.invoke('public-registration-verification', {
                    body: { secret, requestId, submissionId, email: verificationEmail },
                })
                if (sendError || data?.sent !== true) {
                    setVerification('failed')
                    return
                }
                setVerificationCode('')
                setVerification('pending')
            } else {
                const { data, error: confirmError } = await supabase.rpc('confirm_registration_mailbox_code', {
                    p_secret: secret, p_request: requestId, p_submission: submissionId,
                    p_email: verificationEmail, p_code: verificationCode.trim(),
                })
                if (data === true && !confirmError) {
                    setVerificationCode('')
                    setVerifiedAddress(verificationEmail)
                }
                setVerification(confirmError ? 'failed' : data === true ? 'verified' : 'invalid')
            }
        } catch {
            setVerification('failed')
        } finally {
            setVerificationBusy(false)
        }
    }

    const verificationControls = <section className={panel + ' space-y-3'} aria-label="Email verification">
        <p role="status">{mailboxVerified ? 'Your email address is verified.' : ({
            unverified: 'Email is unverified. Verify it to receive permitted registration updates.',
            pending: 'If verification is available for this address, a code will arrive by email. It expires after 30 minutes.',
            verified: 'Email is unverified.',
            failed: 'Email verification is temporarily unavailable. You can retry or contact the club.',
            invalid: 'This code is incorrect or has expired. Check the code or request a new one.',
        })[verification]}</p>
        {!mailboxVerified && <button type="button" className={primary}
            disabled={verificationBusy || !emailValid(verificationEmail) ||
                (recovering && !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(recoveryReference.trim()))}
            onClick={() => void verifyMailbox('send')}>{verification === 'unverified' ? 'Verify Email address' : 'Request a new code'}</button>}
        {!mailboxVerified && verification !== 'unverified' && <>
            <label className="block">Verification code<input className={field} value={verificationCode}
                autoComplete="one-time-code" autoCapitalize="none" spellCheck={false} maxLength={48}
                onChange={event => setVerificationCode(event.target.value)} /></label>
            <button type="button" className={primary} disabled={verificationBusy || !/^[a-f0-9]{48}$/i.test(verificationCode.trim())}
                onClick={() => void verifyMailbox('confirm')}>Confirm code</button>
        </>}
    </section>

    const ageWarning = context ? registrationAgeCheck(player.dob, context) : null
    return <main className="registration-wizard min-h-screen px-3 py-4 sm:p-6"
        style={appearance}>
        <div className="mx-auto max-w-3xl space-y-6 rounded-[20px] bg-[var(--registration-surface)] p-4 shadow-sm sm:p-6">
            <header className="space-y-1 border-b border-[var(--registration-pending)] pb-3 text-center">
                {crest ? <RegistrationClubCrest src={crest} />
                    : <div className={step < 0 ? primary + ' mx-auto grid h-20 w-20 place-items-center !rounded-full'
                        : 'mx-auto grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-[var(--registration-card)] text-[var(--registration-text)]'}>
                        <ShieldCheck className={step < 0 ? 'h-8 w-8' : 'h-6 w-6'} />
                    </div>}
                <div className="space-y-1">
                    <h1 className={(step < 0 ? 'text-2xl!' : 'text-lg!') + ' font-bold! normal-case! text-[var(--registration-text)]!'}>{context.club}</h1>
                    <p className={step < 0 ? 'font-semibold' : 'text-sm text-[var(--registration-text)]'}>{step < 0 ? 'Player Registration' : 'Club player registration'}</p>
                    <p className="text-sm text-[var(--registration-progress-muted)]">{context.team}{context.ageGroup ? ' · ' + context.ageGroup : ''} · {context.season}{context.eligibilityCategory && ' · '+eligibilityLabel(context.eligibilityCategory)}</p>
                </div>
            </header>
            {ageWarning?.discrepant && <p role="status" className="registration-warning rounded-xl border p-3">
                {ageWarning.description} You can submit the application for club review.
            </p>}
            {error && <p role="alert" className="registration-validation rounded-xl border p-3">{error}</p>}
            {receipt ? <section className="space-y-3" aria-label="Submission receipt">
                <h2 className="text-xl! font-bold! normal-case! text-[var(--registration-text)]!">Application submitted</h2>
                <p>Thank you for applying to {context.club}. The club will review your application. Registration is complete once the club approves it.</p>
                {contact.email.trim() && verificationControls}
                <p className="break-all text-sm text-[var(--registration-progress-muted)]">Application reference {receipt}</p>
                <p className="text-sm">Keep your reference and original registration link to recover verification later.</p>
            </section> : step < 0 ? <section className="space-y-4">
                <h2 className="text-xl! font-semibold! normal-case! text-[var(--registration-text)]!">Welcome to {context.club}</h2>
                <p>{adult ? 'Complete this form to register with our club.' : 'Complete this form to register a player with our club.'}</p>
                <div className={panel}><h3 className="font-semibold! normal-case! text-[var(--registration-text)]!">To complete this form, you will need:</h3>
                    <ul className="mt-2 list-inside list-disc space-y-2 text-sm">
                        {[adult ? 'Your personal details' : "The player's personal details",
                            'A recent photograph (optional)',
                            adult ? 'Your contact details' : 'Parent or guardian contact details',
                            'Emergency contact details', 'Details of any medical conditions or allergies',
                            'Your preferences for photography and media consent'].map(value => <li key={value}>{value}</li>)}
                    </ul>
                </div>
                <p className="text-sm text-[var(--registration-progress-muted)]">The club will review your application before approving registration.</p>
                {!recovering && <button type="button" className={primary + ' w-full'} onClick={() => navigate(0)}>Start registration</button>}
                <button type="button" className="underline" disabled={verificationBusy} onClick={() => {
                    resetVerification()
                    setRecovering(current => !current)
                }}>{recovering ? 'Back to registration' : 'Verify a submitted application'}</button>
                {recovering && <section className="space-y-3" aria-label="Recover application verification">
                    <label className="block">Application reference<input className={field} maxLength={36} value={recoveryReference}
                        disabled={verificationBusy} onChange={event => {resetVerification();setRecoveryReference(event.target.value)}} /></label>
                    <label className="block">Email used for the application<input className={field} type="email" maxLength={254}
                        disabled={verificationBusy} value={recoveryEmail}
                        onChange={event => {resetVerification();setRecoveryEmail(event.target.value)}} /></label>
                    {verificationControls}
                </section>}
                <p className="text-center text-sm text-[var(--registration-progress-muted)]">You do not need an account to register.</p>
            </section> : <form className="space-y-4" onSubmit={advance}>
                <div className="space-y-3" aria-label="Registration progress">
                    <div className="flex justify-between font-semibold"><span>Registration progress</span><span className="text-[var(--registration-text)]">{step + 1} of {stages.length}</span></div>
                    <div className="h-2 rounded-full bg-[var(--registration-pending)]" role="progressbar" aria-label="Registration progress"
                        aria-valuemin={0} aria-valuemax={stages.length} aria-valuenow={step + 1}>
                        <div className="h-full rounded-full bg-[var(--registration-progress-accent)]" style={{ width: ((step + 1) / stages.length * 100) + '%' }} />
                    </div>
                    <ol className="space-y-2">
                        {stageLabels.map((stage, index) => <li key={stage} aria-current={index === step ? 'step' : undefined}
                            className={'flex min-h-11 items-center gap-3 rounded-xl p-2 ' + (index === step ? 'border border-[var(--registration-accent)] bg-[var(--registration-current-card)]' : 'bg-[var(--registration-card)]')}>
                            <span className={'grid h-8 w-8 shrink-0 place-items-center rounded-full ' +
                                (index < step ? 'bg-[var(--registration-success-fill)] text-[var(--registration-success-ink)]' : index === step ? 'bg-[var(--registration-progress-accent)] text-[var(--registration-progress-ink)]' : 'bg-[var(--registration-pending)] text-[var(--registration-progress-muted)]')}>
                                {index < step ? <Check size={16} aria-hidden="true" /> : index + 1}
                            </span>
                            <span className="flex-1 text-sm">{stage}</span>
                            <span className={'text-xs ' + (index < step ? 'text-[var(--registration-completed)]' : index === step ? 'text-[var(--registration-text)]' : 'text-[var(--registration-progress-muted)]')}>
                                {index < step ? 'Completed' : index === step ? 'In progress' : 'Pending'}
                            </span>
                        </li>)}
                    </ol>
                </div>
                <h2 ref={focus} tabIndex={-1} className="text-xl! font-bold! normal-case! text-[var(--registration-text)]!">{stageLabels[step]}</h2>
                <fieldset disabled={busy} className="min-w-0 space-y-4">
                {step === 0 && <>
                    <div className={panel}><RegistrationPhoto photo={photo} onChange={setPhoto} disabled={busy || uploaded} /></div>
                    <label className="block">First name<input className={field} required maxLength={100} value={player.first} onChange={e => setPlayer({ ...player, first: e.target.value })} /></label>
                    <label className="block">Last name<input className={field} required maxLength={100} value={player.last} onChange={e => setPlayer({ ...player, last: e.target.value })} /></label>
                    <label className="block">Date of birth{!dateRequired && ' (optional)'}<input className={field} type="date" required={dateRequired} max={new Date().toISOString().slice(0, 10)} value={player.dob} onChange={e => setPlayer({ ...player, dob: e.target.value })} /></label>
                    {adult && !dateRequired && <p className="text-sm text-[var(--registration-progress-muted)]">If you leave your date of birth blank, the club must confirm your age before approving your application.</p>}
                    <ParticipantSexField value={sex} onChange={setSex} disabled={busy} />
                    {identifierScheme && <PlayerIdentifierField scheme={identifierScheme} value={identifier} onChange={setIdentifier} field={field} guardian={!adult} />}
                </>}
                {step === 0 && <RegistrationAddressFields label={adult ? 'Your residential address' : 'Player residential address'} field={field} address={playerAddress} onChange={setPlayerAddress} />}
                {step === 1 && <>
                    {!adult && <>
                        <label className="block">Parent or guardian full name<input className={field} required maxLength={160} value={contact.name} onChange={e => setContact({ ...contact, name: e.target.value })} /></label>
                        <RelationshipSelect fieldClassName={field} value={contact.relationship}
                            onChange={relationship => setContact({ ...contact, relationship })} />
                    </>}
                    <fieldset className="space-y-2"><legend className="font-semibold">Preferred contact method</legend>
                        <p className="text-sm">This preference does not give the club permission to send automatic updates. Choose those permissions separately below.</p>
                        {Object.entries({ email: 'Email', whatsapp: 'WhatsApp', telephone: 'Telephone', none: 'No preference' }).map(([value, label]) =>
                            <label key={value} className="flex min-h-10 items-center gap-2"><input type="radio" name="contact-method" checked={preference === value} onChange={() => setPreference(value)} />{label}</label>)}
                    </fieldset>
                    <label className="block">Email address<input className={field} type="email" required={preference === 'email'}
                        disabled={verificationBusy} maxLength={254} value={contact.email} onChange={e => {
                            if (e.target.value.trim().toLowerCase() !== verificationEmail) resetVerification()
                            setContact({ ...contact, email: e.target.value })
                        }} /></label>
                    {contact.email.trim() && verificationControls}
                    <InternationalTelephoneInput label="Mobile or telephone" value={contact.phone} onChange={phone => setContact({ ...contact, phone })} fieldClassName={field} organisationCountry={context.country} required={preference === 'telephone' || preference === 'whatsapp' && shareMobile} />
                    <label className="flex gap-2"><input type="checkbox" checked={shareMobile} onChange={e => setShareMobile(e.target.checked)} />Use this mobile number for WhatsApp</label>
                    {!shareMobile && <InternationalTelephoneInput label="Alternative WhatsApp number" value={alternative} onChange={setAlternative} fieldClassName={field} organisationCountry={context.country} required />}
                    <fieldset className="space-y-2"><legend className="font-semibold">Optional registration and club updates</legend>
                    <p className="text-sm">Only selected channels can send updates, after the club verifies your contact details. These choices are separate from media and marketing permissions.</p>
                    <label className="flex gap-2"><input type="checkbox" checked={emailConsent} onChange={e => setEmailConsent(e.target.checked)} />I agree to receive operational email</label>
                    {emailConsent && <p className="text-sm text-[var(--registration-progress-muted)]">
                        The club can email registration updates once your email address has been verified. You can still submit your application for review.
                    </p>}
                    <label className="flex gap-2"><input type="checkbox" checked={whatsAppConsent} onChange={e => setWhatsAppConsent(e.target.checked)} />I agree to receive operational WhatsApp messages</label>
                    </fieldset>
                    {!adult && <div className={panel}><fieldset className="min-w-0 space-y-2">
                        <legend className="mb-3 max-w-full font-semibold">Parent or guardian address</legend>
                        <p>Do you live at the same address as the player?</p>
                        {[true, false].map(value => <label className="flex gap-2" key={String(value)}>
                            <input type="radio" name="same-address" checked={sameAddress === value} onChange={() => setSameAddress(value)} />{value ? 'Yes' : 'No'}
                        </label>)}
                    </fieldset></div>}
                    {!adult && !sameAddress && <RegistrationAddressFields label="Guardian residential address" field={field} address={guardianAddress} onChange={setGuardianAddress} />}
                    <p className={panel}>The club will review these contact details before approving the application.</p>
                </>}
                {step === 2 && <>
                    {!adult && <label className="flex gap-2"><input type="checkbox" checked={reuse} onChange={e => setReuse(e.target.checked)} />Use registering parent or guardian</label>}
                    {reuse ? <p className={panel}>The guardian details will be reused. A valid telephone number is required.</p>
                        : <div className={panel + ' space-y-3'}>{contactFields(emergency, setEmergency, 'Primary contact')}</div>}
                    <label className="flex gap-2"><input type="checkbox" checked={additional} onChange={e => setAdditional(e.target.checked)} />Add a secondary emergency contact</label>
                    {additional && <div className={panel + ' space-y-3'}>{contactFields(secondary, setSecondary, 'Secondary contact')}</div>}
                </>}
                {step === 3 && <>
                    <p className={panel}>Provide information relevant to safe participation and emergency response.</p>
                    <fieldset className="space-y-3"><legend className="font-semibold">Are there relevant medical conditions or allergies?</legend>
                        {Object.entries({ none: 'No known relevant conditions', conditions: 'Yes', private: 'I prefer to discuss this privately' }).map(([value, label]) =>
                            <label className="flex gap-2" key={value}><input type="radio" name="medical-choice" checked={medical.choice === value} onChange={() => setMedical({ choice: value, categories: [], details: '', instructions: '' })} />{label}</label>)}
                    </fieldset>
                    {medical.choice === 'conditions' && <>
                        <fieldset className="grid grid-cols-1 gap-3 sm:grid-cols-2"><legend className="font-semibold">Relevant conditions</legend>
                            {conditions.map(value => <label className="flex gap-2" key={value}><input type="checkbox" checked={medical.categories.includes(value)}
                                onChange={e => setMedical({ ...medical, categories: e.target.checked ? [...medical.categories, value] : medical.categories.filter(condition => condition !== value) })} />{value}</label>)}
                        </fieldset>
                        <label className="block">Medical details and precautions<textarea className={field} required maxLength={2000} value={medical.details} onChange={e => setMedical({ ...medical, details: e.target.value })} /></label>
                        <label className="block">Medication or emergency instructions<textarea className={field} maxLength={2000} value={medical.instructions} onChange={e => setMedical({ ...medical, instructions: e.target.value })} /></label>
                    </>}
                    <p className="text-sm text-[var(--registration-progress-muted)]">Confidential information with restricted access.</p>
                </>}
                {step === 4 && <section className={panel + ' space-y-3'} aria-label="Media permission choices">
                    <p>Please select your preferences for how the club may use photographs and videos.</p>
                    {(Object.keys(mediaLabels) as (keyof typeof mediaLabels)[]).map(key => <div key={key}
                        role="group" aria-label={mediaLabels[key]} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
                        <span>{mediaLabels[key]}</span>
                        <div className="flex gap-2">
                            {[true, false].map(value => <label key={String(value)} className={'flex min-h-9 cursor-pointer items-center rounded-lg border px-2.5 focus-within:outline focus-within:outline-2 ' +
                                (media[key] === value ? 'registration-choice-selected' : 'border-[var(--registration-progress-muted)]')}>
                                <input className="sr-only" type="radio" name={key} aria-label={value ? 'I consent' : 'I do not consent'}
                                    checked={media[key] === value} onChange={() => setMedia({ ...media, [key]: value })} />
                                <span>{value ? 'Yes' : 'No'}</span>
                            </label>)}
                        </div>
                    </div>)}
                    <p className="text-sm text-[var(--registration-progress-muted)]">{Object.keys(media).length} of 5 permissions answered. Your media choices do not affect registration.</p>
                </section>}
                {step === 5 && <>
                    <p className="text-sm text-[var(--registration-progress-muted)]">Check the information below before signing and submitting.</p>
                    <div className={panel + ' flex items-center gap-3'}>
                        {photoPreview && <img src={photoPreview} alt="Player photograph preview" className="size-20 rounded-xl object-cover" />}
                        <div><strong>{player.first} {player.last}</strong><p>{context.team}</p>
                            <p className="text-sm">{photo ? 'Photograph attached' : 'No photograph attached'}</p>
                        </div>
                    </div>
                    <ReviewSection label={stageLabels[0]} onEdit={() => beginReviewEdit(0)}>
                        <ReviewFields rows={[
                            ['Full name', player.first + ' ' + player.last], ['Date of birth', player.dob ? formatReviewDate(player.dob) : null],
                            ['Sex', sex === 'prefer_not_to_say' ? 'Prefer not to say' : sex ? sex[0].toUpperCase() + sex.slice(1) : null],
                            ...(identifierScheme ? [[identifierScheme.label,identifier] as const] : []),
                            ['Club', context.club], ['Team', context.team], ['Season', context.season],
                            ['Residential address', displayRegistrationAddress(playerAddress)],
                        ]} />
                    </ReviewSection>
                    <ReviewSection label={stageLabels[1]} onEdit={() => beginReviewEdit(1)}>
                        <ReviewFields rows={[
                            ...(!adult ? [['Full name', contact.name], ['Relationship to player', displayRelationship(contact.relationship)],
                                ['Residential address', displayRegistrationAddress(sameAddress ? playerAddress : guardianAddress)]] as const : []),
                            ['Telephone', contact.phone], ['Email', contact.email],
                            ['WhatsApp', shareMobile ? contact.phone : alternative],
                            ['Preferred contact method', preference === 'none' ? 'No preference' : displayRelationship(preference)],
                            ['Operational email permission', emailConsent ? 'Yes' : 'No'],
                            ['Operational WhatsApp permission', whatsAppConsent ? 'Yes' : 'No'],
                        ]} />
                    </ReviewSection>
                    <ReviewSection label={stageLabels[2]} onEdit={() => beginReviewEdit(2)}>
                        <h4 className="mb-2 font-semibold">Primary contact</h4>
                        <ReviewFields rows={emergencyRows(emergencyPrimary)} />
                        <h4 className="mb-2 mt-4 font-semibold">Secondary contact</h4>
                        {additional ? <ReviewFields rows={emergencyRows(secondary)} /> : <p>Not provided</p>}
                    </ReviewSection>
                    <ReviewSection label={stageLabels[3]} onEdit={() => beginReviewEdit(3)}>
                        <ReviewFields rows={[
                            ['Medical declaration', medical.choice === 'none' ? 'No known relevant conditions or allergies' :
                                medical.choice === 'private' ? 'Discuss privately with the club' : 'Relevant conditions or allergies declared'],
                            ...(medical.choice === 'conditions' ? [
                                ['Conditions and allergies', medical.categories.join(', ')], ['Details and precautions', medical.details],
                                ['Medication or emergency instructions', medical.instructions],
                            ] as const : []),
                        ]} />
                    </ReviewSection>
                    <ReviewSection label={stageLabels[4]} onEdit={() => beginReviewEdit(4)}>
                        <ReviewFields rows={Object.entries(mediaLabels).map(([key,label]) => [
                            label, media[key as keyof typeof mediaLabels] === true ? 'Permitted' :
                                media[key as keyof typeof mediaLabels] === false ? 'Not permitted' : 'Not answered',
                        ])} />
                    </ReviewSection>
                    <section className={panel}><h3 className="font-semibold! text-[var(--registration-text)]!">Registration declaration · {context.declarationVersion}</h3>
                        <p className="whitespace-pre-wrap">{context.declarationText}</p>
                    </section>
                    <label className="flex gap-2"><input type="checkbox" required checked={authority} onChange={e => setAuthority(e.target.checked)} />
                        {adult ? 'I am at least 18, am registering myself and confirm that these details are accurate.' : 'I confirm I am authorised to register this player and the details provided are accurate.'}</label>
                    <label className="block">Electronic signature<input className={field} required maxLength={160} value={signature} onChange={e => setSignature(e.target.value)} /></label>
                </>}
                </fieldset>
                {step === 5 && <p className={panel}>The club will review your application. Registration is complete once the club approves it.</p>}
                <div className="flex gap-3">
                    <button type="button" className="min-h-12 registration-secondary rounded-xl border px-4" disabled={busy} onClick={() => editSession ? returnToReview(false) : navigate(step - 1)}>{editSession ? 'Cancel and return to review' : 'Back'}</button>
                    <button className={primary + ' flex-1'} disabled={busy}>{busy ? 'Submitting…' : editSession ? 'Save and return to review' : step === 5 ? 'Submit application' : step === 4 ? 'Continue to review' : 'Continue'}</button>
                </div>
            </form>}
            <RegistrationFooter />
        </div>
    </main>
}
