# Academy registration production pilot

The registration branch is an approval candidate. The production foundation and the pilot gate must be installed together, with the pilot table left empty. Apply only missing migrations after comparing their names and contents with the production ledger.

| Order | Migration |
| --- | --- |
| 1 | `20261220002800` registration foundation and private photo policy |
| 2 | `20261220002900` invitation delivery tracking |
| 3 | `20261220003000` review decisions |
| 4 | `20261220003100` age eligibility |
| 5 | `20261220003200` contact preferences |
| 6 | `20261220003300` account continuation, correction and club defaults |
| 7 | `20261220003400` default-deny pilot gate |

Before activation, verify the registration candidate against current main, check the exact migration ledger, take an encrypted production backup and rehearse restoration on an isolated local database. Privately confirm the Academy organisation UUID and a synthetic team and season. Keep the registration invitation flag and registration Auth email preview flag disabled. The isolated verification and recovery flow uses a test mail sink. Controlled production verification and recovery require a separately validated Auth email path and explicit authorisation for the selected synthetic mailbox.

For the frontend, use the existing production site, pin `VITE_REGISTRATION_PREVIEW_BACKEND_ORIGIN` to the production Supabase origin and explicitly set both `VITE_PARENT_REGISTRATION_PREVIEW` and `VITE_ACADEMY_REGISTRATION_PRODUCTION_PILOT` to true. Deploy the registration photo function with the candidate, preserving the private bucket and access rules. The frontend flag controls availability of the interface. The database independently denies registration operations outside the single enabled tenant and continues to enforce the existing membership, team, token and participant checks.

After approval, populate the singleton through the database operator session with the preverified Academy UUID. Check that an authorised Academy admin can manage registration and another club admin is denied. Use synthetic data for reusable link review, eligible individual enrolment, correction, duplicate and photo access checks.

To disable the pilot immediately, set `enabled=false` on `public.club_registration_pilot`. Verify that an existing token cannot read context, submit or reserve a photo, and that signed-in staff cannot access the registration workspace or download photos. Remove the frontend pilot flag or restore the previous published deploy if the interface also needs to be hidden. Preserve existing submissions, photos and audit history.


## Release evidence and approval gate

The production ledger confirms the Calendar guardian, Squad guardian matching and Guardian Editor prerequisites `20261215000300`, `20261218000400` and `20261220002300`. All seven registration migrations in the table are outstanding. The encrypted production application backup was decrypted in memory, checked against its recorded SHA-256 digests and restored into a disposable local database. The seven migrations applied in order on that restored schema and data. The pilot ended disabled and no public registration photo bucket was present. The database was removed after rehearsal. This was a public application-schema and data restore. Auth identities and stored objects were outside the backup scope, and local managed schemas supplied the restore prerequisites.

A disposable, confirmation-enabled Auth instance used the isolated local mail sink. Signup rejected sign-in before confirmation, the confirmation link returned to the registration route, and recovery returned to the password-reset route. The new password worked and the previous password was rejected. Earlier signed-in synthetic acceptance covers the registration workflow, including tenant denial and private photo access.

The release decision is **ready for scoped owner approval**. Approve the seven migrations, candidate frontend and photo function for the existing production site, with the database gate initially disabled. After verifying deployment and the exact selected Academy organisation, enable the singleton only for synthetic Academy acceptance using preverified accounts. Keep production signup, recovery email, all general invitations and Bexley onboarding disabled. A production first-time verification or recovery email test requires separate approval of the designated synthetic mailbox and a validated production Auth email route. No production test email was sent during this rehearsal.
