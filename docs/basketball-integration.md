# Basketball · controlled local integration

Phase 2 uses the portal. Create a basketball league, group competition or knockout in Competitions. Add competition teams and a venue, select the competition, then use Auto Fixture Generator. Approving the first draw creates revision 1. Revisions before scoring retain fixture IDs. Once a result exists rules are frozen. Only assigned officials and managers may confirm. Only managers can correct before downstream knockout rounds and republish. Public scores never include the shot log.

Run node --test tests/multi-sport.test.cjs. In a fresh disposable schema-only clone named thq_sport_phase2, load the reserved 060 migration then tests/multi-sport-local.sql using psql. The script seeds fictional teams and profiles once. Acceptance mutations roll back. Never target a live database.

## Review before promotion

Reconcile the ledger and test against the complete baseline including storage policies, real local Auth and PostgREST. Confirm the court inventory, organisation membership and roster season boundaries with the primary session. Review role grants, published projections and scheduling concurrency. No changes to entry candidate 054. Stage a database backup and run the focused tests before any separately approved deployment.

Deploy database and UI together during a controlled window. Roll back by disabling access to the new workflow and restoring the prior application while retaining restrictive policies and all revisions. Avoid routing managed contests through football forms. If a database rollback is required, pause writes and export and reconcile affected fixtures, scores and audit records before restoring from the verified backup. Do not drop historical records.
