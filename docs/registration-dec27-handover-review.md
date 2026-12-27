# 27 December visual handover reconciliation

Source baseline is production main 9967e11d5f9c16a063caebb0c890708f65d44e4f. Registration extends b95e7328c2de1795982dd434998ba33b46aff1aa. Finance owns 120 and its UI and Edge changes. Registration owns 117–119. The approved 115/116 production ledger evidence is unchanged (120 entries through 116). Neither branch applies 114.

| Findings | Candidate evidence and remaining gate |
| --- | --- |
| 001, 008 | Reusable URLs, original-token recovery and revoke are implemented in 118. The 30-day fallback was removed. Configure a season end for new links. Production read-only inventory now shows two active reusable links and zero duplicate scopes. No token, link or application was changed. |
| 002, 004–007, 009 | Prior candidate removes the public mailbox prompt, retains account safeguards, commits one held event, displays a reference with close control, and routes public staff notices to the existing Realtime subscription. Invitation gate is still off. Live Realtime timing and acknowledgement delivery policy for unverified mailboxes remain open. |
| 003, 011–013 | Shared signature with historic typed text, scoped editor and themed addresses. The current admin browser journey passes application switching and revoke. Signed declaration opens its evidence only inside the selected record. |
| 010, 014–016 | Staff-side required fields, save feedback and audit remain. Secure applicant prefill and same-application resubmission remain P0 open. The current correction path creates a linked successor submission. Do not expose internal staff notes or remove identity checks to work around this. |
| 017, 018 | Existing adult approval and enrolment evidence retained. Added emergency-only spouse/partner choices and a labelled approval time. A distinct historical enrolment timestamp is unavailable and is not fabricated. |
| 019, 020 | Saved policy is read back, fixed cutoff and inclusive bounds are explicit, reusable links inherit the configured rule, and new submissions snapshot it. Backend blocks out-of-range approval including direct RPC. Existing approved records are untouched. A read-only production query found no configured Academy team age policies. Confirm club competition rules before configuring any policy. Suggestions and recurring season/reference rules remain open. |
| 021 | Proof-of-age collection remains design-only. |
| Guardian and rejection | Maintains existing approved association and shared guardian controls. Rejected status is explicit. Earlier sibling and original approval evidence remains separate from current focused browser runs. |
| CR-007, CR-009, CR-010 | Existing atomic importer and mocked archived Email evidence retained. Signed returning-player reconciliation, persistent Drafts and historical provider originals remain open. CR-010 hosted fixture work remains separate. No Basketball or WhatsApp acceptance executed. |

Focused Chromium public age journeys and admin invitation/review passed. Disposable rollback SQL covered 35-year boundary, same URL policy inheritance, frozen snapshot, direct RPC denial, tenant scope and adult spouse as emergency contact. Build passed during the increment before the final small UI changes. No new infrastructure or provider calls.

Release remains NO-GO pending private correction, integrated review, reconciliation of migrations 117–120 and production parity. For a later approved release preserve original URLs, verify Vault recovery and the database checkpoint, apply reviewed migrations before matching frontend, and keep original notification and payment gates off. Recover with previous frontend and preserve historical SQL records and links.
