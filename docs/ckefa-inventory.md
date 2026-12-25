# CKEFA product inventory and onboarding decisions

Assessment snapshot • 25 December 2026 • [Programme and sequencing](ckefa-programme.md)

Evidence labels apply to individual observations. **Source** means a reviewed revision or local package. **Observed** means public DNS, an HTTP landing response or a read-only inventory. **Reported** means an earlier recorded result. **Unknown** needs evidence from the product owner. No application or infrastructure tests ran for this assessment.

## Scope and limits

The GitHub connector returned only TournamentHQ-Automation and reported an empty repository on file lookup. The existing Git checkout provided TournamentHQ history independently. Local release materials provided partial AssureLink evidence. No authoritative source checkout was identified for Studio or TimeInvoice. The two visible Supabase projects did not establish ownership for these other products. Do not map an unrelated project by elimination.

No product supplied a verified current invoice, account plan, quota utilisation, complete zone export, traffic distribution, recovery SLA or environment access matrix. Public nameserver answers identify delegation only. DNS administration, expiry/renewal, certificates, mail records, TTLs, origin restrictions, preview aliases and rollback access must be confirmed with the respective owner. Public page observations cannot establish backend design.

## TournamentHQ

| Area | Evidence and consequence |
| --- | --- |
| Source and deployment | Source in carlossik/bhmff-website at [09e40f2](https://github.com/carlossik/bhmff-website/tree/09e40f213947cf6ed1ed0c96c45acb45f873b78f). React, TypeScript and Vite. Netlify serves the SPA. Build uses Vite, public/_redirects rewrites to index.html, public/_headers distinguishes revalidation from immutable assets. Preserve social preview Edge handling, registration share-card renderer with fonts and country-only telephone lookup. Confirm exact build context, preview access, publish command and artifact IDs per release. |
| Domains and separation | Observed registrar-servers.com delegation and app.tournamenthq.co.uk alias to Netlify. Production settings in netlify.toml include Academy registration flags. Local Supabase validation workflow and staging history exist. Verify preview and staging backend bindings, OAuth redirects and secrets before using them. A frontend flag alone cannot enforce tenant scope. |
| Data and integrations | Supabase PostgreSQL 17, Auth, PostgREST, RLS, grants, RPCs and Storage. EU Central project observed. 32 function entrypoints in source, distinct from the historical live count. AdminNotifications.tsx listens for postgres_changes. Stripe, Resend, Meta WhatsApp, inbound callbacks, reminder and template sync paths require separate version and activation inventories. Historical zero active cron rows cannot establish current job status. Check external schedulers and GitHub workflow triggers. |
| Operations | Earlier [inventory](strategic-infrastructure-roadmap.md#historical-infrastructure-inventory) is historical. [Reconciliation record](https://github.com/carlossik/bhmff-website/blob/4a3dcacf986756f90866bd1028dcf841810f271a/docs/registration-v94-reconciliation.md) reports a subsequent 064 encrypted archive and local isolated restore including 45 bodies and a private retrieval. New Storage writes, independent custody, scheduled execution and hosted recovery remain open. See [backlog](strategic-infrastructure-backlog.md). |
| Risks and quality | Minors, guardians, photos, safeguarding, financial entries and communications need separate role checks and consent enforcement. Measure peak simultaneous registrations, match updates, Realtime fan-out, photo egress, database locks and function concurrency. Main includes Playwright, Node checks and SQL validation. Local Supabase CI checks target configuration. The registration candidate adds Cucumber and defect mapping. No pass rate inferred. |

**Onboarding gate.** Require owner acceptance of each programme phase, proof of tenant and role isolation, scoped exports and media, consent, delivery controls, recovery, peak rehearsal, support ownership and FCFS parity. Academy only until explicit Bexley Borough FC approval. No tenant activation from this document.

## AssureLinkCompliance

| Area | Evidence and consequence |
| --- | --- |
| Source and hosting | Local AssureLink-Compliance-v0.6.3 application package, AL2 Stage 4 overlay and launch instructions. No canonical Git origin or live build match established. Application package uses React, TypeScript, Vite and pnpm. netlify.toml specifies Node 24 and dist. Instructions allow Git and manual uploads. Collect published digest, source and latest overlay diff before change. |
| Domains | Observed domaincontrol.com delegation for .com and .co.uk. Marketing root assurelinkcompliance.com and app.assurelinkcompliance.co.uk returned Netlify HTTP 200. App alias points to Netlify. Launch notes describe separate marketing and app sites and legacy redirects. Confirm redirects, environment split and access to both sites. Marketing must have no workspace credentials. |
| Data | Source migration 202611170001_workspace.sql defines organisations, Auth-linked members, JSONB workspace state, invitations, RLS and privileged RPCs. Sign-in uses Supabase password Auth. Verify deployed policies, RPC grants, membership cardinality, invitation expiry and concurrent workspace edits. Measure JSON document size, update amplification, contention and export duration before changing persistence. |
| Evidence gaps | A local dump exists. Its coverage, age, encryption, key custody and restorability are unknown. Object storage and document locations, mail, chat and other provider boundaries, production versus demo tenants and scheduled processes remain unverified. Source tests cover imports, security and workflows. Overlay includes communications, chat and visual test files. No execution or deployment evidence inferred. |

**Onboarding gate.** Confirm data classification with the owner before ingesting compliance records. Verify appropriate handling of any sensitive case material, deny cross-organisation reads and exports, audit privileged actions, test concurrent save conflicts and revocation, approve retention and prove independent workspace and document recovery. Use synthetic cases only for rehearsal.

## TimeInvoice.co.uk

**Observed.** Apex and www returned HTTP 200 with Netlify server headers and Next.js asset markers. The www alias targets Netlify and delegation uses registrar-servers.com. These observations do not resolve static export versus SSR, API routes or server execution. Check rendering, PDF generation and scheduled work before choosing a runtime. Benchmark burst invoice generation and attachment downloads if present.

**Unknown.** Canonical repository, dependencies, deployment pipeline, build adapter, environment isolation, data store, Auth, document storage, external payments, mail, tax integrations, tests, backups and restore evidence. Obtain a redacted release manifest, schema and data flow before sizing. No Supabase assumption.

**Onboarding gate.** If processing invoices, verify account separation, unique numbering, rounding and currency, immutable issued documents, accounting retention, recovery of totals and attachments and safe replay of integrations. Demonstrate reconciliation before accepting writes after recovery. Confirm applicable scope with the owner.

## CKEFA1 Studio

No verified repository, domain, hosting account, executable package or deployment record. Stack, persistence, identity, storage, integrations, deployment method, environment isolation, costs, limits, backups, test coverage and bottlenecks are unknown. Request the exact product URL, read-only source and build evidence first. Determine whether assets, project data or background processing exist before choosing services. Measure representative workload and resource peaks.

**Onboarding gate.** Classify customer content and intellectual property, identify access roles and exports, establish retention, validate project isolation and repeatable recovery for each confirmed data class. If stateless, demonstrate a clean rebuild with the correct configuration.

## Evidence intake for every future product

Require named product, engineering and operations owners. Record repository, SHA, lockfile, runtime, build artifact, account and region per environment, DNS and TLS owner, stores and schema, Auth and role matrix, customer boundaries, processor contracts, inbound and outbound dependencies, service limits, last 30 days of usage plus peak windows, invoices, last backup and restore results, incident contact and acceptance reports. Capture references and aggregate metrics only. Block customer onboarding until unknown critical dependencies are resolved, denial and restore checks pass, support is staffed and the owner signs off. Mark a capability inapplicable only with a recorded reason.
