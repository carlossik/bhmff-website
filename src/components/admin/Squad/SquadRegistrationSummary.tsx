import { SquadPlayerIdentifier } from '../../common/PlayerIdentifier'
import { formatCurrency } from '../../../../supabase/functions/_shared/currency'
import { SquadParticipantSex } from './SquadParticipantSex'
import { clubFinanceService } from '../../../services/clubFinanceService'
import type { ClubFinanceLedger } from '../../../types/clubFinanceTypes'
import '../../../pages/public/registrationWizard.css'
import { useEffect, useRef, useState } from 'react'
import { Check, CircleCheck, FileCheck, Mail, Phone, UserRound, Users, X } from 'lucide-react'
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
    photoUrl?: string | null; playerId: string; seasonId: string; initialTab?: string; adult: boolean; onBack: () => void; onEdit: () => void; onManageGuardian: () => void
}
type Guardian = { contact_id: string; guardian_name: string; submitted_name: string; submission_id: string }
type LinkedGuardian = { contact_id: string; full_name: string; relationship: string | null; is_primary: boolean; email: string | null; phone: string | null; preference: string | null; contact_state: string; authority_recorded: boolean; review_reason: string | null }
type Session = { id: string; title: string; event_type: string; starts_at: string; ends_at: string; timezone: string; status: string; response: string | null; attendance: string | null }
type Candidate = { contact_id: string; display_name: string; owner_team: string }

