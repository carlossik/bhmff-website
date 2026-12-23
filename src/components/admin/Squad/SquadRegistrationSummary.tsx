import '../../../pages/public/registrationWizard.css'
import { useEffect, useState } from 'react'
import { ArrowLeft, Pencil, UserRound } from 'lucide-react'
import { PublicRegistrationReview } from '../Registrations/PublicRegistrationReview'
import { RegistrationConfirmationStatus } from '../Registrations/RegistrationConfirmationStatus'
import { supabase } from '../../../lib/supabaseClient'
import { SquadResidentialAddresses } from './SquadResidentialAddresses'
import { PrivateRegistrationPhoto } from '../Registrations/PrivateRegistrationPhoto'

type DigitalRegistration = {
    photoPath: string | null; declarationVersion: string; publicSubmissionId: string | null
    signatureName: string; submittedAt: string; approvedAt: string
}
type ProfileProps = {
    organisationId: string; memberId: string; name: string; club: string; team: string; season: string
    ageGroup?: string | null; status: string; number?: number | null; position?: string | null
    fee: number; feeStatus: string; guardianName?: string | null; onBack: () => void; onEdit: () => void; onManageGuardian: () => void
}
type Guardian = { contact_id: string; guardian_name: string; submitted_name: string; submission_id: string }
type Candidate = { contact_id: string; display_name: string; owner_team: string }

