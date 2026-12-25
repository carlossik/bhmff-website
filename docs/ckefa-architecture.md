# Shared architecture, security and continuity

[Programme](ckefa-programme.md) • Proposed design only

## Deployment boundaries

Each product and environment gets a dedicated release pipeline, service identities, private network, database, identity issuer and audience, buckets, key material, queue, evidence store and backup destination. Share reviewed templates, typed test helpers and aggregated health signals. Do not share customer databases, schemas as a substitute for product separation, service keys, sessions or login federation. Require architectural approval for any exception.

Public DNS → TLS proxy → product frontend and API gateway → application and scoped worker → private product database and storage. Route only declared hosts. Restrict origin access, automate certificate renewal with expiry alerts and keep administration on a private access path with MFA. Deny cross-product ingress and egress by default. Use separate accounts or VMs when a shared kernel or operator would violate the security boundary. A Compose network alone cannot contain host compromise.

Within a product, derive tenant and role from verified membership. Enforce at API, database and object levels. Scope background jobs, caches and exports by tenant. Restrict privileged RPCs, pin search paths, review grants including defaults and test direct access. Use short-lived signed downloads for private media. Separate public static content and disable shared caching for sessions, invitations, personalised previews and private responses.

Require named administrators, time-limited elevation, logged emergency access and quarterly reviews. Prefer the approved provider's secret store and workload identity. Keep secret references in deployment records and values out of images, source, IaC state, tests and logs. Rotate separately on compromise and rehearse revocation. Review processors, region, lawful purpose, retention, deletion and high-risk processing with the data owner before movement. Limit non-production to synthetic or approved anonymised data. See [OWASP secrets guidance](https://cheatsheetseries.owasp.org/cheatsheets/Secrets_Management_Cheat_Sheet.html).

## Technology decision matrix

