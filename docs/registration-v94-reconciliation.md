# Registration recovery and acceptance evidence

## Communications drift

Production main and the Netlify frontend serve 09e40f2. The Supabase Communications v94 deployment is a separate artifact. Git history shows inbox, media download and verified Reply-To changes on the WhatsApp onboarding and diagnostics branches, including e5d219f, 8e187e8 and 5cb7aaf. Those changes never reached the registration branch base. The downloaded v94 entrypoint differs from main, the registration candidate and the Reply-To commit. No single exact source commit for the deployed bundle was established.

| Area | Main and ea8724f compared with live v94 | Reconciled evidence |
| --- | --- | --- |
| Inbox, inbound content and media | Live has tenant and sender scoped queries and media downloads missing from the registration candidate | Audited v94 handlers retained byte for byte after normalising line endings. Mocked endpoint tests cover inbox, cross-scope media denial and active membership |
| Customer readiness, billing and Reply-To | Live adds readiness diagnostics, billing confirmation and verified club reply settings | Retained live branches and providers. Tests cover readiness, club-admin Reply-To access and finance-only denial |
| Connections and approved templates | Live adds Coexistence confirmation and newer workspace support | Retained live dependency bundle. Updated mocks require Coexistence and active profiles. Scoped template and own-sender tests pass |
| Replies and provider audit | Live supports consent and in-window replies plus private attachments | Retained reply handler and send path. Kept reply sends distinct from leased registration outcomes. Exercised rejected replies, audit snapshots, opt-outs and mocked provider acceptance |
| Registration links, correction and outcomes | ea8724f adds composer context, template scope, audit redaction and leased outcome claims | Merged guardrails into the existing live dispatcher. Existing browser, mock-provider and database suites retained |
| Webhooks | Live WhatsApp webhook v53 entrypoint matches repository. Its shipped clubWhatsApp and communicationsProviders copies differ from the Communications v94 bundle | Existing webhook remains separately deployed and excluded from promotion. Mocked signature and callback checks exercised. Reconcile and rehearse its bundled dependencies separately before any future webhook deployment |

The v94 rollback bundle was also retained beside the encrypted recovery tools as communications-v94-f954c86a-rollback.zip (SHA-256 eade86100a18123c7e94e18b2ae361454be75c8b7df9788d191d8e3899ab90e9). The v94 provenance manifest is in tests/quality/communications-v94-parity.json. Run node scripts/check-communications-release-parity.mjs with the supabase/functions directory from a fresh read-only v94 download before promotion. The manifest and parity tests detect drift from the reviewed live bundle. Update hashes only after a documented three-way review. Future deployments must record the reviewed Git SHA, exact function bundle and dependency checksums, provider version and gateway policy together.

## Recovery

Fresh archive checkpoint-20261225T122933802Z.thq covers production main 09e40f2 and database migration 064. SHA-256: d05b69778dca1195f19dc3cbc5a42515ce4d96d37380ee95100e9c4691d9e180. Capture confirmed stable ledger and inventories, all 45 Storage object bodies and a readable database dump.

The separate portable restore drill rejected a wrong code, authenticated and restored the archive in a network-isolated disposable container and verified 45 body hashes, row counts, ledger and extensions, cron shutdown, Storage RLS and private-body retrieval. Authenticated HTTP retrieval matched the captured bytes and anonymous and public retrieval were denied. Local Storage API new uploads against the hosted schema, independent USB possession and separately held paper-key custody remain unverified. Keep those distinct from the successful local restore.

## Defect traceability and acceptance tiers

| Defect | Permanent focused evidence |
| --- | --- |
| REG-010 | Registration distribution Playwright, new recipient and composer/copy checks |
| REG-011 | Distribution Playwright and rollback-only correction binding and tenant checks |
| REG-012 | Mocked notifications and rollback-only outcomes, permissions, callback and stale-claim checks |
| REG-013 | Youth/adult/veterans Playwright summary assertions |
| REG-014 | Direct edit, save, cancel, mandatory declaration revalidation and DOB-warning assertions |
| REG-015 | Camera/file fixture, review thumbnail, one upload and rollback-only scoped photo and enrolment assertions |
| REG-001–009 | Existing age, public and parent registration, eligibility, branding and private upload checks remain. The authoritative ID-to-defect descriptions were unavailable in the branch, history and inspected attachments, so these IDs remain unmapped |

Run npm run test:acceptance. Set THQ_ACCEPTANCE_TAGS to select module, priority, sport or defect. Set THQ_ACCEPTANCE_BROWSER to chromium or webkit. The Cucumber layer reuses existing Playwright, provider and SQL suites. HTML and JSON reports record the selected browser, revision and scenario outcomes. The shared multi-sport adapter retains unexecuted outcomes and cannot confer sport or production approval.

Browser fixtures simulate service responses. Separate local PostgreSQL tests exercise real constraints and downstream records in a rollback-only transaction. A single reconciled unmocked browser-to-API-to-DB lifecycle, complete REG-001–009 traceability, Firefox and physical iPhone/WhatsApp native camera acceptance remain release gaps. Provider success is mocked. Any live-provider verification requires separate authorisation. The test-only Cucumber dependency has npm advisory findings and remains isolated to synthetic local execution pending review.

## Release sequence and shell incident controls

NO-GO pending the remaining acceptance gaps and explicit owner approval. Preserve the candidate ea8724f, the downloaded v94 rollback bundle, the Netlify deployment 6b2e4271867724dc6e6d7940 and the verified 064 checkpoint. Check live main, Netlify, ledger, deployed function bundle, pilot, secrets and cron again before promotion. Rehearse only 065–067, promote only the reconciled Communications Function with gateway JWT verification, then publish the reviewed frontend. No provider or scheduler activation. If necessary restore the previous frontend and redeploy the preserved v94 source. Database reversal requires a separate decision.

The earlier runbook used a nested PowerShell here-string delimiter. The inner closing token terminated the outer document string and exposed subsequent commands to the shell. The attempted CLI call failed locally and follow-up verified ledger and source unchanged. Write runbooks with a file editor or an inert content writer. Never interpret or source generated Markdown. Parse and rehearse separately saved scripts against disposable targets. Before any approved production command, validate the exact project, environment, expected ledger, reviewed SHA and no-send gates. Record the executed command and result separately from the runbook.
