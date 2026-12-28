import { registrationCorrectionFields, type RegistrationCorrectionField } from '../../../lib/registrationCorrectionFields'
import { originalReusableRegistrationSecret } from './originalReusableRegistrationSecret'
import { ExternalIdentifierSettings } from './ExternalIdentifierSettings'
import { ApplicationPlayerIdentifier } from '../../common/PlayerIdentifier'
import { RegistrationLinkActions } from './RegistrationLinkActions'
import { registrationAgeCheck } from '../../../pages/public/registrationAgeCheck'
import { registrationReviewChanged, registrationSubmissionReceived } from './usePendingRegistrations'
import { ConfirmDialog } from '../../common/ConfirmDialog'
import type { RegistrationCommunication } from './registrationCommunication'
import type { ManagedRegistrationLink } from './registrationLinkTypes'
import { IssuedRegistrationLink } from './IssuedRegistrationLink'
import { eligibilityLabel } from '../../../pages/public/ParticipantSexField'
import { RegistrationConfirmationStatus } from './RegistrationConfirmationStatus'
import { StaffRegistrationCorrection } from './StaffRegistrationCorrection'
import { Check } from 'lucide-react'
import '../../../pages/public/registrationWizard.css'
import { PublicRegistrationReview } from './PublicRegistrationReview'
import { RegistrationSignatureEvidence } from './RegistrationSignatureEvidence'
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
type GuardianCandidate = { contact_id: string; display_name: string; owner_team: string; email_matches: boolean; phone_matches: boolean; active_relationships: number; email: string | null; phone: string | null }
type LinkSetup = Parameters<typeof registrationAgeCheck>[1] & { mode: 'youth' | 'adult'; declaration: string | null; declarationVersion: string | null }
function defaultExpiry() {
    const next = new Date()
    next.setDate(next.getDate() + 7)
    return new Date(next.getTime() - next.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
}
type Workspace = { scopes: Scope[]; declarations: Declaration[]; links: Link[]; submissions: Submission[] }
const input = 'mt-1 block w-full rounded-lg border border-white/20 bg-[#102017] p-2 text-white [color-scheme:dark]'
const action = 'rounded-lg border border-white/25 px-3 py-2 font-semibold disabled:opacity-50'

function registrationLinkStatus(link: ManagedRegistrationLink) {
    if (link.revoked_at) return 'Revoked'
    if (link.used_at) return 'Used'
    return Date.parse(link.expires_at)<=Date.now()?'Expired':'Active'
}

export function ClubRegistrations({ organisationId, onCompose, registrationDraft }: {
    organisationId: string
    onCompose?: (draft: RegistrationCommunication) => void
    registrationDraft?: RegistrationCommunication
}) {
    const [section, setSection] = useState('Applications')
    const [search, setSearch] = useState('')
    const [teamFilter, setTeamFilter] = useState('')
    const [statusFilter, setStatusFilter] = useState('')
    const [workspace, setWorkspace] = useState<Workspace | null>(null)
    const [approvalDefault, setApprovalDefault] = useState<'review' | 'verified_individual'>('review')
    const [correctionLink, setCorrectionLink] = useState<Omit<RegistrationCommunication, 'channel'> | null>(null)
    const [teamCategories,setTeamCategories] = useState<Record<string,string | null>>({})
    const [scopeIndex, setScopeIndex] = useState('')
    const [identifierSetup, setIdentifierSetup] = useState<{ teamId: string; label?: string; unavailable?: boolean } | null>(null)
    const [linkSetup, setLinkSetup] = useState<LinkSetup | null>(null)
    const [individualInvitation, setIndividualInvitation] = useState(false)
    const [automatic, setAutomatic] = useState(false)
    const [version, setVersion] = useState('Draft 1')
    const [wording, setWording] = useState('Draft for synthetic acceptance only. I confirm I am authorised to register this player and that the information I supplied is accurate.')
    const [expiry, setExpiry] = useState(defaultExpiry)
    const [email, setEmail] = useState('')
    const [mode, setMode] = useState('youth')
    const [issued, setIssued] = useState<{id:string;secret:string;url:string;description:string;recovered?:boolean} | null>(null)
    const [managed,setManaged] = useState<ManagedRegistrationLink[]>([])
    const [originalLink, setOriginalLink] = useState<{ id: string; url: string } | null>(null)
    const [linkFilter,setLinkFilter] = useState('Active')
    const [linkConfirmation,setLinkConfirmation] = useState<{link:ManagedRegistrationLink;action:'revoke'|'replace'}|null>(null)
    const [editingSubmission, setEditingSubmission] = useState('')
    const [selected, setSelected] = useState('')
    const editingApplication = Boolean(selected && editingSubmission === selected)
    const [archived, setArchived] = useState<string[] | null>(null)
    const [showArchived, setShowArchived] = useState(false)
    const [archiveConfirmation, setArchiveConfirmation] = useState('')
    const [guardian, setGuardian] = useState('')
    const [candidates, setCandidates] = useState<GuardianCandidate[] | null>(null)
    const [resolution, setResolution] = useState<'retain' | 'update' | 'separate' | ''>('')
    const [resolutionReason, setResolutionReason] = useState('')
    const [candidateError, setCandidateError] = useState(false)
    const [reviewAgePolicy, setReviewAgePolicy] = useState<{ id: string; rule: Parameters<typeof registrationAgeCheck>[1] } | null>(null)
    const [ageReview, setAgeReview] = useState<{ id: string; requiresDob: boolean } | null>(null)
    const [confirmed, setConfirmed] = useState(false)
    const [correctionExpiryHours, setCorrectionExpiryHours] = useState(72)
    const [correctionReason, setCorrectionReason] = useState<{ applicationId: string; text: string; note: string; fields: RegistrationCorrectionField[] }>({ applicationId: '', text: '', note: '', fields: [] })
    const [applicantReason, setApplicantReason] = useState('')
    const [openDeclaration, setOpenDeclaration] = useState('')
    const [reviewDecision, setReviewDecision] = useState<'correction_requested' | 'rejected' | null>(null)
    const [decisionReason, setDecisionReason] = useState('')
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState('')

    async function load() {
        const { data, error: failure } = await supabase.rpc('list_club_registration_workspace', { p_org: organisationId })
        if (failure) setError('Could not load registrations for this club.')
        else {
            setWorkspace(data)
            const teams = [...new Set<string>((data?.scopes ?? []).map((scope:Scope)=>scope.teamId))]
            if (!teams.length) setTeamCategories({})
            else {
                const {data:categories} = await supabase.from('teams').select('id,eligibility_category')
                    .eq('organisation_id',organisationId).in('id',teams)
                setTeamCategories(Object.fromEntries((categories ?? []).map(team=>[team.id,team.eligibility_category])))
            }
        }
        const links = await supabase.rpc('list_registration_link_management', { p_org: organisationId })
        if (!links.error) setManaged(links.data ?? [])
        else { setManaged([]); setError('Registration link management is unavailable.') }
        const policy = await supabase.rpc('club_registration_approval_default', { p_org: organisationId })
        if (!policy.error) setApprovalDefault(policy.data)
        const archive = await supabase.rpc('list_archived_club_registration_applications', { p_org: organisationId })
        if (!archive.error) setArchived((archive.data ?? []).map((row: { submission_id: string }) => row.submission_id))
        else setArchived(null)
    }
    useEffect(() => {
        setIssued(null);setOriginalLink(null);setManaged([]);setLinkConfirmation(null);setLinkFilter('Active');setEditingSubmission('');setSelected('')
        setArchived(null);setShowArchived(false);setArchiveConfirmation('')
        void load()
    }, [organisationId])

    useEffect(() => {
        let active = true
        let generation = 0
        const refresh = async (event: Event) => {
            if ((event as CustomEvent<string>).detail !== organisationId) return
            const revision = ++generation
            const result = await supabase.rpc('list_club_registration_workspace', { p_org: organisationId })
            if (active && revision === generation && !result.error) setWorkspace(result.data)
        }
        window.addEventListener(registrationSubmissionReceived, refresh)
        return () => { active = false; window.removeEventListener(registrationSubmissionReceived, refresh) }
    }, [organisationId])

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
            window.dispatchEvent(new Event(registrationReviewChanged))
        } finally { setBusy(false) }
    }

    const selectedScope = scopeIndex !== '' ? workspace?.scopes[Number(scopeIndex)] : undefined

    const selectedTeam = selectedScope?.teamId
    useEffect(() => {
        let current = true
        setLinkSetup(null)
        setIdentifierSetup(null)
        if (selectedTeam && section === 'Registration links') void supabase.rpc('team_player_identifier_scheme', {
            p_org: organisationId, p_team: selectedTeam,
        }).then(({ data, error }) => {
            if (current) setIdentifierSetup({ teamId: selectedTeam, label: data?.label, unavailable: Boolean(error) })
        }, () => {
            if (current) setIdentifierSetup({ teamId: selectedTeam, unavailable: true })
        })
        if (selectedTeam) void supabase.rpc('registration_link_setup', { p_org: organisationId, p_team: selectedTeam })
            .then(({ data }) => {
                if (current && data) {
                    setLinkSetup(data)
                    setMode(data.mode)
                }
            })
        return () => { current = false }
    }, [organisationId, selectedTeam, section])

    const issuedLink = issued && managed.find(link => link.id===issued.id && registrationLinkStatus(link)==='Active' && link.distributable)

    function issue(event: FormEvent<HTMLFormElement>) {
        event.preventDefault()
        const scope = selectedScope
        const recipient = individualInvitation ? email.trim() : ''
        if (!scope || (individualInvitation && (!linkSetup?.declaration || !expiry || !recipient))) return
        setIssued(null)
        const args = { p_org: organisationId, p_team: scope.teamId, p_season: scope.seasonId, p_mode: mode }
        void mutate(() => individualInvitation
            ? supabase.rpc('issue_configured_registration_link', {
                ...args, p_expires_at: new Date(expiry).toISOString(), p_email: recipient,
                p_auto: mode === 'youth' && automatic && approvalDefault === 'verified_individual',
            })
            : supabase.rpc('get_or_create_reusable_registration_link', args), data => {
            const row = (data as { secret: string | null; link_id: string }[])?.[0]
            if (row && !row.secret) {
                setOriginalLink({ id: row.link_id, url: '' })
                setError('An active link already exists. Paste its original URL in the list below to enable copying.')
            }
            if (row?.secret) {
                setIssued({
                    id:row.link_id,secret:row.secret,
                    url:location.origin + (recipient ? '/register/player' : '/r/' + row.link_id) + '#token=' + row.secret,
                    description:scope.label + (recipient ? ' · Individual invitation' : ' · Reusable team link'),
                })
            }
        })
    }

    function openReusableLink(link: ManagedRegistrationLink, original?: string) {
        const secret = original === undefined ? null : originalReusableRegistrationSecret(original, location.origin, link.id)
        if (original !== undefined && !secret) {
            setError('Paste the original registration URL for this link.')
            return
        }
        setIssued(null)
        void mutate(() => supabase.rpc('read_reusable_registration_link', {
            p_org: organisationId, p_link: link.id, p_original_secret: secret,
        }), data => {
            const row = (data as { link_id: string; secret: string | null }[])?.[0]
            if (!row?.secret) {
                if (secret) setError('Could not save the original URL. Check that it matches this team and season link.')
                else setOriginalLink({ id: link.id, url: '' })
                return
            }
            setOriginalLink(null)
            setIssued({ id: link.id, secret: row.secret, url: location.origin + '/r/' + link.id + '#token=' + row.secret,
                description: link.team + ' · ' + link.season + ' · Reusable team link', recovered: Boolean(secret) })
        })
    }

    async function exportCompleted() {
        await mutate(() => supabase.rpc('export_completed_club_registrations', { p_org: organisationId }), data => {
            const columns = ['player_first_name','player_last_name','team','season','submitted_at','approved_at','declaration_version']
            const cell = (value: unknown) => {
                const text = String(value ?? '')
                return '"' + (/^[\s]*[=+@-]|^[\t\r\n]/.test(text) ? "'" + text : text).replace(/"/g,'""') + '"'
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
    const correctionDraft = correctionLink ?? (registrationDraft?.correction?.applicationId === selected ? registrationDraft : null)
    const manualReview = Boolean(application?.public_unverified)
    useEffect(() => {
        let current = true
        setCandidates(null)
        setCandidateError(false)
        setResolution('')
        setResolutionReason('')
        if (selected && manualReview) void supabase.rpc('staff_registration_guardian_options', {
            p_org: organisationId, p_submission: selected,
        }).then(({ data, error: failure }) => {
            if (current) {
                setCandidateError(Boolean(failure))
                if (!failure) setCandidates(data ?? [])
            }
        })
        return () => { current = false }
    }, [organisationId, selected, manualReview])
    useEffect(() => {
        if (!selected) return
        let current = true
        void supabase.rpc('registration_review_age_policy', { p_org: organisationId, p_submission: selected })
            .then(({ data }) => {
                if (current && data) setReviewAgePolicy({ id: selected, rule: data })
            })
        void supabase.rpc('registration_review_requires_dob', { p_org: organisationId, p_submission: selected })
            .then(({ data }) => {
                if (current && typeof data === 'boolean') setAgeReview({ id: selected, requiresDob: data })
            })
        return () => { current = false }
    }, [organisationId, selected])
    const selfRegistration = application?.relationship_type === 'self'
    const requiresResolution = Boolean(candidates?.length)
    const eligibility = reviewAgePolicy && reviewAgePolicy.id === selected && application?.date_of_birth
        ? registrationAgeCheck(application.date_of_birth, reviewAgePolicy.rule) : null
    const approvalBlocker = busy ? 'A registration change is being saved.'
        : reviewAgePolicy?.id !== selected ? 'The age policy is unavailable. Reopen this application to check again.'
        : eligibility?.discrepant ? 'Resolve the age eligibility discrepancy before approving.'
        : !application?.date_of_birth && ageReview?.id !== selected ? 'Age requirements are unavailable. Reopen this application or refresh the page.'
        : !application?.date_of_birth && ageReview?.requiresDob ? 'Record the player’s date of birth to check the registration age requirements.'
        : manualReview && candidateError ? 'Guardian matching is unavailable. Reopen this application and retry.'
        : manualReview && !candidates ? 'Checking for existing guardians.'
        : manualReview && requiresResolution && !resolution ? 'Resolve the possible family match.'
        : manualReview && (resolution === 'retain' || resolution === 'update') && !guardian ? 'Select the guardian to link.'
        : manualReview && resolution && !resolutionReason.trim() ? 'Record how you confirmed the guardian decision.'
        : !manualReview && (application?.guardian_conflict || application?.guardian_matches?.length) && !guardian ? 'Select the verified guardian or request a correction.'
        : editingApplication ? 'Save or cancel the application correction.'
        : !confirmed ? (selfRegistration ? 'Confirm that you reviewed age eligibility, contact details and possible duplicates.' : 'Confirm that you reviewed guardian authority, contact details and possible duplicates.')
        : ''

    const submissions = workspace?.submissions ?? []
    const statusOf = (row: Submission) => row.approved_at ? 'Approved' : row.review_state === 'rejected' ? 'Rejected'
        : row.review_state === 'correction_requested' ? 'Correction required' : 'Awaiting review'
    const tabs = ['Applications', 'Registration links', 'Settings', 'Declarations']
    const statuses = ['Awaiting review', 'Approved', 'Correction required', 'Rejected']
    const filtered = submissions.filter(row => Boolean(archived?.includes(row.id)) === showArchived &&
        (!teamFilter || row.team === teamFilter) && (!statusFilter || statusOf(row) === statusFilter) &&
        (!search.trim() || [row.player_first_name + ' ' + row.player_last_name, row.guardian_name]
            .some(value => value.toLowerCase().includes(search.trim().toLowerCase()))))
    return <section className="space-y-5 text-white">
        <header className="flex flex-wrap items-center justify-between gap-3">
            <div><h2 className="text-2xl font-bold">Registrations</h2><p className="text-slate-300">Manage player applications and registration links.</p></div>
            <button type="button" className={action + ' thq-action-primary'} onClick={() => { setSelected(''); setSection('Registration links') }}>Create link</button>
        </header>
        {error && <p role="alert" className="text-red-200">{error}</p>}
        {!workspace ? <p role="status">Loading registrations…</p> : <>
            <div className="grid grid-cols-2 gap-2 lg:grid-cols-4" aria-label="Recent application counts">
                {['Recent applications', 'Awaiting review', 'Approved', 'Correction required'].map(label => <div key={label} className="rounded-2xl bg-[var(--thq-admin-surface)] p-3">
                    <p className="text-sm text-slate-200">{label}</p>
                    <strong className="text-2xl">{label === 'Recent applications' ? submissions.length : submissions.filter(row => statusOf(row) === label).length}</strong>
                </div>)}
            </div>
            <nav className="flex flex-wrap gap-2" aria-label="Registration sections">
                {tabs.map(tab => <button type="button" key={tab} className={action + (section === tab ? ' thq-action-primary' : '')}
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
            {section === 'Settings' && <ExternalIdentifierSettings key={organisationId} organisationId={organisationId} field={input} action={action} />}
            {section === 'Declarations' && <details open className="rounded-xl border border-white/20 p-4">
                <summary className="font-bold">Club declaration versions</summary>
                <ul className="mt-2 space-y-2">
                    {workspace.declarations.map(item => <li key={item.id} className="flex flex-wrap items-center gap-3">
                        <span>{item.version}</span>
                        <button type="button" disabled={busy} className={action} onClick={() => void mutate(
                            () => supabase.rpc('set_active_registration_declaration', { p_org: organisationId, p_declaration: item.id }),
                            () => setSection('Registration links'),
                        )}>Use as active declaration</button>
                    </li>)}
                </ul>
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
                        {workspace.scopes.map((scope, index) => <option key={scope.teamId + scope.seasonId} value={index}>{scope.label}{teamCategories[scope.teamId] && ' · '+eligibilityLabel(teamCategories[scope.teamId])}</option>)}
                    </select></label>
                    <div><p>Eligibility category</p>
                        <p className={input}>{selectedScope ? eligibilityLabel(teamCategories[selectedScope.teamId]) : 'Not configured'}</p>
                        <p className="text-sm text-slate-300">Inherited from Team Setup.</p>
                    </div>
                    {individualInvitation
                        ? <label>Expires at<input className={input} required type="datetime-local" value={expiry} onChange={e => setExpiry(e.target.value)} /></label>
                        : <p className="text-sm">Valid through the configured season end. Set a season end date before creating a reusable link.</p>}
                    <label>Registration type<select className={input} value={mode} onChange={e => setMode(e.target.value)}>
                        <option value="youth">Youth with guardian</option><option value="adult">Adult self-registration</option>
                    </select></label>
                </div>
                {selectedScope && linkSetup && <div className="space-y-1 rounded-xl border border-white/20 p-3 text-sm">
                    <p>{linkSetup.ageCutoff
                        ? 'Inherited age limits: ' + (linkSetup.minimumAge ?? 'no minimum') + ' to ' + (linkSetup.maximumAge ?? 'no maximum') + ', on ' + linkSetup.ageCutoff
                        : 'No team age range configured. Youth safeguarding and adult registration rules still apply.'}</p>
                    {linkSetup.declarationVersion
                        ? <p>Club declaration: {linkSetup.declarationVersion}</p>
                        : <button type="button" className="underline" onClick={() => setSection('Declarations')}>Configure the active club declaration</button>}
                </div>}
                {selectedTeam && <p role="status" className="text-sm">
                    {identifierSetup?.teamId !== selectedTeam ? 'Checking external identifier settings...'
                        : identifierSetup.unavailable ? 'External identifier settings are unavailable.'
                        : identifierSetup.label ? identifierSetup.label + ' · Enabled and optional for this team.'
                        : 'External player identifier · Disabled for this team.'}
                </p>}
                {individualInvitation && <label>Recipient email<input className={input} required type="email" value={email} onChange={e => setEmail(e.target.value)} /></label>}
                {individualInvitation && mode === 'youth' && approvalDefault === 'verified_individual' &&
                    <label className="flex gap-2"><input type="checkbox" checked={automatic} onChange={e => setAutomatic(e.target.checked)} />
                        Allow automatic enrolment for a previously verified guardian when all eligibility and safeguarding checks pass.
                    </label>}
                <p className="text-sm text-slate-300">{individualInvitation ? 'The applicant must use the invited email address.' : 'Reusable team links always require club review.'}</p>
                <div className="flex flex-wrap gap-2">
                    <button className={action + ' thq-action-primary'} disabled={busy || !selectedScope || individualInvitation && !linkSetup?.declaration}>Create link</button>
                    <button type="button" className={action} onClick={() => { setAutomatic(false); setIndividualInvitation(value => !value) }}>
                        {individualInvitation ? 'Use a reusable team link' : 'Prepare an individual invitation'}
                    </button>
                </div>
                {issued?.recovered && issuedLink && <p role="status">Original link saved. You can copy it now or return to copy it later.</p>}
                {issued && issuedLink && <IssuedRegistrationLink key={issued.id} url={issued.url} description={issued.description} reusable={!issuedLink?.individual}
                    sharing={issuedLink && onCompose && <RegistrationLinkActions
                        draft={{ organisationId, linkId:issuedLink.id, url:issued.url, club:issuedLink.club, team:issuedLink.team,
                            season:issuedLink.season, recipient:issuedLink.recipient }}
                        onCompose={onCompose} disabled={busy} hideCopy />} />}
            </form>
            <section className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="font-bold">Registration links</h3>
                    <label>Show links
                        <select className={input} value={linkFilter} onChange={event=>setLinkFilter(event.target.value)}>
                            {['All','Active','Expired','Revoked'].map(filter=><option key={filter}>{filter}</option>)}
                        </select>
                    </label>
                </div>
                {managed.filter(link=>linkFilter==='All' || registrationLinkStatus(link)===linkFilter).map(link=>{
                    const status=registrationLinkStatus(link)
                    const current=issued?.id===link.id ? issued : registrationDraft?.linkId===link.id ? registrationDraft : null
                    return <section key={link.id} className="space-y-3 rounded-xl border border-white/15 bg-[var(--thq-admin-surface)] p-4">
                        <div className="flex flex-wrap justify-between gap-2">
                            <h4 className="font-semibold">{link.team} · {link.season}</h4><span>{status}</span>
                        </div>
                        <p>{link.individual?'Individual invitation':'Reusable team link'}{link.recipient && ' · '+link.recipient}</p>
                        <p className="text-sm text-slate-300">Created {new Date(link.created_at).toLocaleString('en-GB')} · Expires {new Date(link.expires_at).toLocaleString('en-GB')}</p>
                        <div className="flex flex-wrap gap-2">
                            {status==='Active' && <>
                                {link.distributable && issuedLink?.id!==link.id && (current ? <RegistrationLinkActions
                                    draft={{ organisationId, linkId:link.id, url:current.url, club:link.club, team:link.team,
                                        season:link.season, recipient:link.recipient }} onCompose={onCompose} disabled={busy}
                                    onCopyFallback={() => document.querySelector<HTMLInputElement>('[aria-label="Complete registration URL"]')?.focus()} />
                                    : link.individual ? <button type="button" className={action} disabled={busy}
                                        onClick={() => setLinkConfirmation({link,action:'replace'})}>Replace link for copying</button>
                                    : originalLink?.id !== link.id && <button type="button" className={action} disabled={busy}
                                        onClick={() => openReusableLink(link)}>Show link for copying</button>)}
                                <button type="button" className={action + ' text-[#fca5a5]'} disabled={busy}
                                    onClick={()=>setLinkConfirmation({link,action:'revoke'})}>Revoke Link</button>
                            </>}
                        </div>
                        {status === 'Active' && originalLink?.id === link.id && <div className="space-y-2">
                            <p>The original URL is needed to recover copying for this previously issued link.</p>
                            <label>Original registration URL
                                <input type="password" className={input} autoComplete="off" value={originalLink.url}
                                    onChange={event => setOriginalLink({id: link.id, url: event.target.value})} />
                            </label>
                            <button type="button" className={action + ' thq-action-primary'} disabled={busy || !originalLink.url.trim()}
                                onClick={() => openReusableLink(link, originalLink.url)}>Save original link</button>
                            <button type="button" className={action} onClick={() => setOriginalLink(null)}>Cancel</button>
                        </div>}
                    </section>
                })}
                {!managed.some(link=>linkFilter==='All' || registrationLinkStatus(link)===linkFilter) && <p>No links match this filter.</p>}
            </section></>}
            {linkConfirmation && <ConfirmDialog
                title={linkConfirmation.action==='revoke'?'Revoke registration link?':'Create a replacement link?'}
                message={linkConfirmation.link.team+' · '+linkConfirmation.link.season+'. '+(linkConfirmation.action==='revoke'
                    ? 'The link and its distributed copies will stop accepting registrations. Existing applications and Squad records are preserved.'
                    : 'The previous link and its distributed copies will stop accepting registrations. The replacement keeps the same settings and expiry.')}
                confirmText={linkConfirmation.action==='revoke'?'Revoke Link':'Create replacement'}
                onCancel={()=>setLinkConfirmation(null)}
                onConfirm={()=>{
                    const {link,action:decision}=linkConfirmation
                    setLinkConfirmation(null)
                    if (decision==='revoke') void mutate(()=>supabase.rpc('revoke_club_registration_link',{p_org:organisationId,p_link:link.id}),()=>{
                        setIssued(existing=>existing?.id===link.id?null:existing)
                        setOriginalLink(existing=>existing?.id===link.id?null:existing)
                        setManaged(current => current.map(item => item.id === link.id
                            ? { ...item, revoked_at: new Date().toISOString(), distributable: false } : item))
                    })
                    else void mutate(()=>supabase.rpc('replace_registration_distribution_link',{p_org:organisationId,p_link:link.id}),data=>{
                        const row=(data as {link_id:string;secret:string}[])?.[0]
                        if (row) setIssued({id:row.link_id,secret:row.secret,
                            url:location.origin+(link.individual?'/register/player':'/r/'+row.link_id)+'#token='+row.secret,
                            description:link.team+' · '+link.season})
                    })
                }} />}
            {section === 'Applications' && <section className="space-y-2"><div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-bold">Applications</h3><button type="button" className={action} disabled={busy} onClick={() => void exportCompleted()}>Export completed registrations</button></div>
                {!application && <div className="grid gap-2 sm:grid-cols-3">
                    {archived && <select className={input} aria-label="Application folder" value={showArchived ? 'archived' : 'active'}
                        onChange={event => setShowArchived(event.target.value === 'archived')}>
                        <option value="active">Active applications</option>
                        <option value="archived">Archived applications</option>
                    </select>}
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
                    aria-pressed={selected === row.id} onClick={() => { setSelected(row.id); setOpenDeclaration(''); setEditingSubmission(''); setGuardian(''); setConfirmed(false); setDecisionReason(''); setApplicantReason(''); setCorrectionLink(null) }}>
                    <strong className="block">{row.player_first_name} {row.player_last_name}</strong>
                    <span className="mr-2 text-sm text-slate-300">{row.team}</span>
                    <StatusBadge status={row.approved_at ? 'approved' : row.review_state === 'rejected' ? 'rejected' : 'pending'} label={statusOf(row)} />
                </button>)}
                {application && <div className="space-y-3 rounded-lg border border-white/20 p-4">
                    <button type="button" className="text-sm text-lime-300 underline" onClick={() => { setSelected(''); setEditingSubmission('') }}>Back to applications</button>
                    {archived && <button type="button" className={action} disabled={busy} onClick={() => setArchiveConfirmation(application.id)}>
                        {showArchived ? 'Restore application' : 'Archive application'}
                    </button>}
                    {archiveConfirmation === application.id && <ConfirmDialog
                        title={showArchived ? 'Restore this application?' : 'Archive this application?'}
                        message={showArchived ? 'The application will return to the active list.' :
                            'The application will move out of the active list. Its records are retained and it can be restored later.'}
                        confirmText={showArchived ? 'Restore application' : 'Archive application'}
                        onCancel={() => setArchiveConfirmation('')}
                        onConfirm={() => {
                            setArchiveConfirmation('')
                            void mutate(() => supabase.rpc('set_club_registration_application_archive', {
                                p_org: organisationId, p_submission: application.id, p_archive: !showArchived,
                            }), () => setSelected(''))
                        }} />}
                    <h4 className="text-xl font-bold">Application review</h4>
                    {eligibility?.discrepant && <div role="status" className="rounded-xl border border-amber-700 p-4">
                        <p className="font-semibold">Age eligibility requires review</p>
                        <p>{eligibility.description}</p>
                        <p>Correct an inaccurate date of birth, request a correction from the applicant, or reject the application if this team cannot accept it.</p>
                    </div>}
                    {application.review_state === 'rejected' && <p role="status" className="rounded-xl border border-red-400/40 p-3">Application rejected</p>}
                    <ol aria-label="Application progress" className="registration-review-progress grid grid-cols-4 gap-2 text-center text-xs">
                        {['Submitted', 'Under review', 'Approved', 'Added to Squad'].map((label, index) => {
                            const current = application.approved_at ? 3 : application.review_state ? -1 : 1
                            const complete = index < current || Boolean(application.approved_at)
                            const active = index === current && !application.approved_at
                            return <li key={label} aria-current={active ? 'step' : undefined} className="space-y-2">
                                <span className={'mx-auto grid h-8 w-8 place-items-center rounded-full ' + (complete
                                    ? 'bg-[#166534] text-white' : active ? 'bg-[#a3e635] text-[#142018]' : 'bg-[#304335] text-[#aabcaf]')}>
                                    {complete ? <Check size={16} aria-hidden="true" /> : index + 1}
                                </span>
                                <span className={complete ? 'text-[#86efac]' : active ? 'text-[#a3e635]' : 'text-[#aabcaf]'}>
                                    {label}<span className="sr-only"> {complete ? 'completed' : active ? 'in progress' : 'pending'}</span>
                                </span>
                            </li>
                        })}
                    </ol>
                    {application.approved_at && <div className="rounded-xl bg-[var(--thq-admin-surface)] p-4 text-[#86efac]" role="status">
                        <strong>Player successfully registered</strong>
                        <p>{application.player_first_name} {application.player_last_name} has been added to the Squad.</p>
                        <p>Approved {new Date(application.approved_at).toLocaleString('en-GB')}</p>
                    </div>}
                    <header className="flex items-center gap-4 rounded-xl bg-[var(--thq-admin-surface)] p-4">
                        {application.photo_path && <PrivateRegistrationPhoto key={application.photo_path} path={application.photo_path} />}
                        <div className="min-w-0">
                            <h4 className="text-lg font-bold">{application.player_first_name} {application.player_last_name}</h4>
                            <p className="text-[#aabcaf]">{application.team}</p>
                            <p className="text-sm">{application.date_of_birth ? 'Date of birth ' + application.date_of_birth : 'Date of birth not provided'}</p>
                        </div>
                    </header>
                    <section className="space-y-1 rounded-xl bg-[var(--thq-admin-surface)] p-4">
                        <h5 className="font-bold">{selfRegistration ? 'Player contact details' : 'Parent / guardian'}</h5>
                        <p>{application.guardian_name}{!selfRegistration && ' · ' + application.relationship_type}</p>
                        <p className="break-words">{application.applicant_email || application.verified_email} · {application.guardian_mobile}</p>
                        <p className="text-sm text-[#aabcaf]">Preferred contact {application.preferred_channel === 'none' ? 'No preference' : application.preferred_channel}
                            {application.alternative_whatsapp && ' · Alternative WhatsApp ' + application.alternative_whatsapp}</p>
                    </section>
                    <ApplicationPlayerIdentifier organisationId={organisationId} submissionId={application.id} />
                    <RegistrationConfirmationStatus key={application.id+':'+(application.approved_at ?? application.review_state ?? '')}
                        organisationId={organisationId} submissionId={application.id} />
                    <details key={'declaration:' + application.id} className="space-y-1 rounded-xl bg-[var(--thq-admin-surface)] p-4"
                        onToggle={event => setOpenDeclaration(event.currentTarget.open ? application.id : '')}>
                        <summary className="cursor-pointer font-bold">Signed declaration</summary>
                        <p>Signed by {application.signature_name} · Declaration {application.version}</p>
                        {openDeclaration === application.id && <RegistrationSignatureEvidence
                            organisationId={organisationId} submissionId={application.id} />}
                        <p className="text-sm text-[#aabcaf]">Submitted {new Date(application.submitted_at).toLocaleString()}</p>
                    </details>
                    {application.review_state === 'correction_requested' && <div className="space-y-2">
                        <fieldset className="space-y-2">
                            <legend className="font-semibold">Fields requiring correction</legend>
                            {Object.entries(registrationCorrectionFields).map(([key, label]) => {
                                const field = key as RegistrationCorrectionField
                                const checked = correctionReason.applicationId === application.id && correctionReason.fields.includes(field)
                                return <label key={key} className="flex gap-2">
                                    <input type="checkbox" checked={checked} onChange={() => {
                                        const current = correctionReason.applicationId === application.id ? correctionReason
                                            : { applicationId: application.id, text: '', note: '', fields: [] }
                                        setCorrectionReason({ ...current, fields: checked
                                            ? current.fields.filter(item => item !== field) : [...current.fields, field] })
                                    }} />{label}
                                </label>
                            })}
                            <p className="text-sm">Address, medical information and contact identity changes require authorised staff review.</p>
                        </fieldset>
                        <label className="block">Applicant-facing reason
                            <textarea className={input} maxLength={500} value={correctionReason.applicationId === application.id ? correctionReason.text : ''}
                                onChange={event => setCorrectionReason({ ...(correctionReason.applicationId === application.id ? correctionReason
                                    : { applicationId: application.id, note: '', fields: [] }), text: event.target.value })} />
                        </label>
                        <label className="block">Internal staff notes (private)
                            <textarea className={input} maxLength={2000} value={correctionReason.applicationId === application.id ? correctionReason.note : ''}
                                onChange={event => setCorrectionReason({ ...(correctionReason.applicationId === application.id ? correctionReason
                                    : { applicationId: application.id, text: '', fields: [] }), note: event.target.value })} />
                        </label>
                        <label className="block">Private link expires after
                            <select className={input} value={correctionExpiryHours}
                                onChange={event => setCorrectionExpiryHours(Number(event.target.value))}>
                                <option value={24}>24 hours</option>
                                <option value={72}>3 days</option>
                                <option value={168}>7 days</option>
                            </select>
                        </label>
                        <p className="text-sm">Use the original email on the application. Anyone with the link can open the limited correction form, so keep it private. WhatsApp is unavailable.</p>
                        <button type="button" className={action + ' thq-action-primary'} disabled={busy || correctionReason.applicationId !== application.id
                            || !correctionReason.text.trim() || !correctionReason.fields.length} onClick={() => {
                            setCorrectionLink(null)
                            void mutate(async () => {
                                const issued = await supabase.rpc('issue_accountless_registration_correction', {
                                    p_org: organisationId, p_submission: application.id, p_reason: correctionReason.text.trim(),
                                    p_staff_note: correctionReason.note.trim(), p_fields: correctionReason.fields, p_expiry_hours: correctionExpiryHours,
                                })
                                const result = issued.data?.[0]
                                if (issued.error || !result) return issued
                                const context = await supabase.rpc('registration_correction_communication_context', {
                                    p_org: organisationId, p_link: result.link_id, p_secret: result.secret, p_application: application.id,
                                })
                                return { error: context.error, data: context.data ? {
                                    organisationId, linkId: result.link_id, url: location.origin + '/register/player#token=' + result.secret,
                                    club: context.data.club, team: context.data.team, season: context.data.season, recipient: context.data.email,
                                    correction: { applicationId: application.id, whatsapp: null },
                                } : null }
                            }, data => setCorrectionLink(data as Omit<RegistrationCommunication,'channel'> | null))
                        }}>Create private correction link</button>
                        <button type="button" className={action} disabled={busy} onClick={() => {
                            setCorrectionReason({ applicationId: '', text: '', note: '', fields: [] }); setCorrectionLink(null)
                        }}>Cancel</button>
                        {correctionDraft && <section className="space-y-3 rounded-xl border border-[var(--organisation-border)] bg-[var(--organisation-surface)] p-4">
                            <h5 className="font-semibold">Private correction link created</h5>
                            <p>Send via Email opens Communications. The link has not been sent.</p>
                            <RegistrationLinkActions draft={{ ...correctionDraft, correction: { applicationId: application.id, whatsapp: null } }}
                                onCompose={onCompose} disabled={busy} hideCopy />
                        </section>}
                    </div>}
                    {manualReview && !application.approved_at && application.review_state !== 'rejected' && (editingApplication
                        ? <StaffRegistrationCorrection key={'correction:' + application.id} organisationId={organisationId} submissionId={application.id}
                            initial={{ first: application.player_first_name, last: application.player_last_name, dob: application.date_of_birth ?? '',
                                guardian: application.guardian_name, relationship: application.relationship_type, email: application.applicant_email ?? '',
                                mobile: application.guardian_mobile ?? '', whatsapp: application.alternative_whatsapp ?? '' }}
                            onCancel={() => setEditingSubmission('')} onSaved={() => {
                                setEditingSubmission(''); setConfirmed(false); setGuardian(''); setResolution(''); setResolutionReason('')
                                setCandidates(null)
                                void load()
                                void supabase.rpc('staff_registration_guardian_options',{p_org:organisationId,p_submission:application.id})
                                    .then(({data,error: failure})=>{setCandidateError(Boolean(failure));setCandidates(failure ? null : data ?? [])})
                            }} />
                        : <button type="button" className={action} onClick={() => setEditingSubmission(application.id)}>Edit application</button>)}
                    {application.public_unverified && !editingApplication && <RegistrationAddressReview key={application.id + '-address'} organisationId={organisationId} submissionId={application.id} approved={Boolean(application.approved_at)} />}
                    {application.public_unverified && !editingApplication && <PublicRegistrationReview key={'review:' + application.id} organisationId={organisationId} submissionId={application.id} />}

                    {application.review_reason && <p>Review reason: {application.review_reason}</p>}
                    {!application.approved_at && !application.review_state && <>
                        {!manualReview && application.guardian_conflict && !application.guardian_matches?.length && <p role="status" className="rounded-lg border border-amber-300/40 p-3 text-amber-200">
                            The email address or telephone number matches an existing guardian, but the details do not support a verified match. Check the applicant’s identity and authority using your club records. Request a correction for inaccurate details, or issue a new individual invitation if the wrong account was used.
                        </p>}
                        {!manualReview && Boolean(application.guardian_matches?.length) && <label className="block">Reuse a matching guardian
                            <select className={input} value={guardian} onChange={e => setGuardian(e.target.value)}>
                                <option value="">Select existing guardian</option>
                                {application.guardian_matches?.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
                            </select>
                        </label>}
                        {manualReview && requiresResolution && <section className="space-y-4 rounded-2xl border border-[#304335] bg-[var(--thq-admin-surface)] p-4">
                            <div><h5 className="font-bold text-[#fde68a]">Possible family match</h5>
                            <p>Confirm guardian identity and authority using the details available to the club.</p></div>
                            <div className="grid gap-3 sm:grid-cols-2">
                                <div className="space-y-2 rounded-xl bg-[#14241a] p-3">
                                    <h6 className="font-semibold">Existing record</h6>
                                    {candidates?.map(candidate => <label key={candidate.contact_id} className="flex gap-2">
                                        <input type="radio" name="guardian-record" checked={guardian === candidate.contact_id}
                                            onChange={() => { setGuardian(candidate.contact_id); setResolution('retain') }} />
                                        <span><strong className="block">{candidate.display_name}</strong>
                                            <span className="block text-sm">{candidate.owner_team} · {candidate.active_relationships} active player links</span>
                                            <span className="block break-all text-sm">{candidate.email || 'Email not supplied'}</span>
                                            <span className="block text-sm">{candidate.phone || 'Telephone not supplied'}</span>
                                            <span className="text-sm">{candidate.email_matches ? 'Email matches' : 'Email differs or is missing'} · {candidate.phone_matches ? 'Telephone matches' : 'Telephone differs or is missing'}</span>
                                        </span></label>)}
                                </div>
                                <div className="space-y-2 rounded-xl bg-[#14241a] p-3">
                                    <h6 className="font-semibold">New application</h6>
                                    <p>{application.guardian_name}</p>
                                    <p>{application.applicant_email || 'Email not supplied'}</p>
                                    <p>{application.guardian_mobile || 'Telephone not supplied'}</p>
                                </div>
                            </div>
                            <fieldset className="space-y-2"><legend className="font-semibold">Select a resolution</legend>
                                <label className="flex gap-2"><input type="radio" name="guardian-resolution" checked={resolution === 'retain'} onChange={() => setResolution('retain')} /> Link to existing guardian and retain details</label>
                                <label className="flex gap-2"><input type="radio" name="guardian-resolution" checked={resolution === 'update'} onChange={() => setResolution('update')} /> Link and update confirmed guardian details</label>
                                {resolution === 'update' && <p className="text-sm text-[#fde68a]">This updates the shared record for all linked children. Changed destinations require fresh communications consent and verification.</p>}
                                <label className="flex gap-2"><input type="radio" name="guardian-resolution" checked={resolution === 'separate'} onChange={() => { setResolution('separate'); setGuardian('') }} /> Create a separate guardian</label>
                            </fieldset>
                            <label className="block">Reason for this decision
                                <textarea className={input} maxLength={500} value={resolutionReason} onChange={event => setResolutionReason(event.target.value)} />
                            </label>
                        </section>}
                        <section className="space-y-3 rounded-2xl border border-[#304335] bg-[var(--thq-admin-surface)] p-4">
                            <h5 className="font-bold">{approvalBlocker ? 'Registration readiness' : 'Ready to register player'}</h5>
                            <ul className="space-y-1 text-sm">
                                <li className="text-[#86efac]">✓ Player information submitted</li>
                                <li className="text-[#86efac]">✓ Signed declaration recorded</li>
                                <li className={approvalBlocker ? 'text-[#fde68a]' : 'text-[#86efac]'}>
                                    {approvalBlocker || (selfRegistration ? '✓ Application review confirmed' : '✓ Guardian and application review confirmed')}
                                </li>
                            </ul>
                            <label className="flex gap-2"><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} /> {selfRegistration ? (application.date_of_birth ? 'I checked age eligibility, contact details and possible duplicates.' : 'I confirmed the player is 18 or over and checked contact details and possible duplicates.') : 'I checked guardian authority, contact details and possible duplicates.'}</label>
                            <button type="button" className={action + ' bg-[#a3e635] text-[#142018] disabled:cursor-not-allowed disabled:bg-transparent disabled:text-current'} disabled={Boolean(approvalBlocker)}
                                onClick={() => void mutate(() => manualReview ? supabase.rpc('approve_staff_reviewed_registration', {
                                    p_org: organisationId, p_submission: application.id, p_existing_guardian: guardian || null,
                                    p_resolution: resolution || 'new', p_reason: resolutionReason || null, p_confirmed: confirmed,
                                }) : supabase.rpc('approve_club_registration', {
                                    p_org: organisationId, p_submission: application.id, p_existing_guardian: guardian || null,
                                }))}>Approve and register player</button>
                        </section>
                        <label className="block">Review reason
                            <textarea className={input} maxLength={500} value={decisionReason} onChange={e => setDecisionReason(e.target.value)} />
                        </label>
                        <label className="block">Applicant-facing rejection reason
                            <select className={input} value={applicantReason} onChange={event => setApplicantReason(event.target.value)}>
                                <option value="">Select a reason to reject the application</option>
                                <option value="age">Does not meet the team age requirements</option>
                                <option value="capacity">No registration place available</option>
                                <option value="incomplete">Required registration information could not be confirmed</option>
                            </select>
                        </label>
                        {reviewDecision && <ConfirmDialog
                            title={reviewDecision === 'rejected' ? 'Reject application?' : 'Request a correction?'}
                            message={reviewDecision === 'rejected'
                                ? 'This records your reason and closes the application without enrolling the player.'
                                : 'This records your reason and pauses approval until the application is corrected.'}
                            confirmText={reviewDecision === 'rejected' ? 'Reject application' : 'Request correction'}
                            onCancel={() => setReviewDecision(null)}
                            onConfirm={() => {
                                const decision = reviewDecision
                                setReviewDecision(null)
                                void mutate(() => decision === 'rejected'
                                    ? supabase.rpc('reject_club_registration_with_outcome', {
                                        p_org: organisationId, p_submission: application.id, p_internal_reason: decisionReason.trim(),
                                        p_applicant_reason: applicantReason,
                                    })
                                    : supabase.rpc('record_club_registration_review', {
                                        p_org: organisationId, p_submission: application.id, p_decision: decision, p_reason: decisionReason.trim(),
                                    }))
                            }} />}
                        {(['correction_requested', 'rejected'] as const).map(decision => <button key={decision} type="button"
                            className={action} disabled={busy || !decisionReason.trim() || (decision === 'rejected' && !applicantReason)}
                            onClick={() => setReviewDecision(decision)}>{decision === 'rejected' ? 'Reject application' : 'Request correction'}</button>)}
                    </>}
                </div>}
            </section>}
        </>}
    </section>
}


type AddressForReview = { line1: string; line2?: string; town: string; region?: string; postcode?: string; country: string }

function RegistrationAddressReview({ organisationId, submissionId, approved }: { organisationId: string; submissionId: string; approved: boolean }) {
    const [review, setReview] = useState<{
        player: AddressForReview; guardian?: AddressForReview;
        comparisons: { contactId: string; name: string; matches: boolean }[]
    } | null>(null)
    const [message, setMessage] = useState('')
    const [loading, setLoading] = useState(false)
    const addressLine = (value: AddressForReview) => [value.line1, value.line2, value.town, value.region, value.postcode, value.country].filter(Boolean).join(', ')
    async function open() {
        if (review) { setReview(null); return }
        setLoading(true)
        try {
            const { data, error } = await supabase.rpc('get_public_registration_address_review', { p_org: organisationId, p_submission: submissionId })
            setMessage(error || !data ? 'Residential information is unavailable to your role.' : '')
            setReview(data)
        } finally { setLoading(false) }
    }
    return <section className="space-y-2 rounded-xl bg-[var(--thq-admin-surface)] p-3">
        <button type="button" disabled={loading} className="font-semibold text-lime-300" aria-expanded={Boolean(review)} onClick={() => void open()}>
            {review ? 'Close residential address review' : 'Review residential addresses'}
        </button>
        {message && <p role="status">{message}</p>}
        {review && <>
            <p>Player · {addressLine(review.player)}</p>
            {review.guardian && <p>Guardian · {addressLine(review.guardian)}</p>}
            {!approved && review.comparisons.map(item => <p key={item.contactId}>{item.name} · {item.matches ? 'Address matches existing record' : 'Address differs from existing record'}</p>)}
            {!approved && <p className="text-sm text-slate-300">Address comparisons are supporting evidence. Approval preserves an existing guardian address.</p>}
            {approved && <p className="text-sm text-slate-300">These are the addresses submitted with the application. See Squad for current guardian details.</p>}
        </>}
    </section>
}
