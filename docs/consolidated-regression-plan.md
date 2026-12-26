# Consolidated regression execution plan

**Pending common integration baseline.** Inventory only at c9b95983b57e712922f05ffde6b22385e122ed83. All 59 groups were unexecuted. The owner can continue manual UAT on released functionality. Record those observations against the actual build, device and account role.

## Entry criteria

1. Codex 1 supplies the clean, common integration SHA and release scope. Reconcile the [register](readiness-requirements.csv) with that SHA and record the frontend, functions, ledger and rollback references. Retain prior CR-002 through CR-006 and CR-008 evidence without advance repeats.
2. Require the CR-001 provider type correction and dependent CI results. Codex 1 resolves disposable permissions and supplies focused CR-007 and CR-010 evidence. Keep CR-009 persistent Drafts and historic provider originals separate from its passing archived Email and mailbox checks. Do not replay historical mail.
3. Rebuild dedicated synthetic fixtures using the [runner prerequisites](../tests/regression/README.md). Verify effective grants against deployed 115 and 116, including denial for anonymous notification helper calls. Hold 054 and 059. Keep 114 review-only. Separate candidate-only manual-origin assertions from deployed evidence. If the integrated schema cannot meet a test prerequisite, report it as blocked before execution.
4. Check Academy registration and private Storage on 57321, FCFS Auth on 59321, and a fresh empty sports Auth fixture on 58321. Use loopback keys only and disable external delivery, webhooks and real payments. Keep the synthetic approval race isolated. Preserve catalogue order so auth-claims populates Finance fixtures before finance-db and finance-race. Never share a fixture with owner UAT.
5. Regenerate the plan with `node tests/regression/run.mjs --plan`. Review coverage.json for indirect coverage and applicable additional suites. At the checkpoint 49 of 89 convention-matched files require review. Classify each as wrapped, separately required, superseded or out of scope with evidence. Reconcile changes in scenario IDs and groups before execution.

## Coordinated execution after the gate

- Record tool versions and clean tree state. Use locked dependencies, repository CI type and lint checks, dependency audit and `npm run build`. Verify runner reporting with `node --test tests/regression/runner.test.mjs`. Capture the first failure without hiding dependent jobs.
- Only after the fixture checks set THQ_DISPOSABLE_READY for that local process. Run `node tests/regression/run.mjs --run` without filtering. Run applicable uncovered suites separately on the same SHA. Use Chromium desktop and mobile emulation where supported, plus the registration Firefox and WebKit variants below. Physical-device UAT remains distinct.
- Save matrix.json, coverage.json, scenarios.json, index.html, junit.xml and sanitised failure evidence under the run timestamp. Reconcile every result with its requirement and environment. Record actual provider mocks, fixture version, viewport and browser. Keep raw traces local.
- Require all applicable groups and scenario executions to pass. Resolve missing, duplicate, ambiguous, undefined, pending, skipped, blocked and unexecuted cases explicitly. Require no unresolved critical or high defects, isolation or safeguarding failures, and verify historical records and rollback compatibility. Retest affected failures first, then run the final consolidated suite on the exact corrected SHA. Report residual gaps separately. No automatic release or activation.

## Catalogue in execution order

