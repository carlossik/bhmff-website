# Support Centre release candidate

Local acceptance uses the TournamentHQ admin portal at http://127.0.0.1:4234/admin and the loopback-only synthetic Supabase instance. The approved Release A changes are already published and require no replay.

The scoped candidate combines the notification migration and portal changes with the Support Centre migration. Exclude the standalone preview and inbound webhook diagnostics from the release diff. Publish only after staging the scoped files and confirming a clean build, disposable database migration validation, notification RLS tests and approval requirements. No production operation has been performed.

Local evidence includes browser navigation from a support notification to its exact case, single and bulk read-state changes, the named audit timeline, sound preference toggling and Platform-to-BHMFF workspace navigation. A rollback-only database exercise verified redacted diagnostic fields, cross-organisation approval denial, immediate expiry enforcement and deduplicated expiry notifications. Expiry is enforced on every protected call. An authorised case-list refresh records expiry activity and publishes notifications. There is no background delivery guarantee when all Support Centre clients are closed.

Emergency access and private content access remain disabled. Details depend on fields actually collected by existing telemetry. Service health remains unavailable without an authoritative health feed. Desktop alerts still require browser permission and tournament-scoped support notifications remain outside this candidate.

## Separately approved inbound email acceptance

Keep the production inbound flag disabled until an authorised test window. Retain the existing test receiving address, restrict the pilot to one synthetic sender and use a freshly rotated hidden subject token. Confirm the dedicated Resend webhook is configured for email.received. During the authorised test, send one non-customer message to the existing test address, correlate the Resend event with the ingested record and verify its inbox conversation, unread count and direct navigation. Verify replay creates one inbound record and one notification per authorised administrator and that filtered traffic creates neither. Turn the pilot off and confirm HTTP 503. Keep DNS, mailbox routing, provider credentials and existing outbound webhooks unchanged.
