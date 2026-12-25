# REG-012 branded outcome acceptance

## Finding and scope

The first one-shot rejection arrived. Its sender, wording and reason were accepted. Communications supplied HTML to the adapter, but the deployed Resend adapter generated HTML from the text body and ignored both the supplied presentation and the existing outcome idempotency key. This candidate forwards the server-rendered HTML and stable per-delivery key, retaining the plain-text body, verified From and club Reply-To. The existing lease and callback history remain in use.

Communications reads the organisation's existing name, logo URL and primary/accent colours when composing an Email. Only an HTTPS image on this project's public organisation branding path for that same organisation can be embedded. Private or signed objects, other tenants' images, arbitrary hosts and unrecognised formats fall back to the club name. No new bucket or logo upload is required. Academy's current PNG was read without credentials for the rendered previews.

## Supported events

| Event | Branded Email | WhatsApp Utility template name |
| --- | --- | --- |
| Submitted | Application received for review | player_registration_submitted |
| Enrolled | One success and welcome message with player, team, season and Registered membership status | player_registration_enrolled |
| Rejected | Applicant-facing reason, separated from confidential notes | player_registration_rejected |
| Correction requested | Personalised request and the existing private correction link | player_registration_correction |
| Resubmitted | Updated application received | player_registration_resubmitted |

Successful approval and enrolment currently happen in the same transaction. The existing trigger emits one enrolled event when a membership is created and linked to the approved application. There is no separate duplicate approval notice. The per-event, per-channel, per-recipient lease remains in force. WhatsApp template names, language, Utility category and exact bodies stay compatible with the existing approval checks. Live sending still requires Meta approval of the specific templates, a configured club connection and verified recipient permission.

The shared presentation consumes explicit safe content and club branding. Registration retains authority over recipient eligibility and secure links. Future membership and policy sources can supply their own authorised recipients and public message content to the same presentation and Communications delivery history. Staff notes never become template content.

## Focused evidence and remaining acceptance

The five outcomes were exercised with mocked channel dispatch, with checks for the shared crest and colour treatment, text and channel parameters, safe rejection reasons, secure correction links and membership details. Mock Resend coverage verifies actual HTML, plain text, sender, Reply-To and the stable idempotency header. Source parity and the focused administrator browser test remain in place. Desktop light and mobile dark HTML previews use the actual Academy crest and configured colours. Gmail and Outlook rendering remain owner mailbox acceptance. The browser previews are not a live email delivery result.

The administrator candidate retains the distinction between recipient/channel checks, automatic dispatch availability and actual delivery. Its frontend is still awaiting production approval.

## Standalone approvals

Deployment approval: Deploy the reviewed REG-012 branded candidate to production for the Academy-only pilot, deploying only the Communications Edge Function with JWT verification and promoting the reviewed frontend status interface. Keep the one-shot unarmed and all automatic dispatch, scheduling, historical sends and WhatsApp disabled. No migrations or webhook code changes are needed.

Single-send approval: After deployment verification, send exactly one branded rejection Email for a fresh synthetic Academy rejection to my previously confirmed verified test mailbox. Do not resend the original event. Keep the general worker, scheduler, historical dispatch and WhatsApp disabled.

Before deployment recheck the Git/Netlify baseline, current Communications bundle, verified rollback artifacts and absent activation keys. After approval confirm the deployed function and frontend SHA and verify the three administrator states on Academy only. For the separate Email send, reserve a fresh rejection exclusively for the verified mailbox, invoke the one-shot path once and remove both pins immediately. Verify its provider receipt, delivery callback, HTML and note exclusion. Any ambiguous send is held for review. Keep REG-012 open until the owner accepts the received email and administrator interface.
