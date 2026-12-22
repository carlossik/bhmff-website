import { useEffect, useState, type FormEvent } from 'react'
import { PrivateRegistrationPhoto } from './PrivateRegistrationPhoto'
import { StatusBadge } from '../../ui/StatusBadge'
import { supabase } from '../../../lib/supabaseClient'

type Scope = { teamId: string; seasonId: string; label: string }
type Declaration = { id: string; version: string }
type Link = { id: string; team: string; season: string; expires_at: string; revoked_at: string | null; used_at: string | null; individual: boolean }
type Submission = {
    id: string; player_first_name: string; player_last_name: string; team: string; submitted_at: string
    approved_at: string | null; review_state: 'rejected' | 'correction_requested' | null; review_reason: string | null; guardian_name: string; alternative_whatsapp: string | null; preferred_channel: string; date_of_birth: string | null; relationship_type: string
    verified_email: string; photo_path: string | null; guardian_mobile: string; signature_name: string; version: string
    email_consent: boolean; whatsapp_consent: boolean; publicity_permission: boolean
    public_unverified?: boolean; applicant_email?: string | null
    guardian_conflict?: boolean
    guardian_matches: { id: string; name: string }[] | null
}
type Workspace = { scopes: Scope[]; declarations: Declaration[]; links: Link[]; submissions: Submission[] }
const input = 'mt-1 block w-full rounded-lg border border-white/20 bg-[#102017] p-2 text-white [color-scheme:dark]'
const action = 'rounded-lg border border-white/25 px-3 py-2 font-semibold disabled:opacity-50'

