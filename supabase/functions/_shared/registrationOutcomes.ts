import { renderClubEmail, type ClubEmailBranding } from './clubEmail.ts'
import { registrationConfirmation } from './registrationConfirmation.ts'
import { registrationCorrectionMessage, registrationCorrectionTemplate } from './registrationInvitation.ts'

export type RegistrationOutcome = 'submitted' | 'resubmitted' | 'enrolled' | 'rejected' | 'correction_requested'
export type RegistrationOutcomeJob = {
    id: string; event_id: string; submission_id: string; organisation_id: string; actor: string; occurred_at: string
    outcome: RegistrationOutcome; applicant_reason?: string | null; destination: string; recipient_name: string
    club: string; colour?: string | null; team: string; season: string; participant: string
    emailBranding?: ClubEmailBranding
}
export type OutcomeChannel = 'email' | 'whatsapp'

const notices = {
    submitted: ['Registration application received', 'The club has received your registration application and will review it. Keep your application reference and wait for the club’s decision before assuming registration is complete.'],
    resubmitted: ['Updated registration received', 'The club has received your updated application and will review it.'],
    enrolled: ['Registration successful', 'The registration has been approved and the player has been added to the Squad.'],
    rejected: ['Registration outcome', 'The club was unable to approve this registration.'],
} as const

export function outcomeTemplate(outcome: RegistrationOutcome) {
    if (outcome === 'correction_requested') return registrationCorrectionTemplate
    const prefix = outcome === 'rejected' ? 'Reason: {{4}}. Please contact the club if you have questions.'
        : outcome === 'enrolled' ? 'Player: {{4}}. Please contact the club if these details are incorrect.' : ''
    return {
        name: 'player_registration_' + outcome,
        language: 'en_GB',
        category: 'UTILITY',
        components: [{ type:'BODY',
            text: 'Hello {{1}}, this is an update from {{2}} about your registration for {{3}}. ' + notices[outcome][1] + (prefix ? ' ' + prefix : ''),
        }],
    } as const
}

export function outcomeContent(job: RegistrationOutcomeJob, correctionUrl?: string) {
    const branding = job.emailBranding ?? { name:job.club, primaryColour:job.colour }
    const application = {
        context:'PLAYER REGISTRATION · '+job.season,
        greeting:'Hello '+job.recipient_name+',',
        details:[{label:'Team',value:job.team},{label:'Season',value:job.season}],
    }
    if (job.outcome === 'correction_requested') {
        if (!correctionUrl) throw new Error('A secure correction link is required.')
        const notice = registrationCorrectionMessage({ ...job, url:correctionUrl })
        return { ...notice, html:renderClubEmail(branding,{
            ...application, heading:'Registration update requested',
            paragraphs:['The club has asked you to review your registration.'],
            action:{label:'Open private registration',url:correctionUrl},
            closing:'Follow the instructions in the secure portal to review and resubmit. Do not forward the link.',
        }), parameters:{ ...notice.whatsappParameters, 'body:3':job.team+' ('+job.season+')' } }
    }
    if (job.outcome === 'rejected' && !job.applicant_reason) throw new Error('An applicant-facing reason is required.')
    const title = notices[job.outcome][0]
    const text = [title, 'Hello ' + job.recipient_name + ',', notices[job.outcome][1],
        ...(job.outcome === 'rejected' ? ['Reason: ' + job.applicant_reason] : []),
        job.club + ' · ' + job.team + ' · ' + job.season, 'Club Administration', 'Powered by TournamentHQ'].join('\n\n')
    const enrolled = job.outcome === 'enrolled' ? registrationConfirmation({
        email:job.destination, guardian:job.recipient_name, participant:job.participant,
        club:job.club, colour:job.colour, team:job.team, season:job.season, reference:job.submission_id.slice(0,8),emailBranding:branding,
    }) : undefined
    const html = enrolled?.html ?? renderClubEmail(branding,{
        ...application,heading:title,paragraphs:[notices[job.outcome][1]],
        ...(job.outcome==='rejected' ? {
            decision:{label:'Reason for decision',value:job.applicant_reason!},
            closing:'If you have questions about this decision, please contact the club administration team.',
        } : {}),
    })
    return {
        subject: enrolled?.subject ?? title + ' — ' + job.club.replace(/[\r\n]/g,' '),
        text: enrolled?.text ?? text, html,
        parameters: { 'body:1':job.recipient_name, 'body:2':job.club, 'body:3':job.team + ' (' + job.season + ')',
            ...(job.outcome==='rejected' ? { 'body:4':job.applicant_reason! } : job.outcome==='enrolled' ? { 'body:4':job.participant } : {}) },
    }
}

export async function dispatchRegistrationOutcome(job: RegistrationOutcomeJob, channel: OutcomeChannel, operations: {
    providerBlock: (job: RegistrationOutcomeJob, channel: OutcomeChannel) => Promise<string | null>
    revalidate: (id: string) => Promise<boolean>
    prepareCorrection: (job: RegistrationOutcomeJob) => Promise<string | null>
    dispatch: (job: RegistrationOutcomeJob, content: ReturnType<typeof outcomeContent>) => Promise<void>
    finish: (id: string, state: 'blocked' | 'unconfirmed', detail: string) => Promise<void>
}) {
    let attempting = false
    try {
        const blocked = await operations.providerBlock(job,channel)
        if (blocked) return await operations.finish(job.id,'blocked',blocked)
        if (!await operations.revalidate(job.id)) {
            return await operations.finish(job.id,'blocked','Recipient verification or communication permission is required.')
        }
        const correctionUrl = job.outcome==='correction_requested' ? await operations.prepareCorrection(job) : undefined
        if (job.outcome==='correction_requested' && !correctionUrl) {
            return await operations.finish(job.id,'blocked','The secure correction link is unavailable. Review the application in Registrations.')
        }
        const content = outcomeContent(job,correctionUrl ?? undefined)
        attempting = true
        await operations.dispatch(job,content)
    } catch {
        await operations.finish(job.id,attempting ? 'unconfirmed' : 'blocked',attempting
            ? 'Dispatch could not be confirmed. Check Communications history before sending again.'
            : 'Unable to prepare the notification. Review the recipient and configuration before retrying.')
    }
}
