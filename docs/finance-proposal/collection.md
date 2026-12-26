# Payment destinations, collection and safeguarding

Proposal only. No new database migration, API, composer, live connection or activation. A club can operate entirely with manual collection or its own payment provider. The club receives the funds. TournamentHQ stores the obligation, permitted destination, evidence and accounting outcome.

## One obligation, three collection routes

| Route | What the member sees | What can establish receipt |
|---|---|---|
| Club bank or external provider | Verified provider name and host, reference, amount and an explicit continue action | Authorised independent statement verification by default. Provider evidence only after a separately tested integration. |
| Optional Stripe Connect | Club-specific checkout only after club ownership and account capabilities are established | Verified account-scoped final payment evidence matched to amount, currency, request and provider transaction. Test mode first. Keep SaaS billing separate. |
| Bank transfer or cash | Club instructions and a private way to report amount, date, method and reference | An authorised staff member verifies independent evidence and uses existing recording or claim review. Never credit the same receipt twice. |

Navigation, opening a message, a redirect, a return URL, a screenshot, a provider logo and a member declaration are never settlement. A link can be valid for collection and still require manual reconciliation.

## Proposed records

Reuse organisations, memberships, club_finance_access, team/season and guardian resolution, club_player_charges, club_manual_claims, club_finance_payments, allocations, audit, receipt storage and the existing Communications delivery history. The following are logical additions to review, not a second ledger.

| Record | Information and invariants |
|---|---|
| Destination | Club, stable ID, display name, provider, category, optional team, currency, lifecycle, current approved version, default scope and optimistic revision. Composite ownership keys on every relationship. At most one active default per matching club, currency and scope. |
| Destination version | Immutable version, provider account alias, protected canonical HTTPS URL, display host, URL digest, fixed minor-unit amount or verified variable mode, reuse limit, capability evidence, instructions, effective and expiry times, creator, independent reviewer, reason and decision time. Never store credentials or card data. Redact full URLs in logs, exports and staff lists. |
| Request issue | Club, charge, batch ID, unique opaque payment reference per obligation, issue sequence, snapshot of currency, amount, description, due date, instructions, approved destination version, permitted recipient binding, issue time and supersession reason. Unique idempotency key per club and issue. Reissue preserves the obligation reference and retires former access. |
| Delivery association | Link each Communications delivery to issue, authorised recipient and channel. Store the audited rendered version under existing access controls, without reusable bearer secrets. Recheck eligibility immediately before each send. |
| Verification evidence, later | Club, provider and account, event and transaction IDs, verified event type and time, amount and currency, request, outcome, existing payment ID and reversal linkage. Separate unique event and transaction keys prevent repeated events or two notifications for one payment producing a second credit. |

## Destination selection and substitution controls

1. A current club administrator or authorised full Finance role proposes a destination. Team managers retain assigned-team operations only. Committee viewing, platform support or a directory title never authorise payment configuration. Recheck active profile, membership, Finance grant and club status for every operation in Edge and the database. Stop on tenant mismatch even if both IDs exist.
2. Parse and normalise with a standard URL parser. Require HTTPS, a provider-approved exact public origin and permitted path format. Reject embedded credentials, URL shorteners, nonstandard ports, deceptive hosts, local addresses, unapproved redirects, ambiguous encodings and unexpected query parameters. Never fetch arbitrary submitted URLs for previews. Verify the merchant or club account separately using trusted evidence. Domain validation alone cannot prove ownership.
3. Require recent authentication and a different authorised reviewer before activating or replacing a destination. Present old and new provider, host, account alias and scope together. Keep prior versions immutable. Allow immediate suspension by an authorised administrator with a reason. Prevent an editor approving their own change. A club lacking a second verifier can continue manual collection pending policy approval.
4. Select only active, approved, unexpired, compatible versions in this club and currency. Prefer team plus category, then team default, then club category, then club default. Require exact outstanding amount for a fixed link. Use variable, prefilled, reusable or one-use behaviour only with verified provider support. Reserve single-use links atomically. Stop for review on ambiguity, exhausted capacity, mismatched amount or unknown capability. Never silently substitute an unrelated account.
5. Freeze the choice on issue. A replacement does not redirect an old request to a new payee. Expired, retired, suspended or incompatible links fail closed. Offer manual instructions or an explicit, audited reissue. Log who changed or approved what, when and why, including failed attempts and prior version references.

## Private request journey

Finance creates unpaid charges using the existing service and supplies a request identifier to the unified Communications Centre. Render one private message per eligible recipient using the shared club branding resolver. An adult may receive their own request. A child or uncertain age follows verified guardian rules. No valid recipient means no dispatch. Never expose names, balances or links in group sharing, public pages or message previews to unrelated guardians.

The email preview assumes an authorised recipient and uses synthetic details. Minimise content under the club's approved privacy settings. Prefer an account alias and neutral subject for sensitive cases. Provide an accessible plain-text route and expiry instructions. The portal requires authenticated access or a short-lived, recipient-bound verified handoff. Recheck relationship, revocation, tenant, player, charge and current balance on each view and continue action. A forwarded link cannot grant access. Keep secrets out of analytics, logs and referrers. Future WhatsApp delivery uses the same request with approved templates and opt-in checks under Communications ownership.

Display the club, destination, amount, currency and reference before leaving the portal. Resolve by internal issue ID only. Never accept an outbound destination from client parameters. Suppress the Pay action after settlement, cancellation or waiver. After a partial payment, disable an incompatible fixed link and require a safe reissue. Reminder generation must re-read status, deduplicate by issue and recipient, pause pending verification and exclude settled or revoked cases.

## State and accounting

Keep delivery, verification and balance as separate dimensions. Derive the display state rather than writing competing paid flags.

| Display | Condition and effect |
|---|---|
| Payment requested | Charge and request issue created. No receipt. |
| Awaiting payment | Issued and still unpaid. Delivery failures stay visible to staff. |
| Payment reported | A payer declaration was received. Balance unchanged. |
| Awaiting verification | The report is queued for independent verification. Record reviewer and reason on rejection and return to the outstanding state. |
| Partially paid | Verified net allocations reduce but do not clear the debt. Show the residual amount. |
| Paid | Existing reconciled ledger shows zero due from verified receipts. |
| Overdue | Positive balance after the club-local due date. Retain partial or pending indicators. |
| Cancelled or waived | A cancelled issue does not erase a debt. Only an authorised waiver or charge adjustment changes the obligation. Keep history and reasons. |

Use the existing charge balance calculation including legacy paid amounts, eligible allocations, refunds and waivers. Validate currency and precision before any write. Lock the charge and relevant payment in a consistent transaction, re-read balances and reject stale, duplicate, cross-club or excess allocation attempts. Keep the manual request key across retries. A second reviewer cannot settle an already decided claim. Separate payer reports from independently observed receipts. Never treat an unverified claim as a staff-confirmed payment.

**Automatic reconciliation remains a separate assessment.** Verify account ownership and environment, supported currencies, finality semantics, signed events, replay windows, key rotation, refunds, disputes, retries and out-of-order events in an authorised sandbox. Reject invalid or stale evidence. Match the verified transaction to one club, provider account, reference, amount and currency. Hold missing references, overpayments, duplicates against manual records and ambiguous cases for human review. Record a payment and allocation in one idempotent transaction. Process refunds as linked reversals. Preserve audit evidence. If any capability cannot be established, leave that provider on manual verification.
