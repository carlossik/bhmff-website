# Finance UAT integration handover · 27 December 2026

The FIN numbers here refer to the December UAT package. Keep the original FIN-001–012 backlog and [accepted CR register](https://github.com/carlossik/bhmff-website/blob/59458e3/docs/readiness-requirements.csv) separate. Review branch `codex/finance-uat-dec27` starts at main `9967e11d5f9c16a063caebb0c890708f65d44e4f`. Built application SHA `f5e73568999da6fd9cd070218c8d19076ff4d85f`. No integration, deployment, payment or dispatch.

| Finding | Candidate and source | Focused results and limits |
|---|---|---|
| FIN-001 | b504d94, f5e7356, PaymentLinks.tsx and ClubFinanceDashboard.tsx | The former Add gate checked busy or an empty routes list. The list uses active full Finance access with club scope and unexpired verified destinations. Full access requires active membership and club super_admin or active treasurer/finance_admin access. Check the roles against the target before release. The empty state opens a verification checklist and read-only refresh. Verified routes can be proposed with recent authentication and independent approval. Verified, pending link review and active are distinct. No evidence of an account onboarding API. Subscription billing is separate. Club Connect enrolment, provider onboarding status, one-off provider links and webhook settlement remain unavailable. No provider verification simulated as real. |
| FIN-002 | 2339aac, 3de5d8e, f5e7356, ReceiptTools.tsx, clubFinanceService.ts, club-finance-expenses and migration 120 | Camera and file alternatives, manual expense, preview, removal, search, create or attach, five-minute signed retrieval. Uses the existing ledger, private bucket and Finance audit trigger. Desktop and mobile emulation passed. No physical camera or new production expense tested. |
| FIN-003 | f81cc99, tests/quality/finance-ocr-* | Synthetic Windows OCR only. Local engine read supplier, date, total, currency and VAT. A conservative keyword rule suggested the category. Blank ambiguous fields, correction, confirmation reset, duplicate warning and cancel passed. No ledger connection or external service. One clean sample cannot establish accuracy. Real document processing, supported devices, retention and any paid processor require separate review. |
| FIN-004 | 5fa3ad9, financeCsv.ts and financeReport.ts | Reused b5e8733 export work. Club, season, team, currency, UTC generation time and category dates. Recent totals sum stored precision separately from current outstanding. Chromium verified CSV quoting/formula defence and 0.30 income, 0.02 expense, 0.28 net, 3.71 current while category dates fell outside the trend. XLSX/PDF deferred. |

Owner Test 9 reconciled the existing GBP 20 income and net, zero expenses and outstanding. This is historical manual evidence only. No new payment or live expense save was implied. CR-001 provider contract remains with Codex 1. Retain CR-002–006 and CR-008 acceptance without repeats. CR-007/009/010 stay with Codex 1. No changes to shared composition, registration or 119. Keep 054/059 excluded, 114 review-only and 115/116 as previously reported deployed.

## Evidence and review order

1. The initial local authenticated upload failed despite valid Finance access. The original policy bound the unqualified name to organisations.name. Confirm the four target policies, private bucket, table grants and helper definitions read-only. Review existing Storage policies for any additional permissive grants. Confirm the three proposed policy/function names and index are free, and that existing matching paths have no duplicates. Use the actual release ledger and deployed function source for comparison. No production preflight was performed in this increment.
2. Rehearse 120 as a complete transaction on the common disposable baseline before release. Local 080 used the existing private bucket and policies from the foundation migration, then the scope/index and access protections in two increments. The local-only Storage configuration enabled the service without changing the original stack config. The receipt-only Deno mode in tests/security/rec-staff-auth.test.ts exercised actual Auth, PostgREST and Storage on port 59321 with the real handler in-process. Synthetic receipts persisted, signed bytes matched, wrong tenant and limited users were denied, disguised PDF was rejected, preview actor/time recorded, deletion blocked, and races yielded one winner for create, same-target attach and competing targets. Signed links remain bearer credentials until expiry. Preview audit records an authorised request, not a completed read.
3. Chromium tests in tests/quality/finance-overview.browser.test.mjs used service fixtures at 1440 and 390. The new expense and existing attachment paths were exercised separately. The offline OCR test used the Windows English engine and Chromium. No direct camera hardware test. Vite build passed with bundle size warning. Seven changed source files had zero TypeScript diagnostics. Default project type check remains red outside Finance, including ES2020 library incompatibilities. No broad regression.
4. Only after explicit approval, coordinate migration 120, the matching expenses Edge function with existing JWT verification, then frontend. Verify the deployed function has the same source contracts. Roll back the frontend first, preserve the ledger, evidence and audit history, and restrict ingestion if the backend needs recovery. Do not reinstate the incorrect RLS expressions. Never replay transactions or assume a storage error means the financial write failed.

## Unlinked evidence and cleanup

Cancellation before submission writes nothing. After an interrupted save, refresh the scoped list first. If absent, retry with the same original bytes. The same club-scoped digest is reused. Never blindly delete on a lost response or competing write. A read-only inventory in 080 found two unlinked digest objects from rejected synthetic replacement attempts. Use this aggregate for review in an authorised environment.

```sql
select count(*) as unlinked_candidates
from storage.objects o
where o.bucket_id = 'club-finance-receipts'
  and o.name ~ '^[0-9a-f-]{36}/receipt-[0-9a-f]{64}$'
  and not exists (select from public.club_finance_expenses e where e.receipt_url = o.name);
```

This count is not deletion authority. Agree the retention window and custodian first. Exclude pending writes, disputes, previously linked evidence, legal holds and audit references. Recheck against the ledger during a controlled write pause, remove only approved orphan objects through the authorised Storage API and retain an actor/time record. No automatic deletion or scheduled task is enabled.

## Minimal synthetic retest after review

- Payment links: inspect empty setup, refresh, then use a verified fixture and a separate reviewer. Confirm restricted roles cannot configure links.
- Receipts: cancel one upload, take a physical camera photo, attach to an existing expense and reopen it after refresh. Confirm unchanged amount, one expense and denial in another club. Use only a disposable environment for new financial records.
- Reports: select a team and a historical interval, compare downloaded scope, recent totals and current balances. OCR remains a standalone demonstration.
