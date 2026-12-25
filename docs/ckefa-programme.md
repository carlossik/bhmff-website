# CKEFA Software Solutions Ltd strategic infrastructure programme

**Decision proposed.** Retain existing managed production services. Standardise release evidence, quality tooling and recovery procedures first. Evaluate a hybrid deployment against measured traffic before assuming responsibility for database and identity operations. Reuse patterns and templates across products. Each product retains its own runtime, data and access boundaries.

| Programme record | Decisions and evidence |
| --- | --- |
| [Inventory and application assessments](ckefa-inventory.md) | Evidence, gaps and product-specific onboarding gates |
| [Architecture and continuity](ckefa-architecture.md) | Technology choices, dependency migration, isolation, disaster recovery and private Operations Centre |
| [Quality and release standards](ckefa-quality-release.md) | Cucumber, Playwright, TypeScript, nightly reporting, v94 safeguards and rollback |
| [Cost comparison](ckefa-costs.md) | Monthly scenarios, labour sensitivity and investment criteria |
| [Original roadmap](strategic-infrastructure-roadmap.md) and [recovery backlog](strategic-infrastructure-backlog.md) | TournamentHQ baseline, custody limits and Storage compatibility issue |

## Owner control and delivery order

Only assessment and planning run in parallel. Registration remains the sole active implementation. **Stop at every phase boundary for explicit owner acceptance.** Passing checks, deployment, an elapsed date or this plan cannot advance a phase.

1. Complete registration remediation, automated acceptance and controlled promotion through the primary workstream.
2. Obtain the owner's personal registration UAT and explicit acceptance.
3. Complete Communications, email and WhatsApp integration, end-to-end checks and owner UAT. Live sending requires separate approval.
4. Resume basketball and multi-sport only after both preceding workstreams have owner acceptance and the owner explicitly resumes it. Preserve candidate `6587070b69e94c9bf0c74550fc4e65c593dc8955`. No development, testing or deployment while held. Confirm physical safeguards, baseline and ledger before separately approved controlled release and UAT. Keep 060 unapplied and 054 separately held during the pause.
5. Complete infrastructure transformation, recovery and stability acceptance using the stages below.
6. Complete automated nightly regression, operational readiness, remaining functional and FCFS parity acceptance.
7. Require explicit Bexley Borough FC go-live approval before onboarding. Academy remains the only pilot.

This order splits registration delivery from personal acceptance. Existing product approvals do not confer approval for another product. No provider purchase, production change, scheduled job or customer activation follows from this assessment.

## Migration stages within phase 5

| Stage | Owner and entry | Exit evidence and stop condition |
| --- | --- | --- |
| Discovery | Product lead, current evidence only during planning | Resolve inventory blockers, processor locations, 30-day cost and usage, peak forecasts, support rota and owner-agreed objectives. No sizing decision from a snapshot. |
| Design review | Platform lead after phase approval | Compare managed, hybrid and isolated Compose. Approve one product and environment at a time. Record budgets, fault domains, cutover window, rollback thresholds and owners. |
| Isolated rehearsal | Operations and QA with separate authorisation | Rebuild from pinned artifacts, recover data with no provider egress, verify role matrix and critical paths. Compare recovery, cost, peak latency, throughput and error rates with agreed limits. Stop on any scope leak, missing object or inconsistent totals. |
| Controlled pilot | Release lead after rehearsal acceptance | Start with a reversible stateless component. Rehearse routing back. Migrate workers separately with one active consumer. Leave stateful services managed unless a separate recovery and failover review passes. |
| Stateful cutover if justified | Data owner and incident lead after explicit approval | Follow [cutover procedure](strategic-infrastructure-roadmap.md#recovery-and-cutover). Quiesce writes and callbacks, reconcile final deltas and designate one writer. Abort on drift. After new writes, reconcile before any failback. |
| Stabilise and review | Operations lead | Observe an agreed peak event and backup/restore cycle. Compare service objectives and actual cost. Retain original service until independent replacement validation, signed acceptance and explicit retirement approval. Reassess separately for every product. |

## Risks and dependencies

Priority reflects potential impact, not observed incident frequency.

| Priority / risk | Accountable role | Required evidence or response |
| --- | --- | --- |
| Critical — Communications bundle drift | Release lead | Fresh live bundle comparison for each function including shared imports. Block unexplained differences. |
| Critical — tenant or environment crossover | Security lead | Separate trust boundaries, negative tests, privilege review and no production credentials in previews. |
| Critical — recovery depends on one site or operator | Recovery custodian | Independently retained archive and key, second-machine restore, outage drill and measured recovery. |
| High — older Storage API rejects writes | Database lead | Resolve [write incompatibility](strategic-infrastructure-backlog.md) before any stateful cutover. |
| High — undocumented runtime or deployment | Each product lead | Obtain missing canonical sources, release metadata and configuration inventory. Defer affected migration. |
| High — duplicate messages or financial writes | Integration lead | Replay tests, durable idempotency records, queue drain and one writer. |
| High — capacity, maintenance and support underestimated | Operations and finance | Obtain invoices and engineering time, benchmark recovery and peaks, reject options without staffed incident cover. |
| High — evidence or dashboards expose customer data | QA and security | Test redaction and role separation. Reject raw payloads and unrestricted artifact access. |
| High — false readiness | Product owner | Explicit phase decisions, dated evidence and visible blocked or unsupported scenarios. No automatic go-live. |
