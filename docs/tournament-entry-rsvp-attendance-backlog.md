# Tournament entry compliance, interactive RSVP and attendance backlog

## Tournament entry and compliance

TournamentHQ already manages competitions and competition teams through Competition Management. Club Registrations supplies signed declarations, verified or staff-confirmed guardian relationships, consent history, private files, and reviewed squad records. Club Finance supplies scoped charges and payment status. These are reusable building blocks. The reviewed paths do not implement a tournament-specific entry and compliance lifecycle that connects them.

1. Define event requirements and versioned declarations for individual and team entry, including deadlines, eligibility, allowed squad amendments and required evidence. Keep club registration and external-event consent distinct.
2. Add authorised club roster selection and expiring external entry links. Show coaches which requirements are met or outstanding, following the supplied player checklist. Reuse evidence only where purpose and access allow. Collect missing declarations, guardian consent, media choices and coach signature as separate records.
3. Add organiser counts and per-team progress using the supplied dashboard structure. Support correction, approval and rejection, preserve review history, and integrate approved participants into existing competition teams and fixtures. Keep organiser access to the minimum scoped evidence. Do not expose private addresses, medical history or guardian profiles through organiser views.
4. Integrate existing Finance charges and communication preferences for entry fees and reminders. Validate tenant boundaries, duplicate submissions, amendments after approval, event-specific consent and external links with synthetic data before release.

## Interactive WhatsApp RSVP

Club Calendar already has a coach RSVP dashboard, Yes/No/Maybe canonical state, invitation tokens, response deadlines, participant selection, reminders and separate attendance. The current first-response policy allows an audited staff override. The reminder worker selects the club connection and an approved template and passes a response URL. The Meta webhook routes text replies and delivery events. Its message loop skips non-text messages, so in-chat template quick replies are not routed into canonical RSVP. Match fixtures have a separate availability path. A unified interactive path for matches and tournament invitations has not been established.

1. Verify the exact approved sender and Utility templates and capture synthetic fixtures for the actual callback shapes. Reuse the supplied invitation, reminder and coach-dashboard visuals. Keep the email link route available and preserve tenant-specific branding and consent.
2. Use the existing invitation and canonical writer to scope each button to one organisation, event, participant and authorised destination. Reuse signature validation and apply provider-message idempotency, the existing deadline and cancellation checks. Test siblings, stale and repeated events, explicit response-change policy and safe failure before enabling the adapter.
3. Route canonical availability and response source back to the existing coach dashboard. Reuse the reminder queue and suppress reminders after response. Integrate fixtures and tournament events through the same policy, while keeping availability, selection and attendance separate. Acknowledge only a committed response. Require separate authorisation for provider changes and live acceptance.

## Fixture attendance follow-up

Calendar attendance is explicit and stores per-session states. The Squad fixture row in migration 20261220005000 reads fixture RSVP and returns no actual attendance. Match Centre already reads fixture-scoped appearances from club_match_squad_members, including a played state distinct from selection. The attendance workstream should link these records by the authorised fixture and squad member, verify which appearance states are reliably populated, and display recorded play as a separate fact. Leave attendance unrecorded when a fixture has no explicit record. Selection, an unused substitute, and an unanswered RSVP must never become an absence. This follow-up does not block the Squad profile release.