export function ClubRegistrations({ organisationId }: { organisationId: string }) {
    const [section, setSection] = useState('Applications')
    const [search, setSearch] = useState('')
    const [teamFilter, setTeamFilter] = useState('')
    const [statusFilter, setStatusFilter] = useState('')
    const [workspace, setWorkspace] = useState<Workspace | null>(null)
    const [approvalDefault, setApprovalDefault] = useState<'review' | 'verified_individual'>('review')
    const [correctionLink, setCorrectionLink] = useState('')
    const [scopeIndex, setScopeIndex] = useState('')
    const [declaration, setDeclaration] = useState('')
    const [version, setVersion] = useState('Draft 1')
    const [wording, setWording] = useState('Draft for synthetic acceptance only. I confirm I am authorised to register this player and that the information I supplied is accurate.')
    const [expiry, setExpiry] = useState('')
    const [email, setEmail] = useState('')
    const [automatic, setAutomatic] = useState(false)
    const [mode, setMode] = useState('youth')
    const [minimumAge, setMinimumAge] = useState('')
    const [maximumAge, setMaximumAge] = useState('')
    const [cutoff, setCutoff] = useState('')
    const [issued, setIssued] = useState('')
    const [emailOffer, setEmailOffer] = useState<{ id: string; secret: string; recipient: string } | null>(null)
    const [emailSent, setEmailSent] = useState(false)
    const [selected, setSelected] = useState('')
    const [guardian, setGuardian] = useState('')
    const [confirmed, setConfirmed] = useState(false)
    const [decisionReason, setDecisionReason] = useState('')
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState('')

    async function load() {
        const { data, error: failure } = await supabase.rpc('list_club_registration_workspace', { p_org: organisationId })
        if (failure) setError('Could not load registrations for this club.')
        else setWorkspace(data)
        const policy = await supabase.rpc('club_registration_approval_default', { p_org: organisationId })
        if (!policy.error) setApprovalDefault(policy.data)
    }
    useEffect(() => { void load() }, [organisationId])

    async function mutate(work: () => PromiseLike<{ data: unknown; error: { code?: string; message: string } | null }>, done?: (data: unknown) => void) {
        if (busy) return
        setBusy(true)
        setError('')
        try {
            const result = await work()
            if (result.error) {
                setError(result.error.code === '22023' || result.error.code === '23505' ? result.error.message : 'The club registration change could not be saved.')
                return
            }
            done?.(result.data)
            await load()
        } finally { setBusy(false) }
    }

    function issue(event: FormEvent<HTMLFormElement>) {
        event.preventDefault()
        const scope = workspace?.scopes[Number(scopeIndex)]
        if (!scope || !declaration || !expiry) return
        setIssued(''); setEmailOffer(null); setEmailSent(false)
        void mutate(() => supabase.rpc('issue_club_registration_with_eligibility', {
            p_org: organisationId, p_team: scope.teamId, p_season: scope.seasonId, p_declaration: declaration,
            p_expires_at: new Date(expiry).toISOString(), p_invite_email: email || null, p_auto_register: Boolean(email && automatic && mode === 'youth' && approvalDefault === 'verified_individual'),
            p_registration_mode: mode, p_minimum_age: minimumAge === '' ? null : Number(minimumAge),
            p_maximum_age: maximumAge === '' ? null : Number(maximumAge), p_age_cutoff: cutoff || null,
        }), data => {
            const row = (data as { secret: string; link_id: string }[])?.[0]
            if (row) {
                setIssued(location.origin + '/register/player#token=' + row.secret)
                if (email.trim()) setEmailOffer({ id: row.link_id, secret: row.secret, recipient: email.trim().toLowerCase() })
            }
        })
    }

    async function exportCompleted() {
        await mutate(() => supabase.rpc('export_completed_club_registrations', { p_org: organisationId }), data => {
            const columns = ['player_first_name','player_last_name','team','season','submitted_at','approved_at','declaration_version']
            const cell = (value: unknown) => {
                const text = String(value ?? '')
                return '"' + (/^[\s]*[=+@-]|^[\t\r\n]/.test(text) ? "'" + text : text).replaceAll('"','""') + '"'
            }
            const csv = [columns.join(','), ...(data as Record<string, unknown>[]).map(row => columns.map(column => cell(row[column])).join(','))].join('\r\n')
            const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
            const link = document.createElement('a')
            link.href = url
            link.download = 'completed-club-registrations.csv'
            link.click()
            setTimeout(() => URL.revokeObjectURL(url), 1000)
        })
    }
    const application = workspace?.submissions.find(item => item.id === selected)
    const submissions = workspace?.submissions ?? []
    const statusOf = (row: Submission) => row.approved_at ? 'Approved' : row.review_state === 'rejected' ? 'Rejected'
        : row.review_state === 'correction_requested' ? 'Correction required' : row.public_unverified ? 'Awaiting verification' : 'Awaiting review'
    const tabs = ['Applications', 'Registration links', 'Settings', 'Declarations']
    const statuses = ['Awaiting review', 'Awaiting verification', 'Approved', 'Correction required', 'Rejected']
    const filtered = submissions.filter(row =>
        (!teamFilter || row.team === teamFilter) && (!statusFilter || statusOf(row) === statusFilter) &&
        (!search.trim() || [row.player_first_name + ' ' + row.player_last_name, row.guardian_name]
            .some(value => value.toLowerCase().includes(search.trim().toLowerCase()))))
    return <section className="space-y-5 text-white">
        <header className="flex flex-wrap items-center justify-between gap-3">
            <div><h2 className="text-2xl font-bold">Registrations</h2><p className="text-slate-300">Manage player applications and registration links.</p></div>
            <button type="button" className={action + ' bg-lime-300 text-[#102017]'} onClick={() => { setSelected(''); setSection('Registration links') }}>Create link</button>
        </header>
        {error && <p role="alert" className="text-red-200">{error}</p>}
        {!workspace ? <p role="status">Loading registrations…</p> : <>
            <div className="grid grid-cols-2 gap-2 lg:grid-cols-4" aria-label="Recent application counts">
                {['Recent applications', 'Awaiting review', 'Approved', 'Correction required'].map(label => <div key={label} className="rounded-2xl bg-[#17291c] p-3">
                    <p className="text-sm text-slate-200">{label}</p>
                    <strong className="text-2xl">{label === 'Recent applications' ? submissions.length : submissions.filter(row => statusOf(row) === label).length}</strong>
                </div>)}
            </div>
            <nav className="flex flex-wrap gap-2" aria-label="Registration sections">
                {tabs.map(tab => <button type="button" key={tab} className={action + (section === tab ? ' bg-lime-300 text-[#102017]' : '')}
                    aria-pressed={section === tab} onClick={() => { setSelected(''); setSection(tab) }}>{tab}</button>)}
            </nav>
            {section === 'Settings' && <form className="space-y-2 rounded-xl border border-white/20 p-4" onSubmit={event => {
                event.preventDefault()
                void mutate(() => supabase.rpc('club_registration_approval_default', { p_org: organisationId, p_policy: approvalDefault }))
            }}>
                <label className="block">Club approval default
                    <select className={input} value={approvalDefault} onChange={e => setApprovalDefault(e.target.value as typeof approvalDefault)}>
                        <option value="review">Staff review for all applications</option>
                        <option value="verified_individual">Allow automatic enrolment from eligible individual invitations</option>
                    </select>
                </label>
                <p className="text-sm text-slate-300">Reusable team links and first-time or unmatched guardians require staff review.</p>
                <button className={action} disabled={busy}>Save approval default</button>
            </form>}
            {section === 'Declarations' && <details open className="rounded-xl border border-white/20 p-4">
                <summary className="font-bold">Add a declaration version</summary>
                <form className="mt-3 space-y-3" onSubmit={event => {
                    event.preventDefault()
                    void mutate(() => supabase.rpc('add_club_registration_declaration', { p_org: organisationId, p_version: version, p_text: wording }))
                }}>
                    <label className="block">Version<input className={input} required maxLength={40} value={version} onChange={e => setVersion(e.target.value)} /></label>
                    <label className="block">Declaration text<textarea className={input} required maxLength={12000} value={wording} onChange={e => setWording(e.target.value)} /></label>
                    <button className={action} disabled={busy}>Save draft declaration</button>
                </form>
            </details>}
            {section === 'Registration links' && <><form onSubmit={issue} className="space-y-3 rounded-xl border border-white/20 p-4">
                <h3 className="font-bold">Create registration link</h3>
                <div className="grid gap-3 sm:grid-cols-2">
                    <label>Team and season<select className={input} required value={scopeIndex} onChange={e => setScopeIndex(e.target.value)}>
                        <option value="">Select team and season</option>
                        {workspace.scopes.map((scope, index) => <option key={scope.teamId + scope.seasonId} value={index}>{scope.label}</option>)}
                    </select></label>
                    <label>Declaration<select className={input} required value={declaration} onChange={e => setDeclaration(e.target.value)}>
                        <option value="">Select version</option>
                        {workspace.declarations.map(item => <option value={item.id} key={item.id}>{item.version}</option>)}
                    </select></label>
                    <label>Expires at<input className={input} required type="datetime-local" value={expiry} onChange={e => setExpiry(e.target.value)} /></label>
                    <label>Individual invitation email (optional)<input className={input} type="email" value={email} onChange={e => setEmail(e.target.value)} /></label>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                    <label>Registration type<select className={input} value={mode} onChange={e => setMode(e.target.value)}>
                        <option value="youth">Youth with guardian</option><option value="adult">Adult self-registration</option>
                    </select></label>
                    <label>Age cutoff date<input type="date" className={input} required={Boolean(minimumAge || maximumAge)} value={cutoff} onChange={e => setCutoff(e.target.value)} /></label>
                    <label>Minimum age (optional)<input type="number" min={mode === 'adult' ? 18 : 0} max="110" className={input} value={minimumAge} onChange={e => setMinimumAge(e.target.value)} /></label>
                    <label>Maximum age (optional)<input type="number" min="0" max="110" className={input} value={maximumAge} onChange={e => setMaximumAge(e.target.value)} /></label>
                </div>
                <p className="text-sm text-slate-300">Leave email empty for a reusable team link. Team links always require club review.</p>
                {email && mode === 'youth' && approvalDefault === 'verified_individual' && <label className="flex gap-2"><input type="checkbox" checked={automatic} onChange={e => setAutomatic(e.target.checked)} />
                    Authorise automatic registration if the invited guardian already has a verified link and all safeguarding checks pass.
                </label>}
                <button className={action + ' bg-lime-300 text-[#102017]'} disabled={busy}>Create link</button>
                {issued && <label className="block">Copy this link now. Its secret is shown once.
                    <input className={input} readOnly value={issued} onFocus={event => event.target.select()} />
                </label>}
                {import.meta.env.VITE_REGISTRATION_INVITE_EMAIL_PREVIEW === 'true' && emailOffer && <div className="space-y-2">
                    <p>Invitation recipient {emailOffer.recipient}</p>
                    {emailSent ? <p role="status">Invitation sent.</p> : <button type="button" disabled={busy} className={action} onClick={async () => {
                        if (!confirm('Send one private invitation to ' + emailOffer.recipient + '?')) return
                        setBusy(true); setError('')
                        try {
                            const { data, error: sendError } = await supabase.functions.invoke('club-registration-invitation', {
                                body: { organisationId, linkId: emailOffer.id, secret: emailOffer.secret, confirmed: true },
                            })
                            if (sendError || !data?.sent) setError('Invitation delivery could not be confirmed. Check the service before retrying.')
                            else setEmailSent(true)
                        } finally { setBusy(false) }
                    }}>Send invitation email</button>}
                </div>}
            </form>
            <section className="space-y-2"><h3 className="font-bold">Registration links</h3>
                {workspace.links.map(link => <div key={link.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/15 p-3">
                    <span>{link.team} · {link.season} · {link.individual ? 'Individual' : 'Team'} · {link.revoked_at ? 'Revoked' : link.used_at ? 'Used' : new Date(link.expires_at) <= new Date() ? 'Expired' : 'Active'}</span>
                    {!link.revoked_at && !link.used_at && <button type="button" className={action} disabled={busy} onClick={() => {
                        if (confirm('Revoke this registration link?')) void mutate(() => supabase.rpc('revoke_club_registration_link', { p_org: organisationId, p_link: link.id }))
                    }}>Revoke</button>}
                </div>)}
            </section></>}
            {section === 'Applications' && <section className="space-y-2"><div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-bold">Applications</h3><button type="button" className={action} disabled={busy} onClick={() => void exportCompleted()}>Export completed registrations</button></div>
                {!application && <div className="grid gap-2 sm:grid-cols-3">
                    <input className={input} aria-label="Search player or guardian" placeholder="Search player or guardian…" value={search} onChange={e => setSearch(e.target.value)} />
                    <select className={input} aria-label="Team filter" value={teamFilter} onChange={e => setTeamFilter(e.target.value)}>
                        <option value="">All teams</option>{[...new Set(submissions.map(row => row.team))].map(team => <option key={team}>{team}</option>)}
                    </select>
                    <select className={input} aria-label="Status filter" value={statusFilter} onChange={e => setStatusFilter(e.target.value)}>
                        <option value="">All statuses</option>{statuses.map(status => <option key={status}>{status}</option>)}
                    </select>
                </div>}
                {!application && !filtered.length && <p className="p-3 text-slate-300">No applications match these filters.</p>}
                {!application && filtered.map(row => <button key={row.id} type="button" className="block w-full rounded-lg border border-white/15 p-3 text-left"
                    aria-pressed={selected === row.id} onClick={() => { setSelected(row.id); setGuardian(''); setConfirmed(false); setDecisionReason(''); setCorrectionLink('') }}>
                    <strong className="block">{row.player_first_name} {row.player_last_name}</strong>
                    <span className="mr-2 text-sm text-slate-300">{row.team}</span>
                    <StatusBadge status={row.approved_at ? 'approved' : row.review_state === 'rejected' ? 'rejected' : 'pending'} label={statusOf(row)} />
                </button>)}
                {application && <div className="space-y-3 rounded-lg border border-white/20 p-4">
                    <button type="button" className="text-sm text-lime-300 underline" onClick={() => setSelected('')}>Back to applications</button>
                    <h4 className="font-bold">{application.player_first_name} {application.player_last_name}</h4>
                    <p>{application.date_of_birth ? 'Date of birth ' + application.date_of_birth : 'Date of birth not provided'} · Submitted {new Date(application.submitted_at).toLocaleString()}</p>
                    <p>{application.guardian_name} · {application.relationship_type} · {application.applicant_email || application.verified_email} · {application.guardian_mobile}</p>
                    <p>Preferred contact {application.preferred_channel === 'none' ? 'No preference' : application.preferred_channel}
                        {application.alternative_whatsapp && ' · Alternative WhatsApp ' + application.alternative_whatsapp}</p>
                    <p>Signed by {application.signature_name} · Declaration {application.version}</p>
                    <p>Email consent {application.email_consent ? 'given' : 'not given'} · WhatsApp consent {application.whatsapp_consent ? 'declared' : 'not given'} · Publicity {application.publicity_permission ? 'permitted' : 'not permitted'}</p>
                    {application.photo_path && <PrivateRegistrationPhoto key={application.photo_path} path={application.photo_path} />}
                    {application.review_state === 'correction_requested' && !application.public_unverified && <div className="space-y-2">
                        <button type="button" className={action} disabled={busy} onClick={() => {
                            setCorrectionLink('')
                            void mutate(() => supabase.rpc('issue_club_registration_correction', { p_org: organisationId, p_submission: application.id }), data => {
                                const result = (data as { secret: string }[])?.[0]
                                if (result) setCorrectionLink(location.origin + '/register/player#token=' + result.secret)
                            })
                        }}>Create private correction link</button>
                        {correctionLink && <label className="block">Copy the correction link for the original applicant
                            <input className={input} readOnly value={correctionLink} onFocus={event => event.target.select()} />
                        </label>}
                    </div>}
                    {application.public_unverified && <PublicRegistrationReview key={application.id} organisationId={organisationId} submissionId={application.id} />}
                    {application.public_unverified && <p role="status" className="rounded-lg border border-amber-300/40 p-3 text-amber-200">Public application. Verify contact details and authority before approval. The applicant’s contact information has not yet been verified.</p>}
                    {application.review_reason && <p>Review reason: {application.review_reason}</p>}
                    {!application.approved_at && !application.review_state && <>
                        {application.guardian_conflict && !application.guardian_matches?.length && <p role="status" className="rounded-lg border border-amber-300/40 p-3 text-amber-200">
                            These contact details overlap an existing guardian but are not eligible for reuse. If the wrong account was used, issue a fresh link to the correct applicant. Otherwise, request a correction before approving.
                        </p>}
                        {Boolean(application.guardian_matches?.length) && <label className="block">Reuse a matching guardian
                            <select className={input} value={guardian} onChange={e => setGuardian(e.target.value)}>
                                <option value="">Select existing guardian</option>
                                {application.guardian_matches?.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
                            </select>
                        </label>}
                        <label className="flex gap-2"><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} /> I checked guardian authority, contact details and possible duplicates.</label>
                        <button type="button" className={action + ' bg-lime-300 text-[#102017]'} disabled={busy || !confirmed || application.public_unverified || Boolean((application.guardian_conflict || application.guardian_matches?.length) && !guardian)}
                            onClick={() => void mutate(() => supabase.rpc('approve_club_registration', {
                                p_org: organisationId, p_submission: application.id, p_existing_guardian: guardian || null,
                            }))}>Approve and register player</button>
                        <label className="block">Review reason
                            <textarea className={input} maxLength={500} value={decisionReason} onChange={e => setDecisionReason(e.target.value)} />
                        </label>
                        {(['correction_requested', 'rejected'] as const).map(decision => <button key={decision} type="button"
                            className={action} disabled={busy || !decisionReason.trim()} onClick={() => {
                                const label = decision === 'rejected' ? 'Reject this application?' : 'Record a correction request?'
                                if (confirm(label)) void mutate(() => supabase.rpc('record_club_registration_review', {
                                    p_org: organisationId, p_submission: application.id, p_decision: decision, p_reason: decisionReason,
                                }))
                            }}>{decision === 'rejected' ? 'Reject application' : 'Request correction'}</button>)}
                    </>}
                </div>}
            </section>}
        </>}
    </section>
}


type PublicReviewContact = { name: string; relationship: string; phone: string; email?: string }
type PublicReviewDetails = {
    emergencyPrimary: PublicReviewContact
    emergencySecondary?: PublicReviewContact
    media: Record<string, boolean>
    permissionVersion: string
    medicalReviewRequired: boolean
}

function PublicRegistrationReview({ organisationId, submissionId }: { organisationId: string; submissionId: string }) {
    const [details, setDetails] = useState<PublicReviewDetails | null>(null)
    const [finished, setFinished] = useState(false)
    useEffect(() => {
        let active = true
        void supabase.rpc('get_public_registration_review', { p_org: organisationId, p_submission: submissionId })
            .then(({ data }) => {
                if (active) { setDetails(data); setFinished(true) }
            }, () => { if (active) setFinished(true) })
        return () => { active = false }
    }, [organisationId, submissionId])
    if (!details) return <p role="status">{finished ? 'Safeguarding summary is unavailable.' : 'Loading safeguarding summary…'}</p>
    const labels: Record<string, string> = {
        website: 'Club website and match reports', social: 'Social media publications',
        highlights: 'Match photographs and video highlights', livestream: 'Public livestreams',
        promotion: 'Promotional and marketing materials',
    }
    return <div className="space-y-3">
        <details className="rounded-xl bg-[#17291c] p-3">
            <summary className="cursor-pointer font-semibold">Emergency contacts</summary>
            {[details.emergencyPrimary, details.emergencySecondary].map((contact, index) => contact && <p key={index} className="mt-2 break-words">
                {index === 0 ? 'Primary' : 'Secondary'} · {contact.name} · {contact.relationship} · {contact.phone}{contact.email && ' · ' + contact.email}
            </p>)}
        </details>
        <p className="rounded-xl bg-[#17291c] p-3">{details.medicalReviewRequired ? 'Restricted medical review required before participation clearance.' : 'Medical declaration recorded.'}</p>
        <details className="rounded-xl bg-[#17291c] p-3">
            <summary className="cursor-pointer font-semibold">Media permissions</summary>
            <dl className="mt-2 space-y-2">
                {Object.entries(labels).map(([key, label]) => <div key={key} className="flex flex-wrap justify-between gap-2">
                    <dt>{label}</dt><dd>{details.media[key] ? 'Permitted' : 'Not permitted'}</dd>
                </div>)}
            </dl>
            <p className="mt-2 text-sm text-slate-300">Permission version {details.permissionVersion}</p>
        </details>
    </div>
}
