# TournamentHQ security release

## Status

Local release candidate. Keep the production emergency guard active. No production changes or provider requests were made during implementation. Production verification supplied by the operator found 0 legacy players, 0 legacy coaches, 23 club players and 19 club squad memberships. Anonymous reads of both club tables returned zero rows. The counts describe the observed database state and role. Historical exposure, authenticated paths, and the live function and storage inventory require separate verification.

## What changed

- Legacy player and coach CRUD now requires an active profile, active organisation membership, active organisation and a scoped administrator role. The migration removes the named permissive policies and anonymous table and column grants. The new restrictive policy also narrows any retained permissive policy.
- The deployed `can_read_private_club` helper keeps its existing definition. The tracked callers are the `private_club_names` policies on `club_players`, `club_squad_members`, `club_results` and `club_goals`. A companion restrictive policy on those relations excludes delegated-only memberships and requires active profiles and organisations for membership access. Existing active platform administrator access remains available. Trial tables receive a corresponding restriction. Review live dependencies before applying.
- Reviewed public scorer and result views and the Club Management public-data RPC in the tracked privacy migrations. They project sporting data and use separate name visibility controls. A synthetic database test applies the latest tracked club display migrations and confirms approved veteran names and scores, youth redaction, and omission of sensitive fields. The production Petts Wood configuration and response still require verification. The legacy player and coach paths have no references from tracked application queries or tracked public migrations after their initial policies. Review deployed views, functions, API endpoints and service-role queries separately.
- The delegated access path uses a database foreign key for the organisation-type invariant, locks on assignment writes, and cleanup on role revocation, membership deactivation or profile deactivation. Deployment deletes prior representative assignments because their membership continuity cannot be established from the existing schema. Record and review these assignments before deployment, and recreate approved assignments individually. Suspension hides active assignments while the organisation is suspended.
- Private boundaries cover the reviewed broad membership policies for clubs, teams, venues, competitions, the membership directory, communications and acquisition. Approved published competition and team data retain a public read path. Existing role-based team match access stays separate. The dashboard uses a narrow assignment projection and the organisation switcher retains independent administrator memberships.
- The invitation handler validates the inviter and organisation before account creation or mail operations. Preparation rechecks the inviter and recipient or requested role in a transaction, with membership, any competition official assignment, and pending delivery tracking saved together. A resend reads the current membership role. Duplicate preparation leaves the existing membership intact. A mail failure leaves the invitation pending for explicit retry. Mail and database operations use separate transactions, so a lost provider response can make the delivery outcome uncertain. Auth accounts created before a failed preparation can be found by verified Auth email on a subsequent attempt. Setup links must return to the configured portal origin.

## Migration order and gates

1. Reconcile local migration files with the live migration ledger, including migrations with versions shared by multiple files, migrations under the nested directory, manual releases and the emergency player policy. Compare live object definitions and ACLs with the reviewed schema. A missing object alone cannot establish migration history.
2. Verify the prerequisites for `20261211000100_legacy_player_privacy.sql`. Confirm the two legacy tables and their `organisation_id` columns, profiles and membership status columns, the active platform administrator table, the four Club Management relations, and the current emergency policy. Inspect known public views, SECURITY DEFINER RPCs, storage and service-role paths first. On an isolated database apply this migration both with and without the emergency guard. The migration creates stronger restrictive player protection and narrows privileges before dropping the emergency policy inside the same transaction. This privacy migration can be released independently after review.
3. Reconcile `20261104_participant_terminology.sql` through `20261107_delegated_assignment_role_guard.sql` and the prerequisites for the delegated guard. Confirm the `public.organisation_type` enum, membership and club composite keys, assignment source constraints, active-status fields, existing billing/acquisition and communication relations, and table ownership and privileges. Export representative assignments and check for any `delegated_admin` rows outside competition organisers. The new foreign key intentionally fails on incompatible rows. Resolve discrepancies through a separately approved forward-only correction.
4. In the isolated environment, prepare the delegated release transaction using only the reconciled, pending historical statements followed by `20261211000200_delegated_release_guards.sql` and `20261211000300_delegated_private_boundaries.sql`. Use one outer transaction for the reviewed statements, removing only their individual transaction wrappers in the temporary execution bundle. Preserve the source migration files. If the role already exists, inspect current availability and contain any gaps before enabling delegate creation. Keep the invitation and assignment entry points unavailable until both guards commit. Have the release operator review ledger handling for the approved execution bundle before any release.
5. Apply `20261211000400_portal_invitation_preparation.sql` before deploying the matching invitation handler. Confirm `auth.users`, profiles, the unique membership key, `portal_invitations_send_count_check` and competition team official assignment prerequisites. Test both branded link generation and Supabase SMTP fallback using a local capture service or mocked provider. Check account confirmation as well as password setup. After approval, release database changes, then the Edge Function and application. Verify after each stage and enable delegated invitations only once the acceptance matrix passes.

