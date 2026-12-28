# Finance candidate · implementation status

Design baseline [45e20a7](https://github.com/carlossik/bhmff-website/tree/45e20a7df2196f4a3e46e7524df2df1ca6b4042d/docs/finance-proposal). No activation or production change. Codex 1 reported 110 and 111 live at 9619822. This follow-up requires separate approval for 112 and 113.

| Item | Candidate | Outstanding |
| --- | --- | --- |
| FIN-001 | Codex 1 confirmed production 093 and 102. Local authenticated Finance role and allocation checks passed. | Recheck latest main before release. |
| FIN-002 | Existing six-month series feeds cards, selectable bars, reports and CSV. Receipts net of refunds plus other received income, less non-draft non-void expenditure including tax. Current outstanding is separate. Mixed currency suppresses combined figures. | Reconcile live-format CSV against an independent disposable ledger extract. |
| FIN-003 | 110 supplies Finance-only version proposals, approvals, suspension, expiry and decision history. | 112 tested with two parallel sessions under READ COMMITTED and REPEATABLE READ. Repeat at integration only if the guard changes. |
| FIN-004 | Only exact, previously vetted reusable routes can be proposed. Fresh sign-in within 15 minutes for proposal and approval. No customer URL input or external redirects. | No real routes. Verify provider origin, path, redirects, account ownership, alias, amount and reference capability independently before any enrolment. No automated provider verification. |
| FIN-005 | 111 freezes the charge, destination and unique reference in the existing request transaction. Team plus category, team default, club category, club default. An incompatible fixed amount falls back to manual collection. | No single-use links. |
| FIN-006 | Authenticated /finance/request with issue UUID in fragment. Requires a pre-existing confirmed account, active membership and a matching current guardian or adult binding. | Parent sign-in and return journey in integrated portal, physical devices. |
| FIN-007 | Responsive cards, monthly drill-down and Finance menu. Existing ledger, claims, expenses, receipts and Intelligent Finance retained. | Physical devices and owner design review. |
| FIN-008 | Unified composer finance-preview mode checks the issue, eligible audience, claim state and live balance. Inert branded and plain text. No provider hooks. | Codex 1 owns future dispatch. Recheck a single eligible recipient, consent and eligibility at delivery. Keep WhatsApp and group sends disabled. |
| FIN-009 | Existing manual claims, rejection, independent approval, allocations, audit and balances exercised locally. | Provider matching excluded. |
| FIN-010 | Historic versions preserved. Suspension disables the old destination without retargeting an issue. | 113 rotates the handle with actor, reason, amount and destination evidence. Rejected attempt monitoring and receipt evidence review remain open. |
| FIN-011 | No provider invoked. | Independent test-mode approval and evidence for any automated settlement or Connect. |
| FIN-012 | Focused local coverage only. | Integrated regression, rollback rehearsal, owner UAT and separate release approval. |

## Coordination

Apply 112 then 113 only after approval and before the new frontend. Do not replay 110 or 111. No route seeds or Edge deployment needed for this increment. Keep 054 and 059 excluded. To roll back, revert the UI and retain the current read filters and rotation history. Restoring the 111 reader would reactivate superseded links. Suspend suspect destinations and never replay historical batches.

Use tests/security/finance-approval-race.py on the synthetic 080 stack only. It creates two teams and retains synthetic audit fixtures. Run tests/quality/finance-destinations.sql and tests/quality/finance-private-requests.sql in that disposable fixture with authenticated staff, a reviewer and a squad. Both SQL tests roll back. The overview browser test covers Finance preview suppression and reissue. The registration-distribution browser test exercises ordinary email against mocked providers.

## Final Finance owner review

Use **Intelligent Finance** in navigation and **Intelligent Finance Assistant** in product copy. Carry these names into the next marketing and pricing review. The briefing uses the selected records. Fees paid early count against the full applicable amount less waivers. Future unpaid fees remain in outstanding balances.

Release order after separate approval is migration 125 on top of 120 and 124, then the JWT-protected club-finance-expenses handler, then the frontend. Keep 123 unchanged. If rollback is necessary, restore the previous UI and handler and revoke service execution of correct_validated_finance_receipt. Keep the retirement table, trigger, restrictive Storage policy and audit intact.

Correction retires a private object without deleting it. Existing signed URLs can remain usable until expiry (the application issues five-minute links). Existing downloaded copies cannot be recalled. A retired content key cannot be reattached by uploading identical bytes. Shared legacy references and missing objects require separate review. No orphan cleanup or retention expiry is enabled.
