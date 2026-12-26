# TournamentHQ readiness evidence — 26 December 2026

**Integration pending.** Use [the register](readiness-requirements.csv) alongside the [Finance backlog](finance-modernisation.md) and [owner evidence](owner-registration-acceptance.md). The owner’s 07:28 cumulative report supplies the original CR definitions. Historical passes are scoped to the stated fixture or build. A commit may identify a test, historical source or implementation. REC-002 and REC-004 paths are at the listed historical SHAs only. REC-005 handover is at 6a0ae4c. Main 9619822 is the earlier source snapshot. Main 9967e11 incorporates the preview candidate. Neither is a locked consolidated release.

## Crosswalk

- REG-YOUTH and REG-ADULT map to the registration API and age journeys. REG-DRAFT maps to CR-003. Public youth uses six stages. Four stages apply to authenticated individual invitations. The new individual test verifies Back, guardian phone retention, explicit account selection, typed consent, photo request binding and distinct receipt outcomes against mocked RPCs.
- COM-EMAIL maps to REC-007, UAT-006/013 and CR-009. COM-INBOUND maps to FCFS-11. COM-WA maps to FCFS-12 and REC-004. Mailbox actions do not prove availability of historical provider originals. No replay. Both WhatsApp operating models remain deferred.
- CR-007 originally concerned atomic import. Household reconciliation is subsequent scope. CR-008 uses a synthetic rollback fixture, not a full production clone. REG-001–009 descriptions were absent in the report. REG-017/018 and COM-001 were outside release scope.
- Training maps to FCFS-03, RSVP and attendance to FCFS-04, guardians and import to FCFS-02 and REC-001. See the FCFS matrix for handover screen references. Finance designs are linked in the Finance backlog.

## Acceptance boundary

59 check groups. Seven Gherkin files compile to 17 distinct scenarios and 19 planned executions including browser variants. Discovery is not execution. The runner emits coverage.json with direct group associations and tracked files requiring wrapper, indirect coverage or exclusion review. It scans test filename conventions under tests and supabase/functions, not arbitrary scripts. Direct references do not imply full requirement coverage. Group counts, scenario counts, test declarations and assertion totals cannot be added toward the indicative 500 journeys.

- CR-001 failed the CI Deno type check on the candidate at transport.ts line 203. The separate signed handler suite passed six cases. Codex 1 owns thread header validation and provider forwarding. Recheck the integrated source and dependent jobs.
- Initial read-only ledger snapshot had 118 records including 110–113. Codex 1 subsequently confirmed 120 entries through 116 on main 9967e11, Netlify 6b30173b81fe2ec1a3f75ca1. Keep 054 and 059 held. Review 114 and the payments Edge change together. 114 remains held. 115 and 116 are live per Codex 1. No release implied. Do not roll back request readers to versions that expose superseded handles.
- The three reported ACL discrepancies were absent on inspected production objects. Anonymous execution on can_read_admin_notification was present. The function checks identity. No data disclosure established. Codex 1 postflight confirmed anonymous execution denied, authenticated execution preserved and six excess Communications grants removed. Do not apply the disposable fixture to production.
- Synthetic Finance Auth, three receipts, partial and waived balances, currency, six-month report and CSV checks passed locally. Browser and SQL evidence covers preview and independent destination approval. No provider settlement, live sends, device or full portal sign-in acceptance claimed.
- Integrated regression requires a clean common SHA, compatible disposable schemas with synthetic identities and private Storage, no outbound traffic, and an empty dedicated sports Auth fixture. Resolve remaining Codex 1 work before the consolidated run, build, lint, type, dependency and owner gates. See tests/regression/README.md. No owner UAT freeze yet.

Focused clean a474755 run passed finance-db, acl-080, individual-draft and signed-handler. signed-contract failed TS2353. The other 54 groups were intentionally unexecuted. The initial 52000962502 run stopped at disposable startup.

## Accepted traceability checkpoint c9b9598

[Follow-up CI 52001967057](https://github.com/carlossik/bhmff-website/actions/runs/52001967057) started Docker, applied local migrations and prepared the synthetic fixture. The separate check-cr009 job passed archived Email provider protection and mailbox actions. Persistent Drafts and historical provider-original recovery remain open. Both CR-007 and CR-010 steps failed. Codex 1 owns the reported disposable permission discrepancies and CR-001 source correction. These failures do not establish a production defect. Retain the earlier CR-002 through CR-006 and CR-008 evidence.

The [consolidated execution plan](consolidated-regression-plan.md) is pending a common integration SHA. Owner UAT on released functionality is separate from final integrated acceptance.

## Operations snapshot

Daily 2026-12-26 19:00:22.562 UTC (99,033,920 bytes) and anchor 2026-12-24 09:01:18.857 UTC (98,556,838 bytes) matched local SHA-256 sidecars. Six daily archives and one anchor. Task last result 0, missed count 0. Earlier restoration evidence does not verify a fresh restore. Independent key custody, offline copy, private object write and retrieval remain unconfirmed. Prior local Storage API supported internal migration 60 versus hosted 83. No customer data was restored for this test.

Observed database 41,421,971 bytes and eight buckets totalling 69,717,746 bytes by metadata. Local disk roughly 613 GiB free. Hosted quota headroom, alert delivery and incident ownership require confirmation. No paid services or production changes. Codex 1 retains integration and release control.
