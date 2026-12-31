# THQ-76 Adult operational contacts

Calendar → Link adult contact uses the existing team staff assignments and adult squad roster. An active club administrator selects a team and active season, links the existing identity, enters an international WhatsApp number and records or withdraws explicit consent. An existing matching directory row is reused. An ambiguous identity or a number already associated with another active contact requires staff review. The form does not change staff roles, squad enrolment or guardian relationships.

The managed fixture review and atomic dispatch claim call the same fixture eligibility function and share the sender-specific permission and STOP predicate. A withdrawn consent, inactive assignment or squad membership, unpublished fixture or a different team/season prevents dispatch. Changing the number removes existing consent unless the operator records fresh consent. A managed sender configured after contact linkage requires the operator to record consent for that sender. Binding activation and template authorisation are separate.

Scope is fixture updates for linked adult contacts. Existing adult staff assignments are account-backed, and staff must confirm adulthood. Directory-only titles do not grant recipient eligibility. The existing guardian route is preserved.

## Release dependency

Review migration 133 on the current schema after migrations 127, 130 and 132. Confirm contact and team-season schema, PostgreSQL function ownership, API ACLs and the existing sender gates. Create the normal recoverable checkpoint. Apply 133 before deploying the matching JWT-protected Communications function and frontend. The migration does not create contacts, create sender bindings or change outbound flags.

If frontend rollback is required, retain contact protections and permission revocations. Pause outbound and keep the matching Communications function and database safeguards while diagnosing a server regression. Review any database rollback separately to preserve linked contacts and existing consent evidence.

## Focused evidence

- `node --test tests/whatsapp/adultOperationalContacts.test.mjs` runs migration 127 and 133 against an isolated PGlite fixture, with authenticated/API roles and the actual claim SQL.
- `node --test tests/whatsapp/adultOperationalContacts.browser.mjs` runs the real contact form and appearance control at 390 and 1366 px with mocked RPCs and external network blocked.
- Complete the full-schema authenticated endpoint check with intercepted Meta before recommending release. The Academy pilot requires a real eligible adult identity, genuine team association, recorded consent and separate owner activation approval.
