# Basketball pilot · integration review

Run npm ci and then npm run dev -- --host 127.0.0.1 --port 5186. Open /multi-sport.html. Run node --test tests/multi-sport.test.cjs. Refresh resets competition state. The synthetic user's appearance preference persists. No production imports of this entry point.

## Proposed shared storage, subject to schema review

| Logical record | Proposed keys and constraints |
| --- | --- |
| Competition rules revision | competition_id + revision unique, sport_id consistent with competition, versioned Rules payload, approved actor/time. Pin the immutable revision to the draw. Keep existing football interpretation for historical records. |
| Venue playing area | venue_id + local court key unique. Reuse existing inventory if available. Link fixture_id to area and booked interval with transactional overlap checks. Keep existing venue, official assignment and fixture identities. |
| Result details | result_id + period index unique with regulation/overtime kind and nonnegative integer pair. Derive existing result totals transactionally. Optional made shots keyed by result, period and idempotent event ID, with existing authorised team and player references and value 1/2/3. No new attendance or appearance record. |

Generator consumes plan and schedule with approved rule revision, existing competition-team IDs, named areas and local start minute. Generated IDs are demo keys only. Map a new pairing to its persisted fixture ID once, retain that ID for every change and resolve timezone, availability, crew and existing bookings before save. Director consumes recommend with the same snapshot and returns blocking conflicts and advice. It has no send or publish capability.

Before integration, reconcile the latest approved branch and ledger. Agree ownership with tournament entry and fixture maintainers. Preserve candidate abe8b8b and held migration 20261220005400. Require tenant-scoped policies, authorised corrections and audit history. Revalidate segments and ranking server-side, lock downstream rounds on corrections and expose only published aggregate results through existing public access controls. Bind the shared logo resolver and authorised roster when available. Do not infer RSVP, selection, attendance or appearance from a shot. No SQL or live writes included.
