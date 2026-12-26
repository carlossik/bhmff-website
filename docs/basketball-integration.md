# Basketball · controlled local integration

The Academy-only pilot starts disabled. After verified recovery and coordinated release approval, a database operator can enable the single row in contest_private.basketball_pilot. It accepts only the Academy organisation UUID and is independent of registration. Managers enter via Match Centre → Basketball pilot. Assigned officials use Results. Football remains the default.

For immediate shutdown, run the following as the authorised database operator. The lock serialises shutdown with the contest RPC. Verify one row returned. This withdraws publication and preserves all records. Restoring access requires deliberate republication.

```sql
begin;
select pg_advisory_xact_lock(6000,60);
update contest_private.basketball_pilot set enabled=false returning organisation_id,enabled;
commit;
```

Phase 2 uses the portal. Create a basketball league, group competition or knockout in Competitions. Add competition teams and a venue, select the competition, then use Auto Fixture Generator. Approving the first draw creates revision 1. Revisions before scoring retain fixture IDs. Once a result exists rules are frozen. Only assigned officials and managers may confirm. Only managers can correct before downstream knockout rounds and republish. Public scores never include the shot log.

## Integration checks

Use a disposable local Supabase stack with schema-only application objects and native Auth, Storage and PostgREST. Restore as the local schema administrator, preserving ownership. Compare source and target default ACLs, RLS flags, policies and expanded grants before loading 060 as postgres. A successful dump replay alone can leave extra grants from local default privileges. Reconcile only differences in the disposable target. Never point the test at a live database.

Run tests/multi-sport-auth.cjs with Node on a fresh thq-contest-060-uat stack using local CLI API_URL, ANON_KEY and SERVICE_ROLE_KEY. It requires empty Auth and port 58321, creates synthetic accounts and leaves the fixtures for inspection. The older SQL test is a separate alternative for an empty schema clone named thq_sport_phase2.

## Revision and booking behaviour

The draw token is an optimistic concurrency check on the whole competition. The RPC serialises mutations before reading it and rotates it after a successful write. A stale editor must reload, even if a different fixture changed. Before scoring, approved revisions repoint the existing bookings without changing fixture IDs. Confirmed scores freeze rule changes. Corrections append a version, require republication and cannot silently change a downstream knockout.

Detailed scoring requires a unique organisation season label matching the competition season. The revision stores the season ID. Roster and shot validation require active registered membership for that season and team. Configured eligibility checks use the existing authorised service. If the caller lacks that authority, detailed scoring is unavailable. No participant, appearance or attendance records are created.

## Review before promotion

Reconcile the ledger and confirm the local schema and configuration still match the approved production baseline. Confirm the court inventory, organisation membership and roster season boundaries with the primary session. Review role grants, published projections and scheduling concurrency. No changes to entry candidate 054. Stage a database backup and run the focused tests before any separately approved deployment.

Deploy database and UI together during a controlled window. Roll back by disabling access to the new workflow and restoring the prior application while retaining restrictive policies and all revisions. Avoid routing managed contests through football forms. If a database rollback is required, pause writes and export and reconcile affected fixtures, scores and audit records before restoring from the verified backup. Do not drop historical records.