## Local acceptance steps

1. Run `npm run build` and `node node_modules/typescript/bin/tsc --noEmit`. Run the offline steps listed under **Build and offline regression** in `.github/workflows/quality.yml`. The type checker still exits with the baseline issues recorded below.
2. Start or provision a disposable Supabase stack with a synthetic schema and mail capture. Verify API URL, database hostname and project reference are for the disposable stack before applying SQL or running browser/API tests. Use a test portal HTTPS origin and configure that exact allowed origin in Auth and the handler. Use synthetic users and use an SMTP capture service or mocked provider. Keep outbound production-provider access disabled.
3. Apply the reconciled sequence, then test as anonymous, authenticated outsider, organisers in each of two tournaments, Club Management staff, an assigned match official, and a delegate. Verify legacy direct reads and attempted insert, update, delete and cross-tenant moves. Check sensitive columns explicitly and verify the two club raw tables, views, RPCs, storage URLs and backend responses. Repeat after suspending the organisation and deactivating the membership and profile.
4. With two SQL sessions on the disposable database, race a delegated membership insert or update against a move to Club Management. At most one incompatible change may commit. Race reassignment against membership revocation and verify that reappointment does not restore the removed assignment. Repeat at read committed and repeatable read. Verify invalid club grants, direct title updates and cross-tenant assignments fail while a competition super admin can save a title and see it in the role picker.
5. Sign in as an existing administrator and switch between Club Management and Tournament Administration. Sign in as a user who is a delegate in one organisation and an administrator in another. Verify the delegate sees only their approved assignment list with no competition admin navigation and the independent administrator role still works on switching. Verify the five terminology values in tournament administration and inspect fixtures, squads, trial management and result/scorer editing in Club Management.
6. Exercise invitations with a captured new setup message and resend. Test a mock delivery failure, verify an unsent invitation with a single membership, then resend and confirm exactly one durable membership and the persisted invitation role. Verify no email attempts for unauthorised callers, Club Management delegate grants, revoked/suspended memberships or foreign redirects. Exercise existing administrator and match official invitations, including assignment selection.
7. Compare Petts Wood Vets public scorer names and results before and after the isolated release using synthetic equivalents of the verified production configuration. Check one explicitly approved adult name and an unapproved youth name. Inspect responses for registration, date of birth, emergency contact and medical fields. Check public score rendering for both tournament and club pages.

## Production verification and rollback

Request a read-only inventory of relation owners, RLS flags and policies, table and column ACLs, view ownership and security options, security-definer definitions and execute grants, exposed schemas, storage buckets and object policies, and service-role callers. Search dependencies and function bodies for references to the legacy and Club Management tables and to membership helpers. The tracked `club-player-photos` bucket is public; public object URLs and historical uploads need specific safeguarding review alongside the current name and photo projection. Reconcile any additional deployed paths, object grants or policies before enabling delegated access. Review any relevant historical logs under the organisation's incident process.

