# TournamentHQ infrastructure migration roadmap

[CKEFA company-wide programme](ckefa-programme.md) covers all products. This document retains the TournamentHQ engineering assessment. Only infrastructure planning may proceed alongside registration implementation.

## Owner-approved delivery sequence

This sequence supersedes all earlier delivery orders. Each phase requires explicit owner acceptance before the next phase starts. A deployment or passing test run does not constitute acceptance.

1. **Registration delivery.** Complete remediation, automated acceptance and approved production promotion.
2. **Owner registration acceptance.** Complete personal production UAT and record explicit owner acceptance before Communications starts.
3. **WhatsApp, Email and Communications.** Start after the owner accepts registration. Complete integration, focused end-to-end checks and the owner's personal UAT. Direct registration invitation sending and provider delivery and failure tracking belong here. Live sending requires separate authorisation.
4. **Basketball and multi-sport.** Resume only after the owner explicitly accepts both registration and Communications. Preserve candidate `6587070` and reserved migration `060`. Hold further development, tests and deployment until that gate clears, then follow the controlled production release and UAT process.
5. **Infrastructure.** Complete assessment, migration, disaster recovery and stability improvements. Preserve existing recovery safeguards for approved releases. Hosting purchases, DNS changes and production data migration require separate approval.
6. **Operational readiness.** Complete automated nightly regression, operational readiness and acceptance of outstanding FCFS functional parity. Use focused daytime regression checks and reuse existing tooling.
7. **Bexley Borough FC.** Onboard only after the prior phases are accepted and the owner gives explicit go-live approval. Academy FC remains the sole pilot until then.

Keep the scope focused. Avoid repeating successful tests, buying unapproved services or starting unrelated work. The group assessment includes AssureLinkCompliance. Its implementation needs separate authorisation.

## Historical infrastructure inventory

| Area | Observed baseline | Evidence still needed |
| --- | --- | --- |
| Production source | Main at fa6c9c5, database ledger through 06100. 05400, 06000 and 06200 absent at preflight. | Record immutable application and function release versions at each recovery checkpoint. |
| Supabase database | PostgreSQL 17, EU Central. Logical database size 38,710,419 bytes. 1,027 Auth rows. | Capture 30 days of peak and p95 CPU, RAM, connection utilisation, I/O, WAL and slow-query latency, including an event window. |
| Storage | Eight buckets, 44 object records and 67,432,119 bytes recorded in metadata. | Reconcile object bodies, sizes and checksums. Measure versioned growth, peak traffic and private photo downloads. |
| Supabase services | Auth, PostgREST, Storage and RPCs. Thirty active Functions at inventory time. Extensions include pg_cron, pg_net, pg_stat_statements, pgcrypto, supabase_vault and uuid-ossp. Zero active cron rows at preflight. | Inventory runtime flags and secrets by name and owner, external jobs, retained function revisions, outbound domains, webhooks and actual request/egress telemetry. |
| Netlify | SPA build and redirects, public social-preview Edge handler, registration card PNG and telephone-country functions, custom-domain frontend. | Capture build minutes, requests, data transfer and function invocation counts from the site and billing views. Compare hosted and generated asset URLs, cache rules and previews. |
| Recovery | Provider API reports no listed managed backup and PITR disabled. | Verify an encrypted, current logical recovery point and isolated restoration. Verify object binaries, key recovery, platform configuration and off-site retention separately. |

Size observations are point-in-time values. They do not establish peak capacity or the cause of another project's suspension. Capture Supabase Database Health and Reports and Netlify account Usage before sizing. Collect metadata and aggregates without recording patient, safeguarding or customer payloads. [Supabase reports](https://supabase.com/docs/guides/observability/reports) · [Netlify billing](https://docs.netlify.com/manage/billing/overview/)

## Proposed architecture

