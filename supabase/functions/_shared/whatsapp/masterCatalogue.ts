import { emptyTemplateDraft, type TemplateBlueprint, type TemplateExample } from './templates.ts'

const example = (label: string, sample: string): TemplateExample => ({ label, sample })
const recipient = example('Recipient', 'Jamie')
const team = example('Team', 'Riverside Juniors')
const guardian = 'Verified adult participant or guardian for the affected activity.'
const payer = 'Verified adult payer or guardian for the referenced payment.'

function starter(key: string, title: string, purpose: string, eligibility: string, body: string,
    examples: TemplateExample[], quickReplies: string[] = []): TemplateBlueprint {
    return { key, title, eligibility, revision: 1,
        draft: { ...emptyTemplateDraft(), name: key, purpose, body, examples, quickReplies } }
}

// Preview only until the private-request button and provider copies are reviewed.
export const privatePaymentRequestPreview = starter(
    'private_payment_request_reminder', 'Payment reminder', 'Review an issued private payment request.', payer,
    'Hello, {{1}} has an outstanding payment of {{2}}, due {{3}}. Sign in to view the private payment request and check the current balance.',
    [example('Organisation','Example Sports Club'), example('Outstanding amount','£25.00'), example('Due date','5 January 2027')],
)

export const whatsAppWorkflowTemplates = {
    Registration: ['registration_application_received', 'registration_application_approved', 'registration_correction_requested', 'club_onboarding_update', 'guardian_portal_invitation'],
    Finance: ['club_payment_request', 'payment_due_reminder', 'club_dues_available', 'club_subscription_due', 'payment_receipt'],
    'Club activity': ['club_event_rsvp_invitation', 'fixture_time_changed', 'training_cancelled', 'training_session_invitation',
        'club_rsvp_reminder', 'rsvp_confirmation', 'club_attendance_update', 'club_trial_update', 'club_news_update'],
    Tournament: ['tournament_schedule_updated', 'fixture_time_changed', 'club_event_rsvp_invitation'],
} as const

