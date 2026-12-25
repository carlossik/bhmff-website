# Strategic infrastructure backlog

## Validate Supabase Storage uploads after disaster recovery

Open. Resolve before relying on an isolated rebuild for live uploads.

The local Storage API v1.62.5 supports internal Storage migrations through 60. The hosted snapshot was at internal migration 83. These numbers are separate from the application migration ledger. A new upload against the restored schema returned HTTP 500 because the conflict target lacked a matching unique or exclusion constraint. Restoring the existing private bytes via the file backend succeeded. Authenticated retrieval matched SHA-256 and anonymous and public reads were denied.

During migration planning, pin a compatible Storage API and database schema in an isolated rehearsal. Verify a new private upload, overwrite, download and deletion with synthetic files. Confirm checksums, ownership and RLS for authorised, unrelated and anonymous requests. Recheck original private file retrieval. Record the working version pair and repeatable restore procedure. Preserve hosted constraints and access policies.

## Interim recovery limits

The owner accepted local recovery as an interim measure. The following items remain open for migration planning. No paid service or infrastructure change is authorised.

- Physical custody and scheduling. The owner will retain and verify the paper code, copy the encrypted archives to separate removable storage and activate the daily task. The portable drill ran on the original workstation with profile paths unavailable. Verify recovery from the actual USB on a clean second machine. Keep a trusted copy of the recovery tools and compatible container images available independently.
- Failure isolation. The writer retains a Windows-protected key copy on the archive workstation. A compromised signed-in session could expose both. USB refresh is manual and independent off-site retention has not been verified. Document custody, rotation, separation and replacement after loss or compromise.
- Availability and monitoring. The daily job depends on a logged-in Windows session, Docker Desktop, working Git and Supabase CLI access, network and available disk and memory. Local warnings cannot report while the workstation is off or if the scheduler never starts. Verify real scheduled runs, gap reporting and retention under load. Assess independent monitoring alongside the planned nightly regression and email reporting work.
- Recovery window. The local policy keeps at least 14 successful daily archives and 14 days of history, plus a protected anchor. USB copies require manual space management. No verified provider physical backup or point-in-time recovery is part of this arrangement. Agree maximum tolerable data loss and downtime, measure recovery time and assess capacity as uploads grow.
- Consistency and scope. PostgreSQL uses a transaction snapshot. Role definitions and active Storage bodies are captured separately. Matching inventories reduce risk but cannot guarantee an atomic cross-service snapshot. Historical object versions are excluded. Rehearse full bucket restoration, object metadata, ownership, checksums and access controls during concurrent writes. All 45 captured bodies were checked, while the isolated access drill covered one private object.
- Platform dependencies. Document separate recovery of role passwords, subscriptions, Auth and OAuth settings, signing and Vault secrets, Edge Functions, hosting configuration, DNS, scheduled jobs and external integrations. Verify extensions, database settings, grants and RLS before reopening services. Keep messaging, webhooks and payments disabled throughout rehearsals.
- Release evidence. The captured Git main reference alone does not prove which frontend and functions were serving traffic. Record deployed artifacts and migration ledger together. The portable restore drill covered the 063 anchor at 5e6a5ea. The later 3afa3ce daily capture passed integrity checks. Full hosted failover, rollback and stability under representative load remain unverified.

## Delivery handover

Follow the [owner-approved delivery sequence](strategic-infrastructure-roadmap.md#owner-approved-delivery-sequence). Stop after every phase until the owner explicitly accepts it.

- **Active — registration only.** Complete remediation, production promotion and the owner's personal UAT. Record acceptance in the [registration handover](academy-registration-release-closure.md).
- **Next — Communications.** Once the owner accepts registration, complete [WhatsApp, email and Communications integration](platform-customer-communications.md), end-to-end testing and personal UAT.
- **Held — basketball and multi-sport.** Preserve candidate `6587070b69e94c9bf0c74550fc4e65c593dc8955`. No development, testing or deployment until the owner has explicitly accepted both registration and Communications. Before controlled production release and UAT, confirm physical recovery safeguards, reconcile with the then-current production baseline and ledger, and obtain explicit deployment approval. Keep migration 060 unapplied during the hold and migration 054 separately held.
- **Later phases.** After basketball acceptance, address the above recovery items during infrastructure assessment, migration and stability work. After infrastructure acceptance, complete nightly regression automation, operational readiness and outstanding FCFS parity acceptance. Bexley Borough FC onboarding requires separate explicit go-live approval after phase 5.

## Nightly CI and operational email

Deferred until the authorised nightly workstream. Follow the [mandatory multi-sport quality standard](multi-sport-quality-standard.md).

- Connect existing Node, Playwright, Deno and SQL suites to one scenario catalogue with stable requirement and defect IDs. Include team and individual participant journeys and report shared, dedicated and cross-sport coverage.
- Evaluate Cucumber, Gherkin, Playwright and TypeScript for critical business journeys and reuse existing tests. Plan reusable steps, isolated contexts, module and sport tags, sanitised failure evidence, and traceable coverage for REG-001 through REG-015.
- Prepare independent GitHub Actions execution for midnight Europe/London with GMT/BST verification, manual dispatch, timeouts and overlap protection. Separate read-only production smoke checks from disposable synthetic environments. Mock providers and generate a partial report after failures, timeouts or setup errors.
- Integrate machine-readable results with the multi-sport adapter. Report the commit, environment, duration, browsers, coverage by module and sport, defects, readiness and historical trends. Preserve failed, skipped, blocked, unexecuted and unsupported states. Measure run duration and artifact costs during controlled acceptance.
- Prepare a branded operational email using existing Resend infrastructure, dedicated reporting settings and authorised recipients. Provide access-controlled links to CI and sanitised evidence. Obtain separate approval before enabling recurring execution or sending live reporting email.