export function SquadRegistrationSummary(props: ProfileProps) {
    const { organisationId, memberId } = props
    const [summary, setSummary] = useState<DigitalRegistration | null>(null)
    const [guardians, setGuardians] = useState<Guardian[]>([])
    const [tab, setTab] = useState('Overview')
    const [notice, setNotice] = useState('')
    const [correcting, setCorrecting] = useState<Guardian | null>(null)
    const [candidates, setCandidates] = useState<Candidate[]>([])
    const [target, setTarget] = useState('')
    const [reason, setReason] = useState('')
    const [confirmed, setConfirmed] = useState(false)
    const [busy, setBusy] = useState(false)
    const [attendance,setAttendance] = useState<{ attendance: string }[] | null>(null)

    async function loadGuardians() {
        const { data } = await supabase.rpc('get_staff_registration_guardian_association', { p_org:organisationId,p_member:memberId })
        setGuardians(data ?? [])
    }

    useEffect(() => {
        void supabase.rpc('get_squad_digital_registration', { p_org:organisationId,p_member:memberId }).then(({ data, error }) => {
            setSummary(data)
            if (error) setNotice('Registration details are unavailable to your account.')
        })
        void loadGuardians()
    }, [organisationId,memberId])

    useEffect(() => {
        if (tab!=='Attendance') return
        let active=true
        void supabase.from('club_calendar_attendance').select('attendance').eq('squad_member_id',memberId).then(({data,error})=>{
            if(active) setAttendance(error?null:data??[])
        })
        return ()=>{active=false}
    },[tab,memberId])

    async function openCorrection(guardian: Guardian) {
        setCorrecting(guardian)
        setTarget('')
        setReason('')
        setConfirmed(false)
        setNotice('')
        const { data, error } = await supabase.rpc('staff_registration_guardian_options', {
            p_org:organisationId,p_submission:guardian.submission_id,
        })
        setCandidates(data ?? [])
        if (error) setNotice('Matching contacts could not be loaded.')
    }

    async function correctGuardian() {
        if (!correcting || !target || !reason.trim() || !confirmed || busy) return
        setBusy(true)
        setNotice('')
        try {
            const { error } = await supabase.rpc('correct_registered_guardian', {
                p_org:organisationId,p_member:memberId,p_previous:correcting.contact_id,
                p_next:target==='separate'?null:target,p_reason:reason.trim(),p_confirmed:true,
            })
            if (error) { setNotice(error.message); return }
            await loadGuardians()
            setCorrecting(null)
            setNotice('Guardian relationship corrected for this player.')
        } finally { setBusy(false) }
    }

    const card = 'space-y-3 rounded-xl border border-white/10 bg-[var(--profile-card)] p-4'
    const primary = 'rounded-lg bg-[var(--profile-accent)] px-4 py-2 font-semibold text-[var(--profile-on-accent)] disabled:opacity-50'
    const tabs = ['Overview','Guardians','Safeguarding','Finance','Attendance'] as const
    return <section className="registration-squad-profile space-y-5 rounded-2xl border border-[var(--profile-border)] bg-[var(--profile-page)] p-4 text-[var(--profile-text)] sm:p-6" aria-label="Player profile">
        <button type="button" className="flex items-center gap-2 text-[var(--profile-accent)]" onClick={props.onBack}><ArrowLeft size={16} /> Back to Squad</button>
        <header className="flex flex-wrap items-center gap-4">
            {summary?.photoPath ? <PrivateRegistrationPhoto path={summary.photoPath} /> : <span className="grid h-16 w-16 shrink-0 place-items-center rounded-full bg-[#263b2b] text-[var(--profile-accent)]"><UserRound /></span>}
            <div className="min-w-0 flex-1 space-y-1">
                <h2 className="text-xl font-bold">{props.name}</h2>
                <p className="text-[var(--profile-muted)]">{props.club} · {props.team}</p>
                <p className={props.status === 'Registered' ? 'text-[var(--profile-success)]' : 'text-[var(--profile-muted)]'}>{props.status}</p>
            </div>
            <button type="button" className={primary+' inline-flex items-center gap-2'} onClick={props.onEdit}><Pencil size={15} /> Edit player</button>
        </header>
        <dl className="grid gap-2 sm:grid-cols-3">
            {[['Season',props.season],['Age group',props.ageGroup || 'Not assigned'],['Registration', summary ? 'Approved' : props.status]].map(([label,value]) =>
                <div className={card} key={label}><dt className="text-sm text-[var(--profile-muted)]">{label}</dt><dd className="font-semibold">{value}</dd></div>)}
        </dl>
        <nav className="flex flex-wrap gap-4 border-b border-[var(--profile-border)]" aria-label="Player profile sections">
            {tabs.map(label => <button type="button" key={label} aria-current={tab===label?'page':undefined}
                className={'border-b-2 px-1 pb-2 ' + (tab===label?'border-[var(--profile-accent)] text-[var(--profile-accent)]':'border-transparent text-[var(--profile-muted)]')}
                onClick={()=>setTab(label)}>{label}</button>)}
        </nav>
        {notice && <p role="status">{notice}</p>}
        {tab==='Overview' && <div className="grid gap-3 sm:grid-cols-2">
            <div className={card}><h3 className="font-bold">Personal details</h3><p>{props.name}</p>
                <p className="text-[var(--profile-muted)]">{props.position || 'Position not assigned'}{props.number == null ? '' : ' · Squad number '+props.number}</p></div>
            <button type="button" className={card+' text-left'} onClick={()=>setTab('Guardians')}><strong>Parent / guardian</strong><p className="text-[var(--profile-muted)]">{guardians[0]?.guardian_name || props.guardianName || 'Guardian relationships'}</p></button>
            <button type="button" className={card+' text-left'} onClick={()=>setTab('Safeguarding')}><strong>Emergency contacts</strong><p className="text-[var(--profile-muted)]">Contacts and residential details</p></button>
            <button type="button" className={card+' text-left'} onClick={()=>setTab('Safeguarding')}><strong>Medical information</strong><p className="text-[var(--profile-muted)]">Restricted safeguarding information</p></button>
            <div className={card}><h3 className="font-bold">Registration documents</h3>
                {summary ? <><p>Declaration {summary.declarationVersion} signed by {summary.signatureName}</p>
                    <p className="text-[var(--profile-muted)]">Submitted {new Date(summary.submittedAt).toLocaleDateString()} · Approved {new Date(summary.approvedAt).toLocaleDateString()}</p></>
                    : <p className="text-[var(--profile-muted)]">No approved digital declaration recorded.</p>}</div>
            <button type="button" className={card+' text-left'} onClick={()=>setTab('Safeguarding')}><strong>Media permissions</strong><p className="text-[var(--profile-muted)]">Consent preferences and withdrawal history</p></button>
            <div className={card+' sm:col-span-2'}><RegistrationConfirmationStatus organisationId={organisationId} memberId={memberId} /></div>
        </div>}
        {tab==='Guardians' && <div className={card}>
            <h3 className="font-bold">Parent / guardian</h3>
            {guardians.map((guardian,index)=><div key={guardian.contact_id} className="space-y-2 border-b border-[var(--profile-border)] pb-3">
                <p><strong>{guardian.guardian_name}</strong> {index===0?' · Primary or first recorded':' · Additional'}</p>
                {guardian.guardian_name.trim().toLowerCase()!==guardian.submitted_name.trim().toLowerCase() &&
                    <p className="text-[#fcd34d]">Application submitted by {guardian.submitted_name}. Review this relationship before sending any correspondence.</p>}
                <button className="font-semibold text-[var(--profile-accent)]" type="button" onClick={()=>void openCorrection(guardian)}>Correct this player’s guardian</button>
            </div>)}
            {correcting && <div className="space-y-3 rounded-lg bg-[var(--profile-card)] p-3">
                <p>Replace {correcting.guardian_name} for this player only. Other children’s relationships and shared contact details will stay intact.</p>
                <label className="block">Replacement guardian<select className="ml-2 rounded-lg bg-[var(--profile-card)] p-2" value={target} onChange={event=>setTarget(event.target.value)}>
                    <option value="">Choose a resolution</option><option value="separate">Create separate guardian from application</option>
                    {candidates.filter(item=>item.contact_id!==correcting.contact_id).map(item=><option key={item.contact_id} value={item.contact_id}>{item.display_name} · {item.owner_team}</option>)}
                </select></label>
                <label className="block">Reason<textarea className="mt-1 block w-full rounded-lg border border-[var(--profile-border)] bg-[var(--profile-page)] p-2" maxLength={500} value={reason} onChange={event=>setReason(event.target.value)} /></label>
                <label className="flex gap-2"><input type="checkbox" checked={confirmed} onChange={event=>setConfirmed(event.target.checked)} /> I confirmed this guardian’s identity and authority.</label>
                <button type="button" className={primary} disabled={busy||!target||!reason.trim()||!confirmed} onClick={()=>void correctGuardian()}>Save guardian correction</button>
            </div>}
            <button type="button" className={primary} onClick={props.onManageGuardian}>Manage Parent / Guardian</button>
        </div>}
        {tab==='Safeguarding' && <div className="space-y-3">
            <SquadResidentialAddresses organisationId={organisationId} memberId={memberId} />
            {summary?.publicSubmissionId && <PublicRegistrationReview organisationId={organisationId} submissionId={summary.publicSubmissionId} />}
        </div>}
        {tab==='Attendance' && <div className={card}><h3 className="font-bold">Recorded attendance</h3>
            {!attendance?.length ? <p className="text-[var(--profile-muted)]">No attendance records are available.</p> :
                <dl className="grid gap-2 sm:grid-cols-4">
                    {['present','absent','late','excused'].map(status=><div key={status}><dt className="capitalize">{status}</dt>
                        <dd className="font-bold">{attendance.filter(item=>item.attendance===status).length}</dd></div>)}
                </dl>}
        </div>}
        {tab==='Finance' && <div className={card}><h3 className="font-bold">Signing-on fee</h3><p>£{props.fee.toFixed(2)} · {props.feeStatus}</p></div>}
    </section>
}
