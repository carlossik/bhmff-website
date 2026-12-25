# CKEFA Quality Engineering and deployment standards

[Programme](ckefa-programme.md) • Proposed reusable standards. No execution, activation or promotion is recorded here.

## Acceptance design

Start from the [registration reconciliation candidate](https://github.com/carlossik/bhmff-website/tree/4a3dcacf986756f90866bd1028dcf841810f271a). Review cucumber.mjs, tests/acceptance/registration.feature and registration.steps.ts, tests/quality and the existing local Supabase workflow before extracting anything. Retain working API, browser and rollback-only SQL tests. Map them to business scenarios instead of replaying them through a second runner. The empty automation repository has no demonstrated reusable implementation.

| Shared responsibility | Product responsibility |
| --- | --- |
| Versioned TypeScript Cucumber World and hooks, Playwright browser lifecycle and API request contexts | Feature language, domain fixtures, page objects, assertions, risk tiers and acceptance owner |
| Typed environment configuration, allowed target checks, deterministic seeds, disposable tenant pairs and cleanup | Synthetic personas, business data, financial or safeguarding invariants and quality thresholds |
| Component object conventions, accessible locators, bounded polling, failure capture and report schema | Product pages compose reusable components. Assert user-visible outcomes and avoid arbitrary sleeps. |
| Authenticated API helpers, restricted SQL assertions, evidence sanitisation, CI templates and reporting | Define valid roles, forbidden actions, persistence effects and business-specific recovery checks. |

Use a fresh browser context and isolated state per scenario. Tag cases with stable requirement, defect, risk, product, browser and execution tier identifiers. Use scoped synthetic sessions and an independent second tenant. Assert both permitted and denied actions, absence of side effects, and direct API and private object denial. Database assertions use read-only least privilege or disposable transaction rollback. Fail closed on unknown targets, unexpected production URLs, provider egress or missing cleanup. Never copy production customer data to fixtures.

Registration examples include correction binding, invitation outcomes and tenant denial. Communications scenarios cover delivery, retries, consent, duplicate callbacks and cross-scope media. AssureLink owns invitation and workspace separation cases. TimeInvoice owns validated invoice invariants after discovery. Studio defines scenarios after its workflows are confirmed. These examples do not authorise product work.

## Execution and evidence

1. **Change checks.** Select affected scenarios by dependency and risk. Build once. Link defect → acceptance example → focused run → artifact digest → fix → owner decision. Record scope exclusions and reuse matching evidence.
2. **Independent nightly design for phase 6.** Each product runs in its own CI job with isolated secrets, disposable dependencies, concurrency lock and a time budget. Run the approved browser matrix, API and data contracts. Capture exit codes even when setup fails. A missing report or missing scheduled run raises an operational exception. No deployment dependency or automatic promotion. See [Playwright CI guidance](https://playwright.dev/docs/ci).
3. **Evidence.** Generate Cucumber HTML and JSON with scenario IDs and a machine-readable summary. Capture failure screenshots, traces and video only on approved synthetic targets. Mask fields, suppress credentials, scrub network data, quarantine unsafe captures and discard anything that cannot be sanitised. Restrict access by product and propose seven days for failure media and 30 days for sanitised run details. Never attach raw traces to email.
4. **Accounting.** Reconcile the expected scenario/browser list with executed IDs. Report passed, failed, blocked, skipped, unsupported and unexecuted separately. Undefined or pending steps block acceptance. A retry pass remains flagged as flaky with first failure retained. Only executed successful assertions count as passed. Missing required coverage blocks release unless separately waived and recorded as outstanding. Owner UAT remains a distinct decision.
5. **Operational email proposal.** After approval, send one sanitised digest per product to its approved operations list. Include UTC window, build, environment, expected and executed counts, every result category, retry status, new defects, owner, stale evidence and an authenticated report link. Track report delivery failure separately. No customer recipients or live notifications during testing.

## Release governance

**Why the source check matters.** The [v94 assessment](https://github.com/carlossik/bhmff-website/blob/4a3dcacf986756f90866bd1028dcf841810f271a/docs/registration-v94-reconciliation.md) found no exact source commit for the live Communications bundle. A matching webhook entrypoint also concealed different shared dependencies. Treat every deployed unit as an independent artifact.

| Gate | Evidence required to proceed |
| --- | --- |
| 1. Observe | Read the current frontend deploy ID and digest, each relevant function version, entrypoint and transitive import digests, runtime, gateway JWT settings, configuration references, job state and migration ledger from the authorised environment. Confirm account, project, region, branch and tenant. |
| 2. Reconcile | Compare live, last approved manifest and candidate. For Communications reuse tests/quality/communications-v94-parity.json and scripts/check-communications-release-parity.mjs against a fresh read-only export. Review the webhook separately. Block missing provenance or unexplained differences. Preserve the live artifact, document a three-way reconciliation and obtain independent review before changing expected hashes. |
| 3. Build and seal | From a clean reviewed SHA and locked dependencies build once. Retain immutable, versioned artifacts including functions and dependency bundles. Version a sanitised manifest with SHA-256 digests, CI run, toolchain, configuration names, intended environment, migration checksums, rollback artifact and owner. Never include secrets or archives in Git. |
| 4. Validate | Compare ledger versions and file checksums. Stop for collisions, edited applied migrations, unapproved gaps or incompatible schema. Rehearse only approved changes on an isolated restore including rollback and privilege comparisons. Do not replay held migrations. Check dependency exposure, secrets, authorisation, relevant acceptance and recovery freshness. |
| 5. Authorise | Record exact scope, residual risks, release owner, separate reviewer, explicit owner approval, recovery evidence, rollback triggers and prior artifacts. Protect release environments. No dashboard edits or unrecorded hotfixes. A changed digest invalidates approval. |
| 6. Promote and observe | Deploy only the approved artifact set. Read back live IDs, hashes, gateway policy and ledger. Compare with approved manifest, then run narrow synthetic smoke checks with outbound work disabled unless separately authorised. Record actual results, time and exceptions. Block closure for drift. |
| 7. Recover | On mismatch, unsafe access, data loss or failed critical smoke, stop writes and dispatch as appropriate. For static-only changes restore previous assets and verify cache refresh. For functions restore the exact prior bundle and policy. For data changes use a rehearsed compatible forward fix or controlled recovery with delta reconciliation. Never assume asset rollback reverses submitted records. |

Store release evidence in access-controlled product history. Emergency changes require an incident reference, explicit scope and immediate source reconciliation before routine releases resume. CI cannot grant owner acceptance.
