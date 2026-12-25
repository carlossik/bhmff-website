# Registration acceptance closure

## Test scope

The original five Cucumber scenarios remain. The sixth scenario exercises the real registration wizard and staff review component against local Supabase Auth, PostgREST, PostgreSQL and private Storage. Scenario steps identify invitation access, player details and photograph, contact and consent, review edits, signed submission, staff approval, private access and held outcomes. The report links request, submission, team, season, member and outcome delivery IDs for the same synthetic applicant. It excludes secure link tokens and credentials.

Run npm run test:acceptance for the reusable suites. THQ_ACCEPTANCE_BROWSER selects chromium, firefox or webkit. WebKit uses the iPhone 13 profile. Set THQ_ACCEPTANCE_TAGS to select priorities, sports, modules or defects. Browser reports record exact browser versions and the checkout SHA. Results continue to feed the multi-sport reporting adapter. Unsupported or unexecuted scenarios receive no passing status.

Run scripts/run-local-registration-closure.ps1 from PowerShell using the existing synthetic Academy workspace on 127.0.0.1:57321. The local photo function must match the repository source and run with THQ_PARENT_REGISTRATION_PREVIEW enabled locally. The optional ApplyReviewedMigrations switch applies 065, 066 and 067 in one transaction only when the disposable database has the 064 fixture and lacks the outcome table. The signed-in guardian uses a real local Auth session. The reusable-link route independently verifies mailbox control with a synthetic sink consuming the real challenge. Staff authorise and approve through the real review component. No outbound provider, operational schedule or payment is used. With migrations already applied, the rollback-only checks run against the installed schema.

The tested production-compatible local migration sequence is 058, 061, 063 and 064 for fixture prerequisites, then 065, 066 and 067 in reviewed order. Only 065–067 belong to the production release. The accepted recovery archive remains checkpoint-20261225T122933802Z through 064, SHA-256 d05b69778dca1195f19dc3cbc5a42515ce4d96d37380ee95100e9c4691d9e180. It previously passed isolated database and private photograph recovery. Independent USB and paper-key custody remain separate controls.

## Dependency review

Upgraded the test-only Cucumber runner from 11.3.0 to 12.9.0. Its newer message and Gherkin packages resolve the earlier moderate parsing dependency findings. Scoped compatible overrides select semver 7.8.6, glob 14.0.6 and minimatch 11.0.10 for Cucumber. A newer minimatch build was unavailable through the configured registry because its dependency could not be resolved.

| Affected test package | Previous issue and reachability | Fix |
| --- | --- | --- |
| semver | Moderate ReDoS when parsing attacker-controlled range strings. The suite uses fixed dependencies and trusted inputs. | 7.8.6 |
| glob | Moderate resource exhaustion through amplified ignore patterns. The suite uses a fixed local feature glob. | 14.0.6 |
| minimatch | Moderate pattern amplification and escaping findings. A subsequent low matcher-cache finding affected 11.0.8. No untrusted patterns are accepted. | 11.0.10 |
| Cucumber parser dependencies | Earlier moderate transitive advisories on the 11.3.0 tree. | Updated with Cucumber 12.9.0 |

npm audit reported no remaining Cucumber-tree advisories after the targeted fixes. The repository still reports pre-existing high React Router findings and critical Vite findings. Their package versions are unchanged by this candidate. Review these separately before production sign-off. The local Vite acceptance server is loopback-bound, Cucumber is a dev dependency, and neither its runner nor its transitive dependencies are imported by production code.

## Defect traceability and approval

Retain the [verified REG-010–015 matrix and v94 parity matrix](registration-v94-reconciliation.md). Searches of Git history, repository registration documentation, supplied defect records and GitHub issues did not identify authoritative descriptions for REG-001–009. Those nine IDs remain unmapped and open. Existing age, safeguarding, registration, private upload and branding tests continue to run independently of that mapping.

Physical iPhone Safari, WhatsApp in-app and real camera acceptance remain owner UAT. Browser emulation is recorded separately. Keep the live WhatsApp webhook at v53. Its shared-dependency drift is an explicit prerequisite for any later webhook release.

Before an approved production release, reverify the live Git/Netlify baseline, the encrypted 064 restore point, migration ledger, live Communications bundle using the v94 parity command and every dispatch activation gate. Rehearse exact migration checksums, then apply only 065–067, deploy reconciled Communications with JWT verification, and publish the approved frontend. Confirm Academy remains the sole pilot. Restore the prior frontend and v94 bundle if required. Database recovery remains a separately approved operation. No change to provider settings, scheduler, webhook, payments or live sends.
