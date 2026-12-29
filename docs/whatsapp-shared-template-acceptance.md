# WhatsApp shared catalogue review

Production reference is 57acfce. Read-only Supabase evidence showed Communications v106 with JWT verification, WhatsApp webhook v59 and zero active WhatsApp cron jobs. No deployment, provider mutation, template submission or send was performed.

## Account readiness

| Account | Evidence | Current disposition |
| --- | --- | --- |
| Academy customer-owned Business App | A binding is recorded from 22 December 18:38 UTC. The current binding has a recorded successful permission check at 18:38:10 UTC on 22 December 2026. It has no local template rows. The earlier WABA still has seven historically approved rows and one pending row. | Meta WhatsApp Manager matched current WABA ending 5858 and sender ID ending 5994 to the production binding. The sender showed Connected, with no quality rating displayed. The current WABA showed zero active templates. The signed-in Meta operator had access to the current account but was denied access to historical WABA ending 5661. Live application token validity, scopes, expiry and webhook subscription remain unverified. |
| TournamentHQ-managed | Source already supports per-organisation encrypted Direct Meta bindings and a separate reserved platform sender. A Cloud API onboarding mode alone does not establish account ownership. | No managed binding or approval was verified for the Academy. Shared WABA authorisation, binding revision and shared-number inbound correlation are unresolved. The candidate keeps shared and reserved WABAs blocked in workspace template routes. |

## Candidate scope

The versioned library lives in the portable WhatsApp core. Existing current definitions are unchanged and the seven recovered starter definitions are draft options only. Meta inventory no longer treats malformed rows as a complete result. It returns exact or conflicting matches for a versioned starter in the requested account. Explicit template review can link a same-name, matching locale, category and component copy in APPROVED or PENDING state without submitting it to Meta; a pending copy remains ineligible. Alias adoption is still a separate review item. No bulk submit was added. Other account and reserved platform bindings fail closed in sendable inventory. The tenant Communications route no longer substitutes an environment sender for a missing configured binding. The separate platform communications function is unchanged.

## WA acceptance

### Integrated review on Navigation UX v2

The review branch is based on main `273ea022070d82a7974ad1bd29927bdbea6108ae`. The linked database reported 128 applied migrations through 125. The schema-only rehearsal preserves hosted definitions and uses local Auth, Storage and Realtime bootstrap objects. It excludes scheduler initialization and copies no customer rows. Migration 126 retains existing inbound media columns, stores Meta's provider timestamp separately from ingestion time and adds a WABA snapshot to new sent deliveries and new inbound records. Older records retain unknown attribution. A historical delivery without a matching recorded WABA cannot authorise a shared-number reply.

**Unassigned handling.** Leave unmatched, unquoted and ambiguous replies out of tenant and platform inboxes. Retain only the WABA, sender-number identifier, provider event ID, outcome and receipt time for restricted operational review. Never infer a tenant from the recipient telephone number or automatically replay an unassigned event. Proposed retention is 90 days to align with existing WhatsApp inbox retention. Before automating removal, reject signed events older than the retention window and verify the retry/duplicate policy. Keep cleanup unscheduled until retention and operator access are approved.

**Outbound assessment.** Dedicated managed and customer-owned sends use an explicit organisation binding. Template lookup requires a fresh approved Utility copy matching the bound WABA and language. Recipient consent, active guardian scope and existing activation checks remain in force. Shared inbound assignments do not confer outbound access. Shared outbound remains blocked pending an explicit authority model for organisation-to-shared-sender assignments, a review-bound template/version and recipient snapshot, worker revalidation, and a reviewed shared-number opt-out policy. Existing platform STOP still reaches the legacy preference writer. Tenant inbound has no pre-existing automatic STOP preference writer in the reviewed source. Unassigned shared STOP cannot safely change an individual tenant's preferences. Before enabling shared outbound, provide suppression that handles STOP without guessing a tenant. Keep the existing Finance private payment preview and payment permissions independent.

### Managed inbound review

Migration 126 starts with no shared sender assignments. A shared inbound text needs a quoted outbound provider message ID, the same configured WABA and sender number, the same recipient, one matching delivery, and an active assigned organisation. A bare reply is left unassigned even if only one tenant has previously messaged that phone. The audit stores the outcome and, for routed replies, the delivery reference. Unassigned receipts keep neither message text nor the sender telephone number. A duplicate webhook cannot change the first routing decision. Customer-owned inbound uses its dedicated phone and WABA and does not require a quote. The tenant inbox retains active membership and existing staff permission checks. A shared-enabled inbox displays received messages but exposes no reply controls.