| Order | Group | Runner | Fixture gate | Requirement links |
|---|---|---|---|---|
| 1 | setup | cucumber | season | FCFS-01 |
| 2 | roles | cucumber | - | REC-006 |
| 3 | calendar | cucumber | - | FCFS-01/03/04 |
| 4 | trial-finance | cucumber | - | REC-001/003 · FCFS-05/07/08 |
| 5 | trial | node | - | REC-001 |
| 6 | youth | node | - | FCFS-04 |
| 7 | import | cucumber | academy | FCFS-02 / CR-007 |
| 8 | squads | node | - | FCFS-02 / REG-016 / CR-005 |
| 9 | registration | cucumber | - | REG-010–015 |
| 10 | registration-db | cucumber | academy | REG-011/012/015 |
| 11 | registration-api | cucumber | academy-api | REG-013–015 |
| 12 | signatures | node | - | UAT-014/015 |
| 13 | communications | cucumber | - | FCFS-10/11 |
| 14 | transport | deno | - | REC-007 |
| 15 | overview | node | - | FCFS-06/13 FIN-007/008/010 |
| 16 | currency | node | - | FCFS-06 FIN-002 |
| 17 | finance-edge | deno | - | FCFS-06/07/13 |
| 18 | auth-seasons | auth | fcfs | FCFS-01 |
| 19 | auth-officials | auth | fcfs | FCFS-01/13 |
| 20 | auth-calendar | auth | fcfs | FCFS-03/04 |
| 21 | auth-claims | auth | fcfs | FCFS-06/08/13 FIN-001/002/009/011 |
| 22 | compatibility | node | - | FCFS-14 MULTI-01 |
| 23 | basketball | cucumber | sport | FCFS-14 CR-010 BASKETBALL-01 |
| 24 | registration-firefox | cucumber | - | REG-013/014/015 |
| 25 | registration-webkit | cucumber | - | REG-013/014/015 |
| 26 | finance-db | cucumber | finance | FIN-003–006/008/010 |
| 27 | finance-race | race | finance | FIN-003 |
| 28 | admin-appearance | node | - | FCFS-14 |
| 29 | club-squad-import | node | - | CR-007 |
| 30 | international-telephone | node | - | FCFS-02 |
| 31 | player-external-identifiers | node | - | UAT-007 |
| 32 | registration-age-check | node | - | REG-013 |
| 33 | registration-confirmation-sharing | node | - | UAT-001 |
| 34 | registration-invitation-message | node | - | UAT-003 |
| 35 | registration-outcome-email-branding | node | - | UAT-016 |
| 36 | registration-styling | node | - | UAT-014 |
| 37 | tournament-admin-session | node | - | FCFS-13 |
| 38 | multi-sport-report | node | - | FCFS-14 |
| 39 | public-articles-countdown-standings | node | - | PUBLIC-01 |
| 40 | public-goals-regression | node | - | PUBLIC-01 |
| 41 | public-media-publishing | node | - | PUBLIC-01 |
| 42 | public-result-score-pairing | node | - | PUBLIC-01 |
| 43 | public-site-visitors | node | - | PUBLIC-01 |
| 44 | public-tournament-matchday | node | - | PUBLIC-01 |
| 45 | bhmff-finalists | node | - | FOOTBALL-01 |
| 46 | bhmff-semi-final-publication | node | - | FOOTBALL-01 |
| 47 | fixture-date-picker | node | - | FCFS-14 |
| 48 | delegated-invitations-assignments | node | - | FCFS-14 |
| 49 | safeguarding-contract | node | - | FCFS-14 |
| 50 | thq-phase1-regressions | node | - | FCFS-14 |
| 51 | repository-security | node | - | FCFS-14 |
| 52 | acl-080 | acl | finance | CR-008 |
| 53 | distribution | node | - | CR-004/009 REG-016 UAT-010/019 |
| 54 | individual-draft | node | - | CR-003 |
| 55 | template-fixture | node | - | CR-002 |
| 56 | tournament-ui | node | - | CR-006 |
| 57 | tournament-directory | deno | - | CR-006 |
| 58 | signed-handler | deno | - | CR-001 |
| 59 | signed-contract | typecheck | - | CR-001 |

## Cucumber inventory

Seven features, 17 distinct scenarios including outline rows and 19 planned executions across 13 groups. Additional browser variants are repeated executions. Default identifies the runner setting, including non-browser scenarios.

| Feature and line under tests/acceptance | Scenario | Group | Browser setting |
|---|---|---|---|
| basketball.feature:3 | An assigned official scores and a manager publishes the standings | basketball | default |
| club-parity.feature:4 | FCFS-08 Staff submit and independently review manual claims | trial-finance | default |
| club-parity.feature:10 | FCFS-04 Staff manage team access, responses and attendance | calendar | default |
| club-parity.feature:16 | FCFS-01 Onboard a club and link existing teams to a new season | setup | default |
| finance-controls.feature:7 | A second reviewer approves a verified destination and can suspend it | finance-db | default |
| finance-controls.feature:12 | A replacement request preserves a partial balance and invalidates the old private link | finance-db | default |
| finance-controls.feature:17 | Preparing a private reminder has no financial or delivery side effects | finance-db | default |
| recovered-roles.feature:11 | REC-006 club administrator controls | roles | default |
| recovered-roles.feature:12 | REC-006 organiser administrator controls | roles | default |
| registration-full-stack.feature:4 | An authorised guardian submits and staff enrol the same player | registration-api | default |
| registration.feature:6 | Applicants review and revise their registration | registration | default |
| registration.feature:6 | Applicants review and revise their registration | registration-firefox | firefox |
| registration.feature:6 | Applicants review and revise their registration | registration-webkit | webkit |
| registration.feature:12 | Authorised staff share invitations and corrections | registration | default |
| registration.feature:18 | The service records intended outcomes without contacting providers | registration | default |
| registration.feature:24 | Durable registration rules protect Academy and other tenants | registration-db | default |
| registration.feature:30 | Communications keeps all audited live operations | communications | default |
| squad-import.feature:4 | Staff prepare and review a roster using Excel and the online assistant | import | default |
| squad-import.feature:10 | The club imports eligible players without partial records | import | default |
