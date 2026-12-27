# Finance consolidation and migration 120 review · 27 December 2026

**Decision: ready for integration review, not cleared for promotion.** This supplements [the accepted UAT evidence](finance-uat-20261227.md). The branch is codex/finance-uat-dec27. Main 9967e11d5f9c16a063caebb0c890708f65d44e4f is its merge base. The seven commits through c673a49 are linear, with no main-only commits. No merge or cherry-pick needed. The application tree is f5e73568999da6fd9cd070218c8d19076ff4d85f.

| Order | Dependency | Accepted evidence reused |
|---|---|---|
| b504d94 | Existing Finance links RPC | Empty route setup and refresh |
| 2339aac | Proposed 120 before expenses Edge code | Synthetic Auth, Storage, retrieval, preview audit, tenant and role denial, conflicting submissions |
| 3de5d8e | Matching expenses handler and preview RPC | Desktop/mobile capture inputs, preview, removal and association |
| 5fa3ad9 | Existing report services | Scoped totals, precision, current balances and CSV |
| f81cc99 | Test fixture only | Six proposed fields including a keyword category, ambiguity handling and human review |
| f5e7356 | Prior UI increments | Role and setup states, explicit new expense submission, Vite build |
| c673a49 | Evidence only | Existing handover |

Using the same installed compiler, configuration and dependency tree, an in-memory source comparison against exact main returned **42 TypeScript diagnostics on each side**, identical by path, offset, length, code and text. The earlier 50 output lines included continuation lines. No new diagnostic. Existing CI failures remain separate. No browser, OCR, CSV or comprehensive reruns.

## Final security closure after a49b1dd

**Integration review only. Production remains NO-GO.** This section supersedes the earlier candidate integrity hold below. Original read-only production observations are unchanged. No production write or migration was attempted.

- Registration ac545a38e1a1280621bca3fe3e09337c8edfb2da and Finance share 9967e11d5f9c16a063caebb0c890708f65d44e4f. Registration owns 117–119. Finance revises the still-unapplied 120 in place. No new version or shared composer change. Exclude 054, 059 and 114.
- Deploy only under separate approval. Verify the target is still pre-120 and that the existing service role can execute the Finance membership helper, read Storage metadata and write expenses. Use the complete revised 120 once, followed by its matching JWT-verified club-finance-expenses handler and the compatible frontend. Keep receipt writes paused across the cutover. Older handlers cannot set receipt_url. Never run old and new 120 sequentially.
- The Edge handler validates caller membership, reads through the caller's private Storage rights, checks type, size and club-scoped digest, then calls commit_validated_finance_receipt with the authenticated actor. Only service_role can execute it. No service credential or actor override is passed to the browser. Its invoker transaction supplies the actor to the existing audit triggers and rechecks full Finance access. A null creation payload means attach only. Explicit fields are used for creation. The database checks object existence and club prefix. Byte verification remains in the trusted handler.
- Direct receipt assignments, substitutions, removal, ID changes, tenant changes and attached expense deletion fail. The unique index serialises competing claims on one digest. Storage client update and delete restrictions now protect the entire bucket, including legacy and disputed evidence. A parent deletion cascading into an attached expense will also fail. Preserve the row and use the audited status workflow. No retention exception, cleanup or customer OCR was enabled.
- Rehearsal on disposable PostgreSQL 17.6 replaced four earlier local 120 definitions within the same transaction as the revised migration. Six existing synthetic attachments remained. Only the receipt mode of tests/security/rec-staff-auth.test.ts executed with real local Auth/PostgREST/Storage and the handler in process. It passed direct writes and unauthorised RPC denial, role and dual-club boundaries, missing/different objects, audited attachment, ordinary description/notes editing, deletion and replacement denial, signed retrieval, legacy object protection and duplicate races. Final snapshot: nine attached rows, nine matching actor audit histories, no wrong prefixes or missing files. Anonymous and authenticated roles lacked commit RPC, TRUNCATE and TRIGGER privileges. Previous browser, CSV and OCR evidence retained.
- If integration fails, keep ingestion paused and preserve the guard, index, audit and private evidence. Do not revert to the old policy expressions or remove the guard to support an earlier handler. Reconcile any unlinked file under the pending owner retention decision.

## Read-only production evidence (original checkpoint)

Linked project checked from 10:33 UTC. Separate read-only transactions, no DDL, synthetic probes, tokens, file downloads or personal data. This is a point-in-time metadata check, not a migration rehearsal.

- 120 ledger entries through 20261220011600. 110–113 and 115–116 present. 114 absent and review-only. 117–120 absent. 054/059 remain excluded. Codex 1 owns 117–119. Only 20261220012000_finance_receipt_scope.sql is new on this branch. No shared composer edits. Refresh the ledger and compare the final combined SHA at integration.
- Private club-finance-receipts bucket. Zero objects, zero expense receipt references, zero unlinked or foreign paths, missing objects, invalid tenant prefixes, missing metadata or conflicting digest keys. Empty inventory cannot demonstrate legacy file compatibility. Bucket-specific size and MIME limits are unset. The 10 MB and file signature checks are at application/Edge level. Consider equivalent Storage controls before enabling ingestion.
- RLS enabled on objects, organisations, expenses and audit. All four receipt policies exist for authenticated users and bind the folder check to organisations.name. Migration 120 corrects it to storage.objects.name. No unscoped permissive Storage policy found. Anonymous SQL table privileges alone do not grant a receipt policy. Access helper requires active profile, active membership, active club and scoped super_admin or active treasurer/finance_admin. No platform-only override in that helper.
- Required audit columns, expense audit, scope and timestamp triggers and helper grants present. No index, preview function or immutable policy name conflicts. postgres owns expenses. supabase_storage_admin owns objects. Hosted supautils.policy_grants lists postgres for storage.objects. This suggests compatibility but does not prove DDL success. Rehearse the complete transaction on a matching disposable schema under a representative release role.
- **Integrity hold.** Authenticated users have direct receipt_url INSERT/UPDATE privileges subject to full-club RLS. The live scope trigger does not validate that field and no receipt-specific constraint was found. Proposed 120 protects new digest bodies and duplicate links but does not itself enforce a write-once, valid, same-club attachment at the expense table. The signed preview RPC checks the prefix. No cross-club file read was demonstrated. Before release, enforce database binding or constrain writes to a validated operation, review deletion/reassignment and test direct rejection, including dual-club users. Do not weaken tenant policies. The preview audit records requests through that RPC, not every Storage read.
- After approvals only, verify target parity, rehearse 120 then use the matching expenses function and frontend. Avoid bulk migration replay. Roll back the UI first and suspend ingestion if required. Retain financial and audit records, protected evidence and corrected policy scope. Do not roll back by reinstalling the faulty folder expressions.