Acceptance uses the real reviewed migration on a minimal disposable PGlite schema and the signed webhook handler with a mocked Supabase API. It does not verify live Meta delivery, shared sender provisioning, full-ledger compatibility or production inbox behaviour. Before release, verify the migration number and prerequisites against current main, agree retention for unassigned audit metadata, rehearse the combined ledger, verify Webhook and Communications on the same schema, and review explicit assignments. No change to Finance payment request code or live WhatsApp behaviour is part of this review.

Organisation connection loading now applies the same sender resolution guard as template inventory. It uses only the recorded managed or customer-owned binding and rejects a foreign, missing or reserved platform binding. This covers dedicated organisation bindings. Shared-number inbound correlation remains outside this increment. The catalogue now filters sample previews by Registration, Finance, Club activity and Tournament. Chromium passed at 390 and 1440 px using distinct mocked WABAs, and 27 focused Deno checks passed. These catalogue previews use fictional data; they do not establish live recipient eligibility or workflow dispatch.

The candidate now displays Meta credential expiry and the configured application's WABA subscription status. The diagnostics use GET requests and report unverified on malformed or incomplete inventory. Focused mock coverage verifies paginated discovery, the wrong app, and incomplete provider data. The existing production readiness action was not invoked. Registration acknowledgement, correction and tournament schedule definitions are available as shared drafts; workflow dispatch is unchanged.

| ID | Disposition |
| --- | --- |
| WA-01 | Partial. Redacted live local inventory and deployed versions verified. Meta UI confirmed the connected sender and empty current inventory. Application credential and webhook subscription remain unverified. |
| WA-02 | Partial. Existing per-organisation binding and fail-closed routing retained. Managed account assignment and shared WABA use not accepted. |
| WA-03 | Mocked pass. Same definition compared independently for two WABAs with approved and pending outcomes. |
| WA-04 | Mocked partial pass. Failed pagination and incomplete results rejected; no real Meta read. |
| WA-05 | Mocked partial pass. Exact content and category conflict covered. Compatibility for alternate names and all provider component types remains outstanding. |
| WA-06 | Existing explicit submission and durable revision claim preserved. Mocked provider contracts passed; no template submission performed. |
| WA-07 | Historical rows verified and preserved. Reconnect, binding revision and stale queue acceptance remain open. |
| WA-08 | Implemented as read-only draft views for both sender models in the existing Finance composer. The views use the same draft definition and authorized current request, with separate sender attribution. Live sender verification and approval remain open. |
| WA-09 | Mocked template eligibility pass for pending, rejected, stale, paused and changed category. Post-preview binding and recipient changes are not fully covered. |
| WA-10 | Focused browser pass for both read-only draft views. They show the authorized balance and due date and suppress an already pending claim. No provider calls, raw links, request issuance, sends or payment writes. Live approved URL-button binding and dispatch remain open. |
| WA-11 | Source reviewed. Registration outcome matching, verified RSVP rules and fixture variable resolution are existing contracts. No new workflow dispatch added. End-to-end integration not rerun. |
| WA-12 | Mocked inbox handler pass for both sender models, with cross-organisation and inactive-profile denial, invalid session rejection, and scoping of both inbox reads. No production access or sends exercised. |
| WA-13 | Open for end-to-end delivery and retry across both models. |
| WA-14 | Signed webhook mocks and disposable PostgreSQL passed quoted cross-organisation routing, duplicate denial, unassigned receipts, dedicated WABA routing, provider timestamps, media metadata and preservation of recorded WABA. Platform STOP handoff verified with a mocked webhook. Live delivery remains unverified. |
| WA-15 | Partial. Actual catalogue rendered at 1440 and 390 with separate synthetic WABA states. Full visual acceptance of all eight reference states, setup and both payment previews is outstanding. |
| WA-16 | Focused Deno tests, Chromium case and frontend build passed. No AdminPortal or navigation changes. Full suite and repository-wide diagnostic comparison were not rerun. |
| WA-17 | Review only. Migration 126 applied to the disposable schema-only baseline through 125. Apply the migration before the matching Communications and webhook changes in any separately approved rollout. No sender assignments, Meta mutations or deployment. |

Provider policy requires recipient opt-in and approved templates for business-initiated platform conversations. [WhatsApp Business Messaging Policy](https://whatsappbusiness.com/policy/).

The deployed customer readiness action can record a permission milestone after a successful check. It was not invoked for the read-only review. Application grants and subscription still require a verified GET-only diagnostic using the existing application credential. An operator session and a Connected sender do not establish either. Historical definitions remain available in the archive. If authorised access to the original WABA is restored, compare its live inventory to the archived definitions. Otherwise, prepare drafts from the archive for the current WABA, review each name, language, category and component layout, and submit only with separate approval. Approval on the historical WABA does not transfer.