export function SquadRegistrationSummary(props: ProfileProps) {
    const { organisationId, memberId } = props
    const [summary, setSummary] = useState<DigitalRegistration | null>(null)
    const [guardians, setGuardians] = useState<Guardian[]>([])
    const [tab, setTab] = useState(props.initialTab ?? 'Overview')
    const dialog = useRef<HTMLDialogElement>(null)
    useEffect(() => { dialog.current?.showModal() }, [])
    const [notice, setNotice] = useState('')
    const [correcting, setCorrecting] = useState<Guardian | null>(null)
    const [candidates, setCandidates] = useState<Candidate[]>([])
    const [target, setTarget] = useState('')
    const [reason, setReason] = useState('')
    const [confirmed, setConfirmed] = useState(false)
    const [busy, setBusy] = useState(false)
    const [linked,setLinked] = useState<LinkedGuardian[] | null>(null)
    const [guardianUnavailable,setGuardianUnavailable] = useState(false)
    const [sessions,setSessions] = useState<Session[] | null>(null)
    const [appearances,setAppearances] = useState<Record<string,{selection:string;appearance:string|null}>>({})
    const [ledger,setLedger] = useState<ClubFinanceLedger | null>(null)
    const [tabError,setTabError] = useState('')
    const [historyType,setHistoryType] = useState('')
    const [historyFrom,setHistoryFrom] = useState('')
    const [historyVisible,setHistoryVisible] = useState(false)

    async function loadGuardians() {
        const { data } = await supabase.rpc('get_staff_registration_guardian_association', { p_org:organisationId,p_member:memberId })
        setGuardians(data ?? [])
        const details = await supabase.rpc('get_squad_profile_guardians', { p_org:organisationId,p_member:memberId })
        setGuardianUnavailable(Boolean(details.error))
        setLinked(details.data ?? [])
    }

    useEffect(() => {
        void supabase.rpc('get_squad_digital_registration', { p_org:organisationId,p_member:memberId }).then(({ data, error }) => {
            setSummary(data)
            if (error) setNotice('Registration details are unavailable to your account.')
        })
        void loadGuardians()
    }, [organisationId,memberId])

    useEffect(() => {
        let active=true
        setTabError('')
        if (tab==='Attendance') {
            const args={p_org:organisationId,p_member:memberId}
            void Promise.all([
                supabase.rpc('get_squad_profile_sessions',args),
                supabase.rpc('get_squad_match_appearances',args),
            ]).then(([sessionsResult,appearancesResult])=>{
                if (!active) return
                if (sessionsResult.error) setTabError('Session history is unavailable.')
                else {
                    setSessions(sessionsResult.data ?? [])
                    setAppearances(Object.fromEntries((appearancesResult.data ?? []).map((row:{fixture_id:string;selection:string;appearance:string|null})=>[row.fixture_id,row])))
                    if(appearancesResult.error) setNotice('Recorded match appearances are unavailable.')
                }
            })
        }
        if (tab==='Finance') {
            void clubFinanceService.getMemberLedger(organisationId,props.playerId,props.seasonId).then(result=>{
                if (active) setLedger(result)
            },()=>{if(active) setTabError('Financial records are unavailable to your account.')})
        }
        return ()=>{active=false}
    },[tab,organisationId,memberId,props.playerId,props.seasonId])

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
    const registrationDate = summary?.approvedAt ? new Date(summary.approvedAt).toLocaleDateString('en-GB',{day:'numeric',month:'long',year:'numeric'}) : 'Not recorded'
    return <dialog ref={dialog} className="registration-squad-profile squad-profile-dialog" aria-labelledby="squad-profile-title"
        onCancel={event=>{event.preventDefault();props.onBack()}}>
        <header className="squad-profile-header">
            <div className="squad-profile-photo">
                {summary?.photoPath ? <PrivateRegistrationPhoto path={summary.photoPath} compact /> : props.photoUrl
                    ? <img src={props.photoUrl} alt="" /> : <UserRound size={28} aria-hidden="true" />}
            </div>
            <div>
                <h2 id="squad-profile-title">{props.name}</h2>
                <p>{props.club} · {props.ageGroup || props.team} · {props.season}</p>
                <p className={props.status==='Registered'?'squad-success':undefined}>
                    {props.status==='Registered' && <CircleCheck size={15} aria-hidden="true" />} {props.status}
                </p>
            </div>
            <button type="button" className="squad-profile-dismiss" aria-label="Close player profile" onClick={props.onBack}><X size={17} /></button>
        </header>
        <nav className="squad-profile-nav" aria-label="Player profile sections">
            {tabs.map(label=><button type="button" key={label} aria-pressed={tab===label} onClick={()=>setTab(label)}>{label}</button>)}
        </nav>
        <div className="squad-profile-body">
        {notice && <p role="status">{notice}</p>}
        {tab==='Overview' && <>
            <SquadParticipantSex organisationId={organisationId} memberId={memberId} />
            <SquadPlayerIdentifier key={memberId} organisationId={organisationId} memberId={memberId} field="block w-full rounded-lg border border-current/30 bg-transparent px-3 py-2" />
            <section className="squad-profile-card"><h3>Player information</h3>
                <dl>{[['Team',props.team],['Season',props.season],['Squad number',props.number ?? 'Not assigned'],
                    ['Position',props.position || 'Not assigned'],['Registration date',summary?.submittedAt ? new Date(summary.submittedAt).toLocaleDateString('en-GB') : 'Not recorded'],
                    ['Registration method',summary?'Online registration':'Manual or historical'],['Approval date',registrationDate],['Declaration',summary?.signatureName?'Signed':'No digital declaration recorded']].map(([label,value])=>
                    <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
            </section>
            {summary && <>
                <section className="squad-profile-card"><h3>Registration journey</h3>
                    <ol className="squad-registration-journey">{['Submitted','Reviewed','Approved','Enrolled'].map(stage=>
                        <li key={stage}><span><Check size={15} aria-hidden="true" /></span>{stage}<span className="sr-only"> completed</span></li>)}</ol>
                </section>
                <details className="squad-profile-card squad-declaration">
                    <summary><FileCheck size={17} aria-hidden="true" /> Signed registration declaration <span>View</span></summary>
                    <p>Declaration {summary.declarationVersion} signed by {summary.signatureName}</p>
                    <p>Submitted {new Date(summary.submittedAt).toLocaleDateString('en-GB')}</p>
                </details>
            </>}
            <section className="squad-profile-card">
                <RegistrationConfirmationStatus organisationId={organisationId} memberId={memberId} overview />
                {summary && <button type="button" className="squad-profile-link" aria-expanded={historyVisible} onClick={()=>setHistoryVisible(!historyVisible)}>View registration history ›</button>}
                {historyVisible && summary && <p>Submitted {new Date(summary.submittedAt).toLocaleString('en-GB')} · Approved {new Date(summary.approvedAt).toLocaleString('en-GB')}</p>}
                {!summary && <p>Manual and historical registrations may have no confirmation history.</p>}
            </section>
        </>}
        {tab==='Guardians' && <section className="squad-guardian-cards">
            <header><h3>Linked guardians</h3><span>{linked ? linked.length+' '+(linked.length===1?'guardian':'guardians') : ''}</span></header>
            {!linked && <p role="status">Loading linked guardians…</p>}
            {guardianUnavailable && <p role="status">Guardian information is unavailable to your account.</p>}
            {linked?.length===0 && !guardianUnavailable && <p>{props.adult ? 'Guardian not required for this participant.' : 'No guardian relationship recorded, or access is restricted.'}</p>}
            {linked?.map(person=>{
                const correction=guardians.find(guardian=>guardian.contact_id===person.contact_id)
                return <article className="squad-profile-card" key={person.contact_id}>
                    <header><span className="squad-avatar" aria-hidden="true">{person.full_name.split(/\s+/).slice(0,2).map(word=>word[0]).join('')}</span>
                        <div><h4>{person.full_name}</h4><p>{[person.relationship ? person.relationship.charAt(0).toUpperCase()+person.relationship.slice(1) : null, person.is_primary?'Primary guardian':'Additional guardian'].filter(Boolean).join(' · ')}</p></div>
                        {person.contact_state==='confirmed' && <CircleCheck className="squad-success" size={16} aria-hidden="true" />}
                    </header>
                    <div className="squad-guardian-contact">
                        <p><Mail size={14} aria-hidden="true" /> {person.email || 'Email not recorded'}</p>
                        <p><Phone size={14} aria-hidden="true" /> {person.phone || 'Telephone not recorded'}</p>
                        <p>Preferred channel: {person.preference==='email'?'Email':person.preference==='whatsapp'?'WhatsApp':'No preference recorded'}</p>
                        <p className={person.contact_state==='confirmed'?'squad-success':'squad-attention'}>{person.contact_state==='confirmed'?'Contact confirmed':person.review_reason} · {person.authority_recorded?'Authorised to respond':'Authority not recorded'}</p>
                        {correction && correction.guardian_name.trim().toLowerCase()!==correction.submitted_name.trim().toLowerCase() &&
                            <p className="squad-attention">Application submitted by {correction.submitted_name}. Review this relationship before sending correspondence.</p>}
                        {correction && <button className="squad-profile-link" type="button" onClick={()=>void openCorrection(correction)}>Correct this player’s guardian</button>}
                    </div>
                </article>
            })}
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
        </section>}
        {tab==='Safeguarding' && <div className="space-y-3">
            <details className="squad-profile-card"><summary>Residential address</summary><SquadResidentialAddresses organisationId={organisationId} memberId={memberId} /></details>
            {summary?.publicSubmissionId ? <PublicRegistrationReview organisationId={organisationId} submissionId={summary.publicSubmissionId} profile /> : <p>No digital emergency contacts, medical declaration or media permissions are available. Check the club’s safeguarding records.</p>}
            <details className="squad-profile-card"><summary>Signed registration declarations</summary>{summary?.signatureName ? <p>{summary.declarationVersion} signed by {summary.signatureName}</p> : <p>No signed digital declaration recorded.</p>}</details>
        </div>}
        {tabError && <p role="status">{tabError}</p>}
        {tab==='Attendance' && !tabError && <section className="squad-profile-card">
            <h3>Session history</h3>
            {!sessions && <p>Loading session history…</p>}
            {sessions && <>
                <dl>{['present','absent','late','excused'].map(status=><div key={status}><dt className="capitalize">{status}</dt>
                    <dd>{sessions.filter(item=>item.status!=='cancelled' && new Date(item.ends_at).getTime()<=Date.now() && item.attendance===status).length}</dd></div>)}</dl>
                <div className="my-3 flex flex-wrap gap-3"><label>Session type <select value={historyType} onChange={event=>setHistoryType(event.target.value)}>
                    <option value="">All sessions</option>{[...new Set(sessions.map(item=>item.event_type))].map(type=><option key={type} value={type}>{type.replaceAll('_',' ')}</option>)}
                </select></label><label>From <input type="date" value={historyFrom} onChange={event=>setHistoryFrom(event.target.value)} /></label></div>
                {sessions.filter(item=>(!historyType || item.event_type===historyType) && (!historyFrom || item.starts_at.slice(0,10)>=historyFrom)).map(item=>{
                    const match=appearances[item.id]
                    const completed=item.status==='played' || new Date(item.ends_at).getTime()<=Date.now()
                    return <article className="squad-profile-row" key={item.id}><strong>{item.title}</strong>
                        <p>{new Date(item.starts_at).toLocaleString('en-GB',{timeZone:item.timezone})} · {item.event_type.replaceAll('_',' ')} · {item.status==='cancelled'?'Cancelled':completed?'Completed':new Date(item.starts_at).getTime()<=Date.now()?'In progress':'Upcoming'}</p>
                        <p>RSVP: {item.response==='yes'?'Available':item.response==='no'?'Unavailable':item.response==='maybe'?'Maybe':'No response'} · Attendance: {!completed || item.status==='cancelled' ? 'Not applicable' : item.attendance && item.attendance!=='unknown' ? item.attendance : 'Not recorded'}</p>
                        {match && <p>Team selection: {match.selection==='starter'?'Starter':'Substitute'}</p>}
                        {match?.appearance && <p>Match appearance: {match.appearance==='played'?'Played':match.appearance==='unused_substitute'?'Unused substitute':'Recorded absent'}</p>}
                    </article>
                })}
                {sessions.length===0 && <p>No sessions recorded for this team and season.</p>}
            </>}
        </section>}
        {tab==='Finance' && !tabError && <SquadProfileFinance ledger={ledger} />}
        </div>
        {tab==='Guardians' && <button type="button" className="squad-guardian-manage" onClick={props.onManageGuardian}><Users size={16} aria-hidden="true" /> Manage parents / guardians</button>}
        <footer className="squad-profile-footer"><button type="button" onClick={props.onBack}>Close</button><button type="button" className={primary} onClick={props.onEdit}>Edit player</button></footer>
    </dialog>
}

function SquadProfileFinance({ledger}:{ledger:ClubFinanceLedger | null}) {
    if (!ledger) return <p role="status">Loading player finances…</p>
    const format=(amount:number,currency=ledger.summary.currency)=>formatCurrency(amount,currency)
    const totals=ledger.summary
    const outstanding=(charge:Record<string,unknown>)=>Math.max(0,Number(charge.amount_due)-Number(charge.amount_paid)-Number(charge.waived_amount))
    const today=new Date().toISOString().slice(0,10)
    const overdue=totals.mixedCurrency ? 0 : ledger.charges.filter(charge=>typeof charge.due_date==='string' && charge.due_date<today && !['cancelled','refunded','waived'].includes(String(charge.payment_status)))
        .reduce((sum,charge)=>sum+outstanding(charge),0)
    return <section className="squad-profile-card"><h3>Player finances</h3>
        {ledger.charges.length===0 ? <p>No payment commitments recorded for this season.</p> : <>
            {totals.mixedCurrency ? <p>Balances are shown separately for each currency.</p> : <dl>{[['Total charged',totals.totalDue],['Paid',totals.totalPaid],['Outstanding',totals.outstanding],['Overdue',overdue]].map(([label,amount])=>
                <div key={label}><dt>{label}</dt><dd>{format(Number(amount))}</dd></div>)}</dl>}
            <h4 className="mt-4 font-semibold">Payment commitments</h4>
            {ledger.charges.map(charge=>{
                const currency=String(charge.currency ?? totals.currency)
                const status=String(charge.payment_status)
                const balance=outstanding(charge)
                const overdue=typeof charge.due_date==='string' && charge.due_date<today && balance>0 && !['cancelled','refunded','waived'].includes(status)
                return <article className="squad-profile-row" key={String(charge.id)}><strong>{String(charge.description ?? charge.charge_type).replaceAll('_',' ')}</strong>
                    <p>{format(Number(charge.amount_due),currency)} · Paid {format(Number(charge.amount_paid),currency)} · Outstanding {format(balance,currency)}</p>
                    <p>Due {String(charge.due_date ?? 'date not set')} · <span className="capitalize">{status.replaceAll('_',' ')}{overdue && status!=='overdue'?' · Overdue':''}</span></p>
                </article>
            })}
            <details className="mt-4"><summary>View full payment history</summary>{ledger.ledger.map((entry,index)=>
                <p key={index}>{new Date(entry.date).toLocaleDateString('en-GB')} · {entry.description} · {format(entry.debit-entry.credit,entry.currency)}</p>)}</details>
        </>}
    </section>
}