- Run a pinned Docker supabase-compatible stack for PostgreSQL, Auth, PostgREST, gateway, Storage and Edge Runtime. Include Realtime only where actually used and keep Studio, database and admin metrics on a private management network. Use a tested pooler and cap service and background connections. Self-hosting transfers patching, backups, logging and incident response to CKEFA. [Supabase self-hosting](https://supabase.com/docs/guides/self-hosting) · [Docker deployment](https://supabase.com/docs/guides/self-hosting/docker)
- Run the existing frontend build behind a static HTTP service. Port the Netlify redirects, registration share-card images, crawler Open Graph metadata and country hint behind the existing route contracts. Rehearse custom domains, TLS, fonts and image rendering. Use Cloudflare DNS, TLS and caching after approval, with private and token-bearing responses excluded from shared caches. Restrict origin ingress and rate-limit sensitive public routes.
- Keep registration photos, consent-controlled assets and other restricted bodies in private S3-compatible buckets. Maintain existing identifiers, content type and metadata. Validate signed URL expiry, cross-club denial and object checksums. Public assets use separately scoped buckets and cache rules.
- Restore Auth identities and password hashes without putting credentials in Git or logs. Test synthetic login, refresh and recovery credential rotation. Review JWT issuer and session cutover explicitly. Restore RLS, grants, functions, triggers and migration history against a compatible schema before exposing APIs. Compare grants with managed defaults on both sides. [Restore a platform project](https://supabase.com/docs/guides/self-hosting/restore-from-platform)
- Deploy Edge functions as versioned artifacts. Inventory retry, idempotency and provider signing settings, cron and external callbacks. Rehearsal starts with workers, outbound SMTP, WhatsApp, Stripe and all provider callbacks disabled. At cutover activate only approved workers and avoid parallel consumers.
- Use GitHub Actions for build, focused release checks and approved deployment with environment protection and rollback artifacts. Nightly regression, quality email, encrypted off-site backups and restore drills are separate jobs with separate credentials. Keep full regression out of daytime release gates.
- Use per-application and per-environment identities, databases, buckets, networks, quotas, deployment credentials and observability labels. Apply CPU, RAM, process, I/O, connection and queue limits. Put workloads with different risk or saturation on separately sized hosts. Share deployment and recovery tooling across CKEFA while retaining separate data planes and blast radii.
- Collect service-level metrics for latency, errors, resource saturation and backup age. Send sanitised structured logs, slow-query fingerprints and deployment/backup events to a central sink with retention controls. Keep secret values, request bodies, Auth tokens and private document links out of logs. Alert on storage nearing quota, CPU/RAM sustained pressure, connections, WAL/archive lag, worker backlog and failed recovery drills.

## Capacity and cost gates

For a disposable Academy rehearsal, start sizing at 4 vCPU, 8 GB RAM and 80 GB SSD as a test assumption. Benchmark shared and dedicated compute. Keep backup storage separate and size restore space for two live database copies, object versions, staging and WAL. Record headroom through a realistic registration window, concurrent dashboard calls, match actions, private uploads and deliberate spike loads, then adjust the baseline. Use the existing account quotas and retention requirements to select a region and plan.

Planning allowances before quotes are £35–£80 per month for a modest single-region production pilot, plus £15–£45 for separate staging or a second recovery host. Allow £80–£180 per month for a stronger isolated production and recovery topology. These are budget assumptions, excluding VAT, support labour, payment and messaging charges. Replace them with dated line-item quotes before any purchase. Price compute, disks, IPv4, snapshot overhead, log retention, external egress, CI minutes, and storage requests separately. At the published new-subscription R2 Standard rate, 50 GB of stored backups projects to US$0.925 per month before request charges or free allowance. That is an illustrative storage calculation, not a provider selection. [Cloud capacity options](https://www.hetzner.com/cloud/) · [R2 pricing](https://developers.cloudflare.com/r2/pricing/)

## Recovery and cutover

1. Take a current encrypted PostgreSQL recovery point and separate roles/configuration and object inventory. Record archive matching, extension prerequisites, custody and restore evidence. Export object bodies with least-privilege read access, compare direct checksums and store encrypted manifest plus recoverable keys under independent access controls.
2. Rehearse on isolated, production-equivalent disposable infrastructure. Keep endpoints private, block provider egress, strip scheduled work and test restore-time Auth/RLS, Ledger, migrations, Storage access and referential integrity. Set proposed targets of a 24-hour recovery point for nightly backups and a two-hour recovery time pending measured rehearsal and approval. Shorter recovery point objectives require tested WAL archiving or a continuous replication design.
3. Trial the Academy workflows with synthetic fixtures covering mobile registration, guardian reconciliation, private photo access, communications in simulated mode, Finance, football and basketball. Run focused recovery and representative load checks. Reuse accepted workflow evidence where behaviour is unchanged. Complete automated nightly regression in phase 6 after infrastructure acceptance. Publish evidence and deficiencies for approval.
4. Agree a bounded write-freeze window, TTL and rollback thresholds. Restore the initial copy in advance. Freeze production writes only during the approved cutover, take a final consistent snapshot plus object delta, verify schema, ownership, ledger and checksums, then shift traffic. Keep callback activation and scheduled jobs under explicit flags.
5. If smoke checks fail before accepting writes, route back to the prior frontend/database and keep workers disabled. After accepting writes, reconcile any new transactions and object changes before switching authority. Avoid two writable systems. Retain the previous service and archives through the approved verification window. Retire legacy endpoints only after sign-off.

Production hosting, DNS, data migration, activation and spend require the separate owner approval specified for this programme.