On application or invitation-handler regression, close the affected entry point and restore the last compatible application or handler only after checking schema expectations and authorization. Prefer fixing the release forward. Keep legacy player and coach protections and the organisation-type invariant in place. If privacy SQL must be superseded, establish replacement restrictions and verify effective access in the same transaction before removing a restrictive policy. Never restore the public player/coaches policies or anonymous sensitive grants. Restore reviewed assignment records individually after current memberships are verified. Retain pending invitation state to support controlled retries.

## TypeScript baseline

28 diagnostics before the release changes and 26 after. Two isolated repairs correct dialog prop names and the required open flag, and replace a string method outside the configured target with a compatible equivalent.

| Remaining diagnostics | Count | Root cause |
| --- | ---: | --- |
| Competition teams | 7 | Table uses status, publication, group and seed/squad attributes absent from the shared entity contract. |
| Fixtures and match availability | 6 | Form initialization and hydration lag required fixture fields. Bulk update has no matching service method. The modal union is insufficiently narrowed, the table caller supplies an obsolete prop, and availability omits match format. |
| Organisation website settings | 1 | Branding manager references the public site field outside the administrator organisation projection and type. |
| Tournament generator | 3 | Missing referee fields, lost null narrowing and a venue array passed into a boolean parameter. |
| Public components and shell integration | 5 | Fixture list and team palette call sites, AdminPage theme provider and OfficialsPage props drifted from component contracts. |
| Rules engine and theme variables | 4 | Rules engine exports and entry point disagree. CSS variable shape mixes legacy and current token contracts. |

The fixture bulk-update, rules resolution, public/theme contracts and team read models need dedicated review of caller behavior. No compiler settings were relaxed.

## File inventory

Modified in this implementation

- `.github/workflows/quality.yml`
- `src/components/AdminPortal.tsx`
- `src/components/admin/AdminHeader.tsx`
- `src/components/admin/Users/DelegatedRoleTitleSettings.tsx`
- `src/components/admin/Users/UserManagement.tsx`
- `src/components/admin/Users/userService.ts`
- `src/services/accessControl.ts`
- `supabase/functions/invite-admin-user/index.ts`
- `tests/post-demo/database.test.mjs`
- TypeScript-only repairs in `src/components/admin/ClubProfile/ClubProfileWebsiteManager.tsx` and `src/components/admin/Communications/TournamentCommunications.tsx`

Created in this implementation

- `TOURNAMENTHQ-SECURITY-RELEASE.md`
- `supabase/migrations/20261211000100_legacy_player_privacy.sql`
- `supabase/migrations/20261211000200_delegated_release_guards.sql`
- `supabase/migrations/20261211000300_delegated_private_boundaries.sql`
- `supabase/migrations/20261211000400_portal_invitation_preparation.sql`
- `tests/quality/tournament-admin-session.test.mjs`
- `tests/quality/tournament-invitation-edge.test.mjs`
- `tests/quality/tournament-release-db.test.mjs`

The existing index contains changes staged before this work. Review the staged and unstaged diffs together with the eight new untracked release files. The unrelated backup files and historical directories were preserved.

## Executed verification

- The offline workflow selection passed 86 of 86 tests. This includes 12 added behavioural checks using in-memory PostgreSQL or mocked API and mail clients, as well as the existing static assertions. The production Vite build passed with a bundle-size warning.
- TypeScript reported 26 remaining diagnostics. Full-stack Supabase Auth, actual browser login, mail capture and multi-session PostgreSQL race checks remain pending because the local Docker engine was unavailable. Production reconciliation, Petts Wood configuration checks and review of deployed storage and service-role paths are also open release gates.
- Git checks passed. The existing tracked diff against HEAD includes 19 files, with 881 insertions and 504 deletions, including changes already present at the start of this work. The eight new release files are untracked and outside that diff.

## GitHub Actions acceptance update

Use the staging-derived disposable GitHub Actions infrastructure for Supabase and PostgreSQL acceptance. The workflow and its approval-dependent Git commands are recorded in TOURNAMENTHQ-SECURITY-CI.md.
