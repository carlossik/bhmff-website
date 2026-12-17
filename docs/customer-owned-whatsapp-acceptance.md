# Customer-owned WhatsApp release evidence

## Baseline and boundaries

The development branch builds on TournamentHQ production baseline `1bd403ef11d9430d601fa7ac710043c3e927bd43`. The design-pack HTML is a functional reference. React uses the existing green TournamentHQ theme with a reusable template interface. Earlier PR #16 is the narrower prototype and should stay draft while this release is reviewed.

| Boundary | Implementation |
| --- | --- |
| Portable core | `supabase/functions/_shared/whatsapp/` owns draft validation, live preview values, review state and eligibility, Embedded Signup event parsing, and construction of Meta template payloads. It has no TournamentHQ auth, club, storage, or billing imports. |
| Reusable browser module | `src/features/whatsapp/` uses an injected template service, starter catalogue, account label and controlled-test callbacks. A synthetic appointments host exercises the same UI and provider contract without TournamentHQ services. |
| TournamentHQ host | The existing communications function resolves the active profile, active workspace, organisation membership, connected phone and WABA. The host supplies the versioned sports starter pack, encrypted token, audit/notification path and existing WhatsApp sender. Platform administrators also need workspace administrator authority for customer template content. |
| Provider | Meta Embedded Signup still handles sign-in, account selection, authorisation and number verification. The browser never collects Meta passwords or OTPs. The existing server exchange checks its single-use, actor-bound session and verified assets. A Coexistence callback without a phone ID proceeds only when Meta returns exactly one eligible phone in that authorised account. |
| Persistence | Migration `20261217000200_whatsapp_workspace_templates.sql` adds service-only drafts, review events and controlled-send evidence. An atomic revision claim records the approving actor and draft hash. Signed status events invalidate caches and leave a deduplicated history. A WABA-scoped Graph read establishes the actual review state. Existing account mappings and activation state are retained. |

## Behaviour and acceptance

| Criteria | Evidence or remaining work |
| --- | --- |
| WA-01–02 | Mocked SDK callback tests cover trusted origins, Coexistence event shape and cancellation. Existing provider tests cover expired sessions, app identity, scopes, verified phone ownership, reserved platform sender and encrypted persistence. Live Meta authorisation, interruption and resumption still require the independent-number pilot. |
| WA-03–05 | A second-host Chromium fixture covers starter selection, sample validation and preview, saving a draft, confirmation, pending approval, and tenant-scoped provider payloads. The database test checks a single claim for a revision. Unconfirmed requests remain locked pending reconciliation. |
| WA-06–07 | Provider contracts, signed-envelope parsing and database tests exercise deduplication, stale observations and blocked non-approved states. The UI tests a rejected revision and history. Template reconciliation runs on request or while the dashboard is open. A live Meta status transition remains unverified. |
| WA-08–09 | The host resolves template access from the active workspace and its server-owned connection. Tests deny inactive and unauthorised actors, direct authenticated database access, foreign-workspace claims and reserved/shared WABA bindings. Managed Utility sends require current matching Graph approval and matching template content. TournamentHQ’s existing send path still applies consent and opt-outs. |
| WA-10–11 | The controlled panel is disabled until a test club and synthetic recipient are configured. It uses the existing delivery and notification path for exactly one claimed send per revision. The delivery and incoming test-message evidence must both exist before an authorised club administrator can activate a newly connected number. The real handset, delivery callback, inbound notification, reconnect and Meta-required account actions are pending live verification. |
| WA-12–14 | Chromium exercises keyboard entry, focus transfer and the mobile-width template flow on a separate synthetic host. The existing platform, communications and notification regressions are run in CI without sending provider messages. End-to-end Playwright coverage of all five live provider screens remains pending. |

The template editor starts with text headers and footers, positional examples, Utility and Marketing review categories, and up to three quick replies. The existing service-message composer uses current Utility approvals only. External templates are shown through a WABA-scoped inventory. Unsupported category-specific components and provider appeals are outside this release. An ambiguous or externally edited provider record stays unconfirmed until a matching authoritative record is found.

## Release and rollback

1. Keep the release in draft until the acceptance evidence and deployment scope have been reviewed. Confirm Meta Tech Provider and App Review access, Embedded Signup configuration, callback verification and template event subscriptions on the intended app. Provider signing secrets and account tokens stay in the configured secret store.
2. For an approved installation, apply the additive migration and deploy the exact Git revision of the admin frontend, `communications`, `whatsapp-webhook` and `platform-customer-communications` only if the separate Received feature is included. Preserve each function’s current JWT verification settings. Verify the deployed version, role enforcement and template routes before approving a live send.
3. A controlled live run requires the approved synthetic workspace and test phone secrets `THQ_WHATSAPP_TEST_ORGANISATION_ID` and `THQ_WHATSAPP_TEST_RECIPIENT_E164`. Connect the independently controlled WhatsApp Business number through Meta. Decline optional history sharing for the synthetic pilot. Submit one reviewed template under the customer WABA and verify the provider result. Once approved, authorise one send, verify the delivery and incoming notification, then review activation separately.
4. If rollback is needed, pause the controlled test and restore the previous frontend and affected function revisions. The additive tables can be retained for audit. Review any new WABA association and provider-side template state with the customer. A code rollback or local database reset leaves those Meta assets in place.
