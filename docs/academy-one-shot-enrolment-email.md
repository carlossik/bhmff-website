# REG-012 — Academy welcome Email acceptance

Use one fresh synthetic Academy registration for the previously confirmed verified test mailbox. Approve the registration through the administrator interface and confirm exactly one player membership for the intended team and season. The existing database trigger records one enrolled outcome when approval creates the membership. There is no separate approval notification. The welcome Email uses the shared club template with the actual public crest, configured colours, player name, team, season and Registered membership status.

## Controlled run after explicit approval

1. Verify the production SHA, rollback bundle, Academy-only pilot, scheduler and dispatch gates. Deploy only Communications with JWT verification. Leave both one-shot routes unarmed. No frontend deployment or migration is needed.
2. Verify the fresh submission and its single enrolled event, its approved membership and correct team and season. Use the existing recipient resolver to confirm that the owner-confirmed mailbox is still verified, permitted for operational Email and eligible for that exact event. Stop if the mailbox or approval cannot be established.
3. Reserve exactly one Email delivery for that event and mailbox using the existing ledger and validator. Set the enrolment-specific job and short-lived credential using THQ_ACADEMY_ENROLMENT_EMAIL_TEST_JOB and THQ_ACADEMY_ENROLMENT_EMAIL_TEST_SECRET. Invoke academy_enrolment_email_test once within the event's 15-minute window. The existing worker consumes the lease before Resend I/O and uses the delivery idempotency key. Stop on uncertain acceptance without retrying.
4. Remove both temporary credentials immediately, verify the route is closed and revoke the synthetic link. Verify one provider acceptance and its delivery status, with zero unrelated outcome claims. In the Academy administrator interface, confirm the enrolled outcome, recipient eligibility and actual delivery status while general dispatch remains disabled. Mailbox receipt and live administrator interface acceptance require owner confirmation.

The rejected outcome remains passed and is excluded from this send. General and historical dispatch, scheduling and WhatsApp remain disabled.
