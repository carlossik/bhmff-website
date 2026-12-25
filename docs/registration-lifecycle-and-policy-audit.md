# Registration lifecycle and club policy audit

Production baseline c7f655fdfddcd31351c90d83661348e5ddd5d2c3. The supplied screens are design references. REG-017 and REG-018 are proposals and this audit introduces no schema or production changes for them.

## REG-017 — Existing player lifecycle

| Capability | Current implementation | Gap |
| --- | --- | --- |
| Player and active membership | Player identity and team/season membership are separate. The membership row records active state and registration status. The registration profile exposes the signed declaration. | Active membership exists. It does not encode an effective-dated membership decision. |
| Remove or transfer | Squad Manager exposes Remove player. The service deletes the scoped squad row. There is no verified history-preserving transfer action in this production Squad path. | Keep existing membership rows and use a dedicated transition. Model a transfer as ending a source membership and creating a separately authorised destination membership. |
| Suspension, withdrawal, release, dismissal and reinstatement | Pending application review and media permission withdrawal have separate scoped workflows. Neither manages existing membership. | Add explicit transitions, controlled effective dates and append-only decisions with actor, timestamp, reason and previous/new state. |
| Audit and notices | Guardian contact changes have an audit table. Registration already has outcome events, channel eligibility, delivery claims and Communications callback history. | Add a scoped membership event source with a recipient-safe projection. No raw safeguarding or internal notes in templates, history exports, callbacks or notifications. |
| Future participation and charges | The squad, calendar and Finance have separate consumers of active membership. Participation also carries historical identities. | Gate future RSVP, team selection, attendance eligibility, charge creation and membership-bound portal access consistently on the effective decision. Keep old appearances, fixtures, attendance, results, fees and ledger entries readable. No automatic refunds. |

Source starting points: supabase/migrations/20260812_create_club_squad.sql, src/components/admin/Squad/clubSquadService.ts (removeMember), src/components/admin/Squad/SquadRegistrationSummary.tsx, and supabase/migrations/20261220002300_squad_guardian_contact_editor.sql.

**Design.** Add an authorised Manage registration action to the player profile with current state, effective dates and history. Use the reference decision form for structured reason, effective date, optional suspension end and impact preview. Support terms breach, discipline, safeguarding, eligibility, non-payment, withdrawal, transfer, legal restrictions and other reasons. Store the confidential decision reference separately and restrict its read access. Require an authorised decision and additional review for sensitive records. Allegations and incarceration cannot trigger an automatic decision. Default sensitive notices to manual review and neutral copy. Decide reinstatement eligibility explicitly against the prior decision and current membership.

## REG-018 — Club policy acceptance

| Capability | Current implementation | Gap |
| --- | --- | --- |
| Club-specific declaration | Registrations → Declarations creates a versioned text declaration, can select its active version, binds the declaration to an issued link, and shows the signed evidence later. | Partial. It represents one declaration and does not provide a policy catalogue or immutable per-policy versions. |
| Multi-policy authoring and publication | No production Policies & Documents registration workspace or required policy set was found. Existing private registration storage provides a reference pattern. | Add typed policies with custom types, safe rich text or private PDFs, category applicability, draft/published states, effective date and immutable versions. |
| Required acceptance | Registration already validates authority and requires the link-bound declaration and signature. Media consent and operational messaging permissions have separate fields. | Add server-side validation of every applicable active version in all submit, correction and resubmission paths. Record exact version and immutable content reference, acknowledgement/agreement choice, timestamp, and verified signatory or verified guest identity. |
| Audit and re-acceptance | Existing signed registration evidence survives a different selected declaration. | Add per-policy acceptance status, history and scoped re-acceptance. A newly published version cannot alter earlier receipt evidence. |

Source starting points: src/components/admin/Registrations/ClubRegistrations.tsx, src/pages/public/PublicRegistrationWizard.tsx, src/pages/public/ParentRegistrationPage.tsx, supabase/migrations/20261220002800_parent_led_registration_foundation.sql and supabase/migrations/20261220006400_registration_age_review.sql.

**Design.** Club Administration → Policies & Documents lists each policy with draft/published state, version, effective date and category filters. Support terms, player and guardian conduct, safeguarding, privacy, fees/refunds, disciplinary and appeals, photography/social media and custom documents. In registration, provide a responsive read panel that preserves the draft, then one acknowledgement or agreement per required document before signature. Privacy acknowledgement describes receipt of the notice. Keep optional media and marketing consent separate. Offer authorised staff a version-by-version acceptance history for the member.

## Delivery order and focused acceptance

1. Finish REG-012. Extend the existing Communications ledger and renderer contract through typed event sources. Retain event-level idempotency, tenant and recipient permission checks, callback reconciliation and separate Dispatch availability. Use only approved recipient-facing facts.
2. REG-017: build the append-only membership decision model and permission gates before exposing Suspend, Withdraw, Release, Terminate, Transfer or Reinstate. Prove effective dates, separate actors/notes, cross-tenant denial, historical data retention and future participation/charge controls in focused Cucumber, Playwright and SQL tests. Use common sport-neutral membership fixtures.
3. REG-018: implement immutable publishing and private versions before UI and submission enforcement. Cover youth, adult and veterans, old/new versions, tampered or missing acceptance, verified signatory, cross-club denial, reading without draft loss, optional consent and existing-member re-acceptance. Only approved reminders use the shared Communications pipeline.

Basketball and infrastructure implementation remain held.
