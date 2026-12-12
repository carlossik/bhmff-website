# TournamentHQ GitHub Actions security validation

## Existing infrastructure

The current feature branch had the minimal Supabase workflow. Staging commit `0bb8c8f` contains the validated reconstructed legacy schema, original foundation SQL, migration preparation and dependency checks, and PostgreSQL tenant-isolation and youth safeguarding tests. The feature now carries those resources forward. The existing quality workflow still runs build, offline regressions, dependency audit and the configured public staging browser job. The staging performance workflow remains on its established manual and scheduled triggers and requires `THQ_STAGING_URL`.

## Release validation

- GitHub-hosted Ubuntu runs one Supabase stack per matrix entry. The database and Auth jobs receive no production secrets or staging URL. They check the unlinked configuration, reject external Docker configuration and provider credentials, require the expected disposable database container, use `db reset --local --no-seed`, and validate the Auth loopback origin. SQL uses synthetic records and Auth uses reserved example.invalid addresses. The invitation handler runs in-process against real local Auth and PostgREST clients, with provider transport intercepted and recorded in memory. The test exercises a failed send, an explicit resend with the persisted role, recovery verification, password setup and sign-in.
- The migration preflight reconstructs the original staging prerequisites and preserves its checked ordering and narrowly scoped historical fixes. Unique versions are assigned in the disposable runner checkout only. The source migration filenames are unchanged. The test runner applies the delegated foundations and both access guards in a single transaction, with invitation preparation following them.
- One matrix run recreates the manually applied emergency policy ahead of the permanent migration. The other starts without it. Both verify that the permanent player and coach permissions apply and the legacy emergency policy is absent after replacement.
- Each matrix run preserves the earlier real tenant-isolation and youth safeguarding tests. The new SQL tests cover private CRUD, coach access, delegated reads, cross-organisation access, Club Management title denial, suspension and membership reactivation. The concurrent tests use two PostgreSQL sessions and observe the blocked session before releasing the first transaction. They cover membership grants racing organisation-type changes in both orders, and assignment racing deactivation, at read committed and repeatable read where specified by the test.
- No Windows container infrastructure is required. The runner checkout's historical fixes are testing inputs. The production ledger, grants and deployed schema still require separate reconciliation.

## Controlled Git commands

Run these only after approval. The feature checkout already contains staged release files, so review the whole proposed commit. The paths below exclude backup files and historical directories.

```powershell
git branch --show-current
git status --short
git add -- .github/workflows/local-supabase-validation.yml .github/workflows/quality.yml scripts/assert-local-test-config.cjs scripts/ci tests/ci tests/security TOURNAMENTHQ-SECURITY-CI.md TOURNAMENTHQ-SECURITY-RELEASE.md
git add -- src/components/AdminPortal.tsx src/components/admin/AdminHeader.tsx src/components/admin/ClubProfile/ClubProfileWebsiteManager.tsx src/components/admin/Communications/TournamentCommunications.tsx src/components/admin/Users/DelegatedAssignmentsManager.tsx src/components/admin/Users/DelegatedRoleTitleSettings.tsx src/components/admin/Users/UserManagement.tsx src/components/admin/Users/userService.ts src/services/accessControl.ts src/services/participantRepresentativeService.ts
git add -- supabase/functions/invite-admin-user/index.ts supabase/migrations/20261105_participant_representative_assignments.sql supabase/migrations/20261106_delegated_admin_role_titles.sql supabase/migrations/20261107_delegated_assignment_role_guard.sql supabase/migrations/20261211000100_legacy_player_privacy.sql supabase/migrations/20261211000200_delegated_release_guards.sql supabase/migrations/20261211000300_delegated_private_boundaries.sql supabase/migrations/20261211000400_portal_invitation_preparation.sql
git add -- tests/post-demo/database.test.mjs tests/quality/delegated-admin-title.test.cjs tests/quality/delegated-invitations-assignments.test.cjs tests/quality/participant-representatives-foundation.test.cjs tests/quality/tournament-admin-session.test.mjs tests/quality/tournament-invitation-edge.test.mjs tests/quality/tournament-release-db.test.mjs
git diff --cached --check
git diff --cached --stat
git commit -m "Harden TournamentHQ access and validate the release in CI"
git push -u origin feature/participant-representatives
```

Open a pull request from `feature/participant-representatives` into `staging`. Preserve the reconstructed baseline and security jobs if the workflow definitions need reconciliation with staging. The PR runs quality and both Supabase jobs. The same checks run on staging pushes. For a pre-PR manual run, use GitHub Actions → **TournamentHQ local Supabase validation** → **Run workflow**, and select the feature branch. Repeat for **TournamentHQ quality** if needed. On staging, run **TournamentHQ staging performance baseline** manually with the staging ref and confirm `THQ_STAGING_URL` resolves to the agreed staging host before triggering it.

## Acceptance and outstanding gates

- Both Supabase matrix entries complete migration reset, tenant and safeguarding regression tests, release RLS, lock-observed races and Auth recovery with captured invitation delivery.
- Quality passes the build and all offline gates. If a staging URL is configured, the public browser job passes and the performance workflow uploads its baseline artifact. Compare public BHMFF and Petts Wood Vets rendering with the staging expectation.
- The current local checks verified both prepared migration trees and ran 19 selected offline tests successfully. The hosted Supabase jobs and staging checks need a pushed ref. Full deployed Edge worker behaviour, production migration history, live grants and storage review, and the reported TypeScript baseline remain separate release gates. Staging validation authorises no production migration.