## Proposed retention decision · inactive

| Classification | Handling |
|---|---|
| Pending upload | First 24 hours from server creation. Private, retry with the same bytes, no cleanup. |
| Never linked | After 24 hours, flag for review only if there is no current or historical association, retry, dispute, investigation or hold. Proposed minimum 30 days from upload before removal. |
| Attached or previously attached | Retain with the financial record under the club’s approved accounting schedule. Never age out by upload time. Voids, replacements, deleted expenses and missing history require review. Preserve audit and supersession evidence. |
| Unknown ownership, missing object, ambiguous history or active hold | Restrict and investigate. No deletion. |

Before any removal require club Finance and privacy custodian approval, a documented schedule, and a controlled write pause or equivalent lock. Recheck tenant, object identity, current links, audit history, retries and holds immediately beforehand. Remove only via authorised Storage API. Record decision, actor, time, reason, non-sensitive identifier and outcome, including failures. Align backup expiry and restore handling. Do not store document contents or signed URLs in logs. No cleanup job or deletion authorised.

## Administrator and provider journey

The live finance_links body matches 110 after line-ending normalisation. Zero registered routes, zero currently valid routes and zero link versions. Authenticated callers cannot directly register a route. The RPC checks membership, serialises changes and requires recent sign-in and independent approval.

1. Club Finance → Payment links → Add link. The candidate shows setup requirements when no verified destination exists. Restricted staff contact club Finance. Existing bank, cash and independently approved manual claims continue.
2. An independent verifier must establish club ownership and settlement, exact HTTPS endpoint, provider, redirects, supported amount, currency and reference handling, evidence ID and expiry through an approved secure process. No self-service enrolment or automated ownership verification exists. The owner must designate the verifier and secure intake process.
3. Refresh verified destinations. With a session under 15 minutes old, propose a named verified route, team/category or default, and expiry. A different authorised reviewer must sign in recently and approve. Suspend an existing conflicting active version first. Expiry or suspension must not redirect an old request.
4. Fee requests use the applicable approved destination and frozen reference. Opening a link does not settle a debt. Manual recording and approvals remain separate from provider events.
5. Stripe Connect is a future integration. No club account onboarding, capability/resume flow or connected-account settlement webhook was found. Platform subscription billing is separate. Preserve [hosted onboarding](https://docs.stripe.com/connect/hosted-onboarding), verified tenant-to-account mapping, [direct charges](https://docs.stripe.com/connect/direct-charges) on the club account and [connected-account webhooks](https://docs.stripe.com/connect/webhooks). Require verified capability, signed events, account/amount/currency/reference matching, replay protection and test-mode refund/partial-payment acceptance before activation.

## OCR architecture decision · off

The trial calls [Windows.Media.Ocr](https://learn.microsoft.com/en-us/uwp/api/windows.media.ocr.ocrengine) via local PowerShell. It cannot run as browser code. A viable replacement in React/Vite is an optional, self-hosted [Tesseract.js](https://github.com/naptha/tesseract.js) worker using [WebAssembly](https://developer.mozilla.org/en-US/docs/WebAssembly). Target modern Windows and macOS browsers, Android Chrome and iOS Safari. This is feasibility, not device acceptance.

Load pinned code and language assets on demand from the same origin. Limit pixels, downscale a working copy, process one image at a time, terminate workers on cancel, and fall back to manual entry on unsupported formats, resource limits or low confidence. PDF ingestion remains available without OCR. PDF recognition needs separate local rasterisation review. Do not send images to an OCR provider, log raw text, persist intermediate scans or auto-post. Keep the approved private receipt upload independent of recognition. Require human confirmation. Budget for download bandwidth, client CPU, battery, memory, maintenance and physical-device accuracy tests. No per-page vendor fee assumed for local execution. Review retention, privacy and measurable device results before enabling customer OCR.

## Change requests and minimal owner review

[Permanent register at 59458e3](https://github.com/carlossik/bhmff-website/blob/59458e3/docs/readiness-requirements.csv). CR-001 provider thread-header contract remains open with Codex 1. Preserve CR-002 template badge, CR-003 drafts/receipt status, CR-004 FAN settings, CR-005 guardian dialog and CR-006 staff directory fixture passes. CR-008 has prior rollback evidence and reported 115/116 postflight, confirmed ledger entries. Match final disposable permissions before integrated acceptance. These are distinct from the receipt hold.

After integrated review, on synthetic fixtures only: inspect setup with no destination and an independent reviewer, capture and cancel, attach once and reopen after refresh with another club denied, then compare a scoped historical report against recent totals and current balances. No real payment, provider activation, OCR upload to third parties or messaging required.
