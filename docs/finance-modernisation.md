# Finance candidate · implementation status

Design baseline [45e20a7](https://github.com/carlossik/bhmff-website/tree/45e20a7df2196f4a3e46e7524df2df1ca6b4042d/docs/finance-proposal). No activation or production change. Use final branch versions of both migrations together, never intermediate snapshots.

| Item | Candidate | Outstanding |
| --- | --- | --- |
| FIN-001 | Codex 1 confirmed production 093 and 102. Local authenticated Finance role and allocation checks passed. | Recheck latest main before release. |
| FIN-002 | Existing six-month series feeds cards, selectable bars, reports and CSV. Receipts net of refunds plus other received income, less non-draft non-void expenditure including tax. Current outstanding is separate. Mixed currency suppresses combined figures. | Reconcile live-format CSV against an independent disposable ledger extract. |
| FIN-003 | 110 supplies Finance-only version proposals, approvals, suspension, expiry and decision history. | Verify parallel approvers against a fresh deployment. |
| FIN-004 | Only exact, previously vetted reusable routes can be proposed. Fresh sign-in within 15 minutes for proposal and approval. No customer URL input or external redirects. | No real routes. Verify provider origin, path, redirects, account ownership, alias, amount and reference capability independently before any enrolment. No automated provider verification. |
| FIN-005 | 111 freezes the charge, destination and unique reference in the existing request transaction. Team plus category, team default, club category, club default. An incompatible fixed amount falls back to manual collection. | No single-use links. |
| FIN-006 | Authenticated /finance/request with issue UUID in fragment. Requires a pre-existing confirmed account, active membership and a matching current guardian or adult binding. | Parent sign-in and return journey in integrated portal, physical devices. |
| FIN-007 | Responsive cards, monthly drill-down and Finance menu. Existing ledger, claims, expenses, receipts and AI Finance retained. | Physical devices and owner design review. |
| FIN-008 | Inert HTML and text preview with internal request path. Shared renderer exposes finance_request source and issue ID only as routing inputs. | Codex 1 owns unified composer binding. No dispatch. Re-resolve one verified recipient, consent, current balance, pending claims and trusted app origin at send time. No group body, replay or WhatsApp activation. |
| FIN-009 | Existing manual claims, rejection, independent approval, allocations, audit and balances exercised locally. | Provider matching excluded. |
| FIN-010 | Historic versions preserved. Suspension disables the old destination without retargeting an issue. | Explicit audited reissue, rejected attempt monitoring and receipt evidence review. |
| FIN-011 | No provider invoked. | Independent test-mode approval and evidence for any automated settlement or Connect. |
| FIN-012 | Focused local coverage only. | Integrated regression, rollback rehearsal, owner UAT and separate release approval. |

## Coordination

After approval, review 110 then 111 before the club-finance-charges update and frontend. No route seeds. Keep 054 and 059 excluded. Roll back the application and Edge candidate together and suspend destinations. Preserve issued references and history. Never rerun historical batches.

The existing overview and finance-edge groups include the UI and renderer checks. Use the isolated Auth runner with --claims --private-requests against the synthetic 080 stack after both migrations. Run tests/quality/finance-destinations.sql and tests/quality/finance-private-requests.sql only in that disposable fixture. Both roll back. These scripts require synthetic staff, a second reviewer, squad and confirmed account fixtures.