| Choice | Recommendation | Trade-off and evidence needed |
| --- | --- | --- |
| Managed hosting | Keep current services during discovery | Least operational change. Measure quotas, provider lock-in, outage history and restore access. |
| Hybrid | First option to rehearse | Move a stateless service or worker while retaining managed state. Measure network latency, egress and two-provider response burden. |
| Docker and Compose | Pin images by digest, build once, overlay environment configuration, set health checks, limits and persistent volumes | [Compose production guide](https://docs.docker.com/compose/how-tos/production/). One host is a failure domain. Require a tested rebuild or independent standby before accepting availability targets. |
| PostgreSQL and Supabase | Retain PostgreSQL for existing relational workloads. Rehearse a separately pinned Supabase stack only where needed | Plain PostgreSQL cannot supply Auth, gateway, object APIs or function runtimes. Check versions, RLS, pooling, extensions, connection headroom and recovery labour. |
| S3-compatible storage | Per-product private buckets with version and lifecycle rules, separate immutable recovery copies where approved | Verify conditional writes, multipart upload, checksums, ownership, CORS and signed URLs. Measure retrieval and egress. |
| Proxy and TLS | Retain managed edge first. Compare Caddy or an existing supported proxy for self-hosting | Prove redirect and cache parity, certificate renewal, request limits, preview isolation and rollback. |
| Background work | Reuse transactional outbox or leased PostgreSQL jobs with deduplication, bounded backoff, dead-letter review and per-tenant quotas | Add a dedicated broker only if measured queue age, throughput or database contention breaches objectives. |
| Infrastructure as code | Version Compose and provider configuration. Evaluate OpenTofu for repeatable resource plans | Split state, encryption and access by environment. Require reviewed plans, drift detection and restore tests. Avoid storing secret values in state. |
| MongoDB | Defer | No demonstrated document query or write bottleneck. Profile JSONB first. Separate consistency, backup and skills cost. |
| Hadoop | Defer | No measured distributed batch requirement beyond ordinary reporting. Benchmark database queries and object-based exports first. |
| Kubernetes | Defer | Reconsider only with sustained multi-host scheduling, availability or rollout constraints and staffed control-plane support. |

## TournamentHQ dependency exit tests

Use the [Supabase restoration guide](https://supabase.com/docs/guides/self-hosting/restore-from-platform) as a starting point. Require actual parity for the deployed versions. Each row adds a release obligation and an operational cost.

| Dependency | Replacement rehearsal and cost driver | Reversal before accepting writes |
| --- | --- | --- |
| Database, RLS and PostgREST | Match roles, ownership, default ACLs, triggers, extensions, RPC output, ledger and API schemas. Budget I/O, pooling, patching and WAL. | Keep original writer authoritative until reconciled. Discard failed isolated targets. |
| Auth | Match identities, password verification, email flows, callback allowlists, session refresh, issuer and signing rotation. Plan reauthentication and support. | Route to old issuer with original configuration retained securely. Revoke incompatible sessions. |
| Storage | Reconcile metadata with bytes, signed links and negative reads. Verify fresh writes and deletes using compatible API. Budget versions, restore space and transfers. | Route reads back to original store and retain both inventories. |
| Edge Functions and webhooks | Pin runtime, dependencies, gateway JWT policy, timeouts and secrets by reference. Simulate signature verification, duplicates, retries and provider errors. Budget worker and callback monitoring. | Restore each exact prior artifact and routing separately with dispatch paused. |
| Realtime | Verify publication membership, RLS, reconnect, event ordering and stale token rejection for admin notifications. Measure sockets and replication lag. | Return subscriptions to original service, refresh from canonical rows. |
| Scheduled work | Inventory provider jobs, database cron, CI timers and external calls. Measure retries and queues. | Pause target, reconcile leases and event IDs, resume only the original scheduler. |
| Netlify build, preview and edge | Reproduce SPA deep links, preview expiry, robots policy, edge social cards, font assets and country hint. Verify OAuth URLs, TLS, DNS, CDN invalidation and private cache exclusion. Budget preview builds and traffic. | Retain immutable previous frontend, aliases, certificates and prior DNS values through TTL and rollback window. |

After any new writes, freeze both paths, reconcile transaction IDs, object versions and provider events, obtain incident-lead approval and reopen only one authoritative writer. Never switch back blindly.

## Continuity targets for owner review

RPO is tolerable data loss and RTO is elapsed time to safe service restoration. Values are proposed engineering targets, not demonstrated service levels or statutory retention periods. Archive schedules cover recoverability. Agree business record retention, holds and deletion separately.

| Product | Proposed RPO / RTO | Proposed encrypted restore points and proof |
| --- | --- | --- |
| TournamentHQ | 24 h / 2 h initially. Assess 15 min RPO during live events. | Preserve local 14-day minimum and anchor. Target 30 daily and 12 weekly independent copies. Check fixtures, registration, ledger, Auth and media. |
| AssureLinkCompliance | 4 h / 4 h | Six four-hour points per day for seven days plus 30 daily. Reconcile workspace revisions, membership, invitations and document access. |
| TimeInvoice | 1 h / 4 h if transactional | Hourly for 48 h plus 30 daily and 12 monthly subject to approval. Reconcile issued numbers, totals, documents and payment references. |
| CKEFA1 Studio | 24 h / 8 h provisional | 14 daily and four weekly. Test representative asset and project recovery if applicable. |
| Future products | No inherited SLA | Owner sets maximum loss, downtime, retention and proof before onboarding. |

Daily dumps alone cannot meet shorter objectives. Cost and test WAL or equivalent point-in-time recovery with versioned object capture before committing to them. Keep independent encrypted copies under separate administration, offline recovery material with designated custodians and audited replacement access. Verify retrieval without the original workstation. Document recovery tooling, images, configuration and external dependencies independently.

1. For each capture record UTC boundaries, versions, ledger, object inventory and authenticated checksums. Use a consistent database snapshot and reconcile object version deltas, retry or quiesce on changes. Record integrity separately from independent retention.
2. Monthly sample a restore and quarterly rehearse full recovery plus after material changes. Retrieve independently, recover keys, restore isolated with egress blocked, verify database, access and object round trips. Record actual lost interval, elapsed time, operator and unresolved differences. Never mark a checksum-only job as recovered.
3. For host loss rebuild from pinned artifacts. For deletion recover the smallest affected scope into quarantine and reconcile newer valid writes. For provider outage invoke approved alternate routing only after a healthy restore. For compromise preserve evidence, isolate identities, rotate secrets, use a known clean checkpoint, review exposure and route notification decisions to the incident and data owners.
4. Require application owner validation, duplicate prevention and controlled reopening. Record the timeline and remedial actions. Resume dispatch only with explicit authority.

## Private CKEFA Operations Centre

Start with approved CI reports, provider metrics, deployment manifests and local backup status. Future product collectors push allowlisted summaries with scoped write-only identities into separate product partitions. A private read-only dashboard exposes aggregated company trends and authorised product views. No central production database or cross-product user access. Apply MFA and audit dashboard access.

- Health view shows availability, latency, errors, CPU, memory, I/O, pool saturation, storage, egress, replication and queue lag. Security view shows privilege changes, access anomalies and certificate expiry.
- Recovery view separates capture, integrity, independent copy, key retrieval and last restore with measured RPO/RTO. Missing or stale telemetry is unknown. Flag age beyond the approved RPO, failed restore, unexpected drift or cross-tenant exposure immediately to the named duty owner.
- Release and quality views correlate artifact digest, environment, ledger, UAT decision, executed tests, failures, blocked cases, flaky retries and defect age. Cost view compares invoices, forecast and utilisation with approved caps. Readiness shows each unmet requirement and dated owner decision. No automatic activation.
- Proposed event fields are product, environment, UTC time, check, result, aggregate value, release reference, evidence expiry and responsible role. No payloads, addresses, customer identifiers, tokens or raw media. Keep detailed logs product-local, redact before ingestion, propose 30 days for diagnostics and 12 months for aggregate trends pending policy review. See [OWASP logging guidance](https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html).