export const masterWhatsAppCatalogue: readonly TemplateBlueprint[] = [
    starter('registration_application_received', 'Registration received', 'Acknowledge an application already submitted.',
        'Verified adult applicant or guardian for the submitted application.',
        'Hi {{1}}, {{2}} received your registration application. The club will review it and contact you about the next steps.',
        [recipient, example('Organisation', 'Riverside Sports Club')]),
    starter('registration_application_approved', 'Registration approved', 'Confirm the club approved an existing registration.',
        'Verified adult applicant or guardian for the approved registration.',
        'Hi {{1}}, {{2}} has approved your registration. Check your club portal for next steps.',
        [recipient, example('Organisation', 'Riverside Sports Club')]),
    starter('registration_correction_requested', 'Registration correction requested', 'Tell the applicant a private application correction is available.',
        'Verified adult applicant or guardian for the application requiring correction.',
        'Hi {{1}}, {{2}} has requested an update to your registration application. Follow the private correction instructions provided by your club.',
        [recipient, example('Organisation', 'Riverside Sports Club')]),
    starter('tournament_schedule_updated', 'Tournament schedule updated', 'Notify an entrant contact about a published schedule change.',
        'Authorised adult contact for the affected tournament entry.',
        'Hi {{1}}, the schedule for {{2}} has changed. Please check the published tournament schedule for the latest information.',
        [recipient, example('Tournament', 'Riverside Open')]),
    starter('club_event_rsvp_invitation', 'Event invitation with RSVP', 'Collect a verified guardian response for one invited participant.', guardian,
        'Please confirm availability for the {{1}} session on {{2}} at {{3}}. RSVP closes {{4}}. Please select your response below.',
        [team, example('Date and time', 'Tuesday 12 January at 18:30'), example('Venue', 'Birchmere Park'),
         example('RSVP deadline', 'Monday 11 January at 18:00')], ["I'm In", "I'm Out", 'Maybe']),
    starter('fixture_time_changed', 'Fixture time changed', 'Notify participants about an existing fixture reschedule.', guardian,
        'Hi {{1}}, the fixture for {{2}} has moved to {{3}} at {{4}}. Please check your club portal for details.',
        [recipient, team, example('New date and time', 'Saturday 9 January, 10:30'), example('Venue', 'Riverside Sports Ground')],
        ['Acknowledge', 'Need help']),
    starter('training_cancelled', 'Training cancelled', 'Cancel an existing training session.', guardian,
        'Hi {{1}}, the scheduled training session for {{2}} has been cancelled. Check your club portal for updates.', [recipient, team]),
    starter('rsvp_confirmation', 'Attendance confirmation', 'Confirm an attendance response already recorded.', guardian,
        'Hi {{1}}, your attendance response for {{2}} has been recorded. Thank you.',
        [recipient, example('Activity', 'Saturday practice')]),
    starter('payment_due_reminder', 'Payment reminder', 'Remind a payer about an existing club payment obligation.', payer,
        'Hi {{1}}, your club payment for {{2}} is due on {{3}}. Sign in to the secure club portal to review it.',
        [recipient, example('Payment description', 'January membership'), example('Due date', '15 January')]),
    starter('payment_receipt', 'Payment receipt', 'Confirm a completed club payment.', payer,
        'Hi {{1}}, we received your club payment for {{2}}. Your receipt is available in the secure club portal.',
        [recipient, example('Payment description', 'January membership')]),
    starter('club_onboarding_update', 'Club onboarding update', 'Give an adult the next step for a registration already started.',
        'Verified adult applicant or guardian for the existing registration.',
        'Hi {{1}}, your registration with {{2}} is ready for the next step. Sign in to the club portal to continue.',
        [recipient, example('Club', 'Riverside Sports Club')]),
    starter('guardian_portal_invitation', 'Guardian portal invitation', 'Invite a verified guardian to access an existing club registration.',
        'Verified adult guardian for the existing player registration.',
        'Hi {{1}}, {{2}} has made guardian access available for your existing registration. Sign in to the secure club portal to review your invitation.',
        [recipient, example('Club', 'Riverside Sports Club')]),
    starter('training_session_invitation', 'Training session invitation', 'Give registered participants details of assigned training.', guardian,
        'Hi {{1}}, training for {{2}} is scheduled for {{3}}. Please review the session and respond in the club portal.',
        [recipient, team, example('Date and time', 'Saturday 9 January, 10:30')]),
    starter('club_rsvp_reminder', 'RSVP reminder', 'Follow up on an outstanding response to an existing invitation.', guardian,
        'Hi {{1}}, your response for {{2}} is still outstanding. Please sign in to the club portal to update your availability.',
        [recipient, example('Activity', 'Saturday practice')]),
    starter('club_attendance_update', 'Attendance recorded', 'Notify an adult about an attendance record already entered.', guardian,
        'Hi {{1}}, the attendance record for {{2}} is available. Please sign in to the secure club portal to review it.',
        [recipient, example('Activity', 'Saturday practice')]),
    starter('club_payment_request', 'Payment request', 'Notify an adult payer about an existing payment request.', payer,
        'Hi {{1}}, your club has issued payment request {{2}}. Sign in to the secure club portal for the amount and payment options.',
        [recipient, example('Payment reference', 'CLUB-1042')]),
    starter('club_dues_available', 'Club dues available', 'Notify an eligible payer of dues already issued.', payer,
        'Hi {{1}}, your club dues for {{2}} are available to review. Sign in to view your private payment request.',
        [recipient, example('Dues period', 'January 2027')]),
    starter('club_subscription_due', 'Subscription due', 'Remind an eligible payer of a subscription already issued.', payer,
        'Hi {{1}}, your subscription for {{2}} is due on {{3}}. Sign in to review your private payment request.',
        [recipient, example('Subscription period', 'January 2027'), example('Due date', '15 January')]),
    starter('club_trial_update', 'Trial application update', 'Notify an adult about a trial application they already submitted.',
        'Verified adult applicant or guardian for the existing trial application.',
        'Hi {{1}}, there is an update to trial application {{2}}. Sign in to the secure club portal to review it.',
        [recipient, example('Trial reference', 'TRIAL-014')]),
    starter('support_case_update', 'Support case update', 'Update a request the recipient already raised.', 'Verified adult requester.',
        'Hi {{1}}, there is an update on your support request {{2}}. Sign in to view the update.',
        [recipient, example('Case reference', 'TEST-014')]),
    (() => {
        const item = starter('club_news_update', 'Club news update', 'Share optional club news.',
            'Adults with appropriate marketing consent.', 'Hi {{1}}, read the latest news from {{2}} in your club portal.',
            [recipient, example('Club', 'Riverside Sports Club')])
        return { ...item, draft: { ...item.draft, category: 'MARKETING' } }
    })(),
]
