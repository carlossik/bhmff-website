# REG-016 external player identifiers

## Source audit

GitHub main at d800409 had no FA FAN field, external player identifier storage or matching/verification workflow. The existing public and individual registration forms captured participant details and sex. Squad registration and profile supported sport eligibility and participant sex. Those fields are separate from governing-body identifiers. The existing release candidate 621a66b contains the live Communications source used by v104 and is a descendant of d800409. This candidate starts there. It makes no Communications changes.

## Implementation and release setup

- Migration 20261220006800 installs a scheme catalogue, explicit team-to-scheme configuration, private application claims and private club-scoped player identifiers with change history. It seeds the FA FAN scheme but does not assign it to any club or team. Before UAT, an authorised release operator must assign the scheme to synthetic teams confirmed to use English FA registration. A club address, telephone prefix or browser locale does not establish affiliation. Review the live ledger before assigning the migration.
- Public youth, adult, veterans and correction forms and the authenticated individual form show the configured optional field. Review and sign shows the value. Section edits use the existing save/cancel flow. Unknown identifiers can be left blank. The player identifier is independent of guardian identity.
- Registration staff can review a submitted identifier and see a potential conflict within their club. Successful approval links an uncontested identifier to the enrolled player. Already-enrolled individual submissions follow the same rule. Conflicts preserve the submission and allow enrolment for staff review without assigning the number to a second record.
- Authorised staff can enter the configured identifier during manual Squad registration. Player profiles allow separate editing, removal and explicit manual verification. Editing the value in the interface clears the verification checkbox. The database records the verification timestamp and administrator. Identifiers are treated as text and scoped to club and scheme. There is no cross-club lookup or automatic merge.
- Migration and frontend are required together to expose the new functionality. No Edge Functions, external API integration, data backfill or club activation are required.

Bulk imports/exports, tournament roster compliance and cross-club identity management from the extended REG-016 backlog are separate increments. This candidate covers the registration and Squad paths prioritised in the current request.

## Focused verification

The PGlite test applies the migration to synthetic schema fixtures and exercises registration-to-player assignment, automatic enrolment attachment, optional and leading-zero values, replays, duplicates, manual verification, tenant scope and direct table access. It does not establish migration compatibility with production. Browser acceptance uses synthetic mocked service responses. Before any production promotion, rehearse the migration against a disposable production-compatible baseline and verify the configured individual registration, staff review and manual Squad creation end to end.
