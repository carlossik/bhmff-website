# REG-016 external player identifiers

## Source audit

GitHub main at d800409 had no FA FAN field, external player identifier storage or matching/verification workflow. The existing public and individual registration forms captured participant details and sex. Squad registration and profile supported sport eligibility and participant sex. Those fields are separate from governing-body identifiers. The existing release candidate 621a66b contains the live Communications source used by v104 and is a descendant of d800409. This candidate starts there. It makes no Communications changes.

## Implementation and release setup

- Migration 20261220006800 installs a scheme catalogue, club defaults, team overrides, private application claims and private club-scoped player identifiers with change history. It seeds the FA FAN scheme without enabling it. A club super administrator can configure it in Registrations > Settings > External player identifiers. Teams inherit the club default unless explicitly enabled or disabled. Known incompatible sports cannot select or resolve the scheme. For a club with no sport recorded, the administrator explicitly selects the sport-labelled scheme and should do so only for eligible teams. Country and telephone prefixes do not determine affiliation.
- Public youth, adult, veterans and correction forms and the authenticated individual form show the configured optional field. Review and sign shows the value. Section edits use the existing save/cancel flow. Unknown identifiers can be left blank. The player identifier is independent of guardian identity.
- Registration staff can review a submitted identifier and see a potential conflict within their club. Successful approval links an uncontested identifier to the enrolled player. Already-enrolled individual submissions follow the same rule. Conflicts preserve the submission and allow enrolment for staff review without assigning the number to a second record.
- Authorised staff can enter the configured identifier during manual Squad registration. Player profiles allow separate editing, removal and explicit manual verification. Editing the value in the interface clears the verification checkbox. The database records the verification timestamp and administrator. Identifiers are treated as text and scoped to club and scheme. There is no cross-club lookup or automatic merge.
- Migration and frontend are required together to expose the new functionality. No Edge Functions, external API integration, data backfill or club activation are required.

Bulk imports/exports, tournament roster compliance and cross-club identity management from the extended REG-016 backlog are separate increments. This candidate covers the registration and Squad paths prioritised in the current request.

## Acceptance and migration rehearsal

The owner accepted the REG-016 visual designs. Visual acceptance is **PASSED**. Existing previews were retained. The new settings screen has a separate synthetic browser fixture for desktop and mobile.

Production ledger was read-only verified at 99 entries through 20261220006700. The local Academy UAT PostgreSQL database does not carry the hosted migration ledger. Its definitions for the public and individual submission RPCs, Squad save RPC, active registration scope, outcome delivery validation and outcome claim reconciliation matched the live definitions by checksum. The final migration ran there within a rollback-only transaction. Hashes of all 163 existing registration rows and 78 player rows matched, identifier settings and player identifiers were empty after applying the schema, and direct access by public/authenticated clients was denied. Rollback removed the newly created schema objects. The focused PGlite test separately verifies tenant permission boundaries, scheme eligibility, club inheritance and team overrides, leading zeros, optional values, assignment, verification and conflict handling.

The pre-existing Guardian Save path failed before making its mocked save RPC because the old placeholder numbers (07700 900123 and +447700900111) fail the installed libphonenumber-js/max validation. The guardian dialog, save guard, telephone input and canonicalisation source match d800409. With a deterministic UK locale and synthetic numbers accepted by the same validator, the targeted test demonstrated a mocked rejection followed by a successful save and canonical number display. The older broad Squad fixture was not rerun to completion.

## Academy-only release plan

1. Recheck the remote main baseline, migration ledger, rollback frontend and current Communications provenance. Verify a restorable encrypted recovery point covering 067 before applying 068.
2. Apply only migration 20261220006800 transactionally. Verify ledger entry 068, default-off settings and no unexpected assignments. Preserve migration 054 on hold and 060 for multi-sport.
3. Publish the reviewed frontend. Preserve prior Netlify deployment 6b2e8a120de8fec70155da89. Communications and the WhatsApp webhook do not require redeployment. The candidate descends from the separately released 621a66b source. A fresh download of Communications v104 matched all 15 source files and JWT verification remained enabled. Netlify/GitHub main before this release still point to d800409.
4. In Academy FC Registrations > Settings > External player identifiers, select **FA Number (FAN) (football)**, leave **Enable for teams by default** unchecked and explicitly enable only **Test Team A** (f6dc8832-167e-43c6-a4e4-ee8c959f8301) and **test adult team** (7e70772f-614a-4f11-aff6-7e2d868cbe08). Both IDs were confirmed read-only in the Academy tenant. Leave every other team and organisation at the disabled default. Production is currently unconfigured for 068.
5. With fresh synthetic Academy records, verify one youth and one adult registration, optional blank input, a leading-zero value through approval to the right player's profile, an authorised verification/edit and a duplicate indication. Verify the field is absent on an Academy team inheriting off. Keep registration Academy-only, one-shot routes unarmed, historical/general dispatch and scheduling disabled, and WhatsApp disabled.
6. If frontend or pilot acceptance fails, return both team overrides to inherit while the club default is off, then restore the prior Netlify frontend. The additive schema can remain in place, preserving any identifier records. A migration failure before commit rolls back transactionally. A post-commit database repair requires separate review and should favour forward recovery that preserves recorded identifiers.

REG-017 remains paused until REG-016 is released and accepted in the Academy pilot.
