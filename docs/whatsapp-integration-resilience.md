# WhatsApp integration resilience and recovery

## Incident baseline

Academy FC's saved Coexistence connection is still bound to the original `fcfs` sender ending 8441. The verified permission milestone on 21 December 2026 at 06:55:12 UTC matches the saved connection. The owner reports that the sender is absent from freshly loaded Meta Business Settings, while the mobile app still operates and an older browser tab still shows it. Treat the Cloud API connection as unverified. Mobile-app operation and a cached tab do not establish current Cloud API access or ownership. The 2895 entries are separate assets.

Keep the existing account association, conversation history, eight template records and controlled-test restriction. Confirm the original sender in the owning Meta portfolio, including business account ownership, phone registration, app asset assignment and activity history. If the exact asset is available again, verify its original WABA and sender IDs with live resource reads before accepting reauthorisation. If it remains absent, use the Meta account activity history or support to trace the existing asset. Operational recovery does not require a replacement or registration attempt.

## Existing foundation and gaps

| Area | Reuse | Gap |
| --- | --- | --- |
| Connection | `organisation_whatsapp_connections` stores the tenant binding, encrypted credential, expiry, onboarding mode and activation. Existing live readiness checks inspect token, grants, tasks and account and sender health. | No scheduled connection-health state or complete lifecycle history. A valid credential can still lack access to the specific asset. |
| Scheduling and templates | `whatsapp-template-sync` already has authenticated scheduling, bounded claims and read-only template reconciliation. Template drafts, provider approval snapshots and review events are stored locally. | Template freshness and worker success do not establish connection health. Add evidence for actual completed refreshes, stale approvals, deferred checks and missed runs. |
| Operations and alerts | `platform_operations_events`, `get-platform-operations` and `admin_notifications` supply existing audit, platform access and tenant notification primitives. | Add transition-based incidents, an integration health view and actionable club-scoped alerts. |
| Inbound and delivery | The signed WhatsApp webhook, provider-event deduplication, delivery records and inbound reply records provide correlation evidence. Existing Calendar workers use bounded database claims. | Track callback liveness and outstanding accepted deliveries. Provider-event deduplication alone does not prevent duplicate outbound submissions. |

## Incremental delivery

1. Reuse the existing authenticated schedule and Supabase. Claim a bounded batch of due connections, spaced across clubs, with an exclusive lease and configurable request budget. Start with one routine check per connection per day, staggered, plus a rate-limited owner refresh. Back off transient failures with jitter and honour provider throttling. Avoid rapid retries for denied assets or invalid credentials. Pause the new checks independently of template reconciliation.
2. Check credential validity, expiry, app match, WhatsApp management and messaging scopes, granular WABA grant, effective tasks and membership of the stored sender in the stored WABA. Record account and sender checks separately from optional billing or SIP fields. Distinguish a definite denial, an unsupported or missing field, a timeout and an overdue check. Store the latest result and last successful check separately. Bind each result to the exact connection version so an in-flight check cannot update a reauthorised connection's status.
3. Record state transitions and evidence in the operations log, with incident open and recovery times and redacted provider diagnostics. Add a platform-only integration summary for affected tenants, last success, stale templates, callback health and incidents. Send deduplicated, actionable in-app alerts to authorised club staff. Tenant-facing views expose only their own approved summary. Keep credentials, raw provider payloads and complete telephone numbers out of logs and alerts.
4. Use the existing Postgres delivery and claim patterns for outbound deduplication. Reserve one durable intent per tenant, business operation, recipient and channel before contacting the provider. Separate accepted, definitely failed, unknown and terminal outcomes. Reconcile unknown attempts through the existing delivery and webhook records before any manual retry. Treat accepted messages awaiting callbacks as pending, and distinguish an idle sender from missing callbacks on known accepted messages. Prevent a delayed webhook from regressing a terminal status.
5. Reuse Communications for email fallback only when the organisation has explicitly enabled the eligible operation and verified email, consent, opt-outs and safeguarding pass. Reuse the logical delivery intent to prevent duplicate fallback, and exclude unknown WhatsApp outcomes until resolved. Preserve WhatsApp template definitions, provider IDs, language, revisions and review history throughout the incident. Require an exact original-asset match for reauthorisation, stage verification before replacing credential material, and keep controlled acceptance separate from general activation.

## Focused acceptance

Use synthetic provider responses for invalid and expired credentials, missing grants, inaccessible or mismatched assets, unsupported fields, throttling, stale checks, lease expiry and recovery. Check that one incident produces one alert per recipient, another club cannot read it, and a late check cannot update a changed connection. Exercise concurrent outbound claims, uncertain provider acceptance, duplicate and reordered callbacks, and authorised email fallback without sending live messages.

Start with monitoring and visibility. Release retry and fallback independently after their focused checks pass. The assessment changes no production configuration and introduces no new service, datastore or hosting costs. Academy registration, Finance and FCFS retain their own release gates.

The [Twilio assessment](twilio-whatsapp-assessment.md) evaluates a managed transport while keeping the existing Meta recovery and rollout gates.
