# TournamentHQ regression readiness

Run from the repository root. The catalogue maps requirement-linked check groups to existing tests. Each row is a suite or journey, not a claim that the whole requirement passed. This is a manual entry point. No scheduler, production checks, dispatch or provider activation.

| Requirement | Runner IDs | What is exercised | Remaining evidence |
|---|---|---|---|
| Club setup, seasons · FCFS-01 | setup, auth-seasons | Quick start, four teams, lifecycle, cross-club links | Requires disposable 093. End-to-end creation of a new customer workspace still needs UAT. |
| Staff and roles · FCFS-01/13 | roles, calendar, auth-officials | Staff invitation fixture, independent officials, assignment, activation and revocation, club vs organiser controls | Prove delivery and redemption in a controlled mailbox with no real invitation. |
| Smart Import and Squad · FCFS-02, CR-007, REG-016 | import, squads | Workbook, preview, atomic import, identifiers, siblings, adult and youth manual edits and guardian retries | Extend ambiguous returning-player and second-guardian cases with Registration owner. |
| Registration and safeguarding · REG-010–015 | registration, registration-db, registration-api, signatures | Age, consent, corrections, outcomes, invitation flow, signature alternatives and local API | Reconcile latest mailbox recovery, expiry and resubmission cases with Codex 1. No independent Registration edits. |
| Training · FCFS-03/04 | calendar, youth, auth-calendar | Recurrence, changes, guardian eligibility, deadlines, history and actual attendance | DST boundary, interrupted invitations and device-level UAT remain separate. |
| Trial Centre · REC-001, FCFS-05 | trial, trial-finance, auth-claims | Attestation, revocation, stale identity and scope | Confirm official UAT of the integrated portal. |
| Requests, approvals and reporting · FCFS-06–08 | overview, currency, finance-edge, trial-finance, auth-claims | Summary and permissions, monetary precision, individual and group requests, claim decisions, retries, allocation contention and audit | Authenticated security cases require 14bb865 and local 102. CSV check arrives with that candidate. No provider payments. |
| Communications · FCFS-10/11, REC-007 | communications, transport | Existing parity suite and mocked ordinary Email transport | No live delivery, replay or WhatsApp activation. Full composer UAT belongs to Codex 1. |
| Sports · FCFS-14 | compatibility, basketball | Football standings and Basketball rules. Auth fixture adds Football results and Basketball official, private/public and shutdown checks. | Needs 9edf38f and a fresh sports stack. Full portal navigation and physical-device journeys remain open. |
| Isolation · FCFS-13 | roles, auth-officials, auth-calendar, auth-seasons, auth-claims, registration-db, basketball | Role, tenant and inactive-account boundaries through module-specific fixtures | No production access certification. Explicit support-session and multi-tab tenant-switch cases need expansion. |

### Commands

- Plan only, including exact local SHA and environment — `node tests/regression/run.mjs --plan`
- Runner checks — `node --test tests/regression/runner.test.mjs`
- Example targeted run — `node tests/regression/run.mjs --run --only=overview,finance-edge`
- **After coordinated integration only** — `node tests/regression/run.mjs --run`

Use the locked dependencies, local Chromium, Deno and Docker. Existing suites that launch their default browser require the matching Playwright installation. Use a clean integration checkout. A modified tree is marked in the evidence. The Chromium build field uses the installed Playwright manifest. An executable override may differ. Browser dimensions are emulations. The new dashboard fixture uses 1440 and 390 CSS pixels. Existing staff journeys use 1366 and 390. Keep synthetic browser data separate from real Auth credentials. Use accessible names or stable role selectors.

### Local prerequisites

The operator must supply disposable fixtures. The runner never starts infrastructure or applies migrations independently. Existing rollback-only registration SQL uses its own fixed test container. Set `THQ_DISPOSABLE_READY=1` only after validating the isolated stacks, synthetic users and disabled outbound services. Pass disposable keys from the local session only. The runner accepts the following pinned loopback URL values with the corresponding prefix plus `ANON_KEY` and `SERVICE_ROLE_KEY`. Never substitute live keys or point a local proxy at production.

| Prefix | Local URL | Disposable setup |
|---|---|---|
| THQ_ACADEMY_ | http://127.0.0.1:57321 | thq-academy-registration-uat with Registration owner's local fixture and SQL dependencies |
| THQ_FCFS_ | http://127.0.0.1:59321 | thq-rec-auth-080 with reviewed integrated Finance, staff, season and calendar schema |
| THQ_SPORT_ | http://127.0.0.1:58321 | thq-contest-060-uat with fresh synthetic schema and empty Auth. One-shot fixture, no customer data. |

For example the FCFS variable names are THQ_FCFS_URL, THQ_FCFS_ANON_KEY and THQ_FCFS_SERVICE_ROLE_KEY. Keep production URLs and credentials out of local environment files too. Do not share an active database with another workstream. The one-shot sports fixture and synthetic club records are disposable. Do not rerun the entire catalogue to diagnose one failure.

### Evidence contract

Each run writes `test-results/regression/<UTC>/index.html`, `junit.xml` and `matrix.json` with SHA, tree state, environment, runtime, check duration, requirement and status. Cucumber HTML/JSON remains in each applicable subdirectory. The existing multi-sport adapter summarises module and sport scope. It never confers release approval here. Reports are refreshed after each group to preserve partial runs. Passing individual groups cannot mark an omitted group as passed.

| Status | JUnit representation |
|---|---|
| Passed | Successful testcase |
| Failed | Failure |
| Skipped | Skipped with type skipped |
| Blocked | Error with type blocked and missing prerequisite |
| Unexecuted | Skipped with type unexecuted for omitted, interrupted or plan-only work |

Attach screenshot and trace ZIP before teardown with `withEvidence` for self-contained synthetic pages. Finance overview is instrumented here. Registration has its own evidence hooks. Older Calendar and authenticated sports journeys need owner-coordinated, redacted capture. Keep traces, videos and raw Cucumber attachments local and review before sharing. Secrets and customer identifiers must never enter tracked artefacts. Historical trend ingestion, physical devices and broader cross-browser coverage remain separate acceptance work.

## Final programme

The runner compiles the tracked feature tree with Gherkin, including example rows. Every scenario needs exactly one base group. Firefox and WebKit groups exercise explicitly supported registration journeys. Missing, skipped and duplicate scenarios cannot produce a passing group. The scenario inventory and execution totals are separate from group totals. A counted scenario is not evidence that every requirement it touches passed.

Finance controls need local migrations 110 through 113, synthetic Finance staff and a populated fixture from auth-claims. finance-db runs rollback and read-only SQL. finance-race creates dedicated synthetic teams and approval history. The runner accepts no hosted database as a substitute. Use the clean release baseline for the full run. Ignore historical group totals when evaluating a newer commit.
