# Academy registration dependency release gate

The dependency changes preserve the tested registration application, Edge Functions and SQL from c488fa24b0080c35cab8ed6f0c8d4a6e17f4bba5. Vite moved from 8.1.0 to 8.1.7 in the same 8.1 release line. React Router DOM moved from 7.18.4 to 7.18.5 and installs React Router 7.18.5 transitively. Both were pinned to the smallest patches that cleared the reported ranges. Neither Vite plugin required an upgrade. The initial cached package-resolution failure was resolved by refreshing registry metadata. No audit suppression, waiver or temporary mitigation is relied on.

## Advisory assessment

Installed before remediation: direct vite 8.1.0 shared by @tailwindcss/vite 4.3.3 and @vitejs/plugin-react 6.0.3, and direct react-router-dom 7.18.4 with react-router 7.18.4. React Router DOM is identified by npm as the dependent package rather than a separate vulnerable implementation. Vite is declared as a package dependency for the hosted build. The production deliverable is the generated static client plus separate functions, so the Vite development server is not a production request handler.

| Advisory | Affected installed release line and first fix | TournamentHQ exposure |
| --- | --- | --- |
| [GHSA-p4f5-76q4-ffq7](https://github.com/advisories/GHSA-p4f5-76q4-ffq7), critical | Vite >=8.0.0 and <8.1.7. Fixed in 8.1.7. | The default development command exposes Vite beyond loopback, so the advisory can apply to a reachable developer server. The Netlify static site has no such server. |
| [GHSA-698v-4r3x-3vcv](https://github.com/advisories/GHSA-698v-4r3x-3vcv), moderate | Vite 8.0.0–8.1.5. Fixed in 8.1.6. Standalone launch-editor <=2.14.1 is fixed in 2.14.2. | Windows developer-editor integration can be reached under the advisory's environment and exposure conditions. Static production omits it. |
| [GHSA-r825-w8mm-5pxw](https://github.com/advisories/GHSA-r825-w8mm-5pxw), moderate | Vite 8.0.0–8.1.5. Fixed in 8.1.6. Standalone launch-editor <=2.14.1 is fixed in 2.14.2. | Developer-editor integration depends on the editor and local file conditions. Static production omits it. |
| [GHSA-587h-7wmj-h5pm](https://github.com/advisories/GHSA-587h-7wmj-h5pm), high | Vite 8.0.0–8.1.5. Fixed in 8.1.6. Standalone launch-editor <=2.14.1 is fixed in 2.14.2. | Windows developer file existence checks may be involved. Reaching production static assets does not reach that code. |
| [GHSA-9jrq-w75r-8gcw](https://github.com/advisories/GHSA-9jrq-w75r-8gcw), low | Vite 8.0.0–8.1.5. Fixed in 8.1.6. | Concerns custom development middleware with the advisory's request and inline-module conditions. The app uses the normal SPA entry. Local browser harness middleware is loopback-only and uses synthetic data. |
| [GHSA-rq7h-c2jc-7f22](https://github.com/advisories/GHSA-rq7h-c2jc-7f22), moderate | Vite 8.0.0–8.1.5. Fixed in 8.1.6. | Possible on non-Windows development hosts under the described project path conditions. The build does not expose a Vite file-serving endpoint. |
| [GHSA-2rq8-3rm6-2w8f](https://github.com/advisories/GHSA-2rq8-3rm6-2w8f), high | React Router >=7.0.0 and <7.18.5. Fixed in 7.18.5. | React Router is shipped as a client dependency. The application uses BrowserRouter and no React Router SSR document renderer, so the affected server path is absent. |
| [GHSA-qhgm-jj2j-75wj](https://github.com/advisories/GHSA-qhgm-jj2j-75wj), high | React Router >=7.0.0 and <7.18.5. Fixed in 7.18.5. | The affected deserialisation requires framework streaming data. BrowserRouter uses declarative client routes and registration calls Supabase over JSON, so production does not exercise the affected streaming path. |

## Focused verification after the upgrades

Both npm audit and npm audit --omit=dev reported zero findings. The production build passed. Chromium 156.0.8078.4 passed the two focused browser suites for age-appropriate registration, review and editing, private photograph persistence and the invitation/correction Communications paths. Seven repository security, safeguarding and Communications v94 parity checks passed. The accepted full-stack suite, browser matrix and regression definitions were preserved. The full suite was not rerun for this dependency-only change.

## Verified baseline and integrity

- Production source 09e40f213947cf6ed1ed0c96c45acb45f873b78f and ready Netlify deploy 6b2e4271867724dc6e6d7940 on site 2043e0ab-abca-405a-92a1-07a9ee832ab7.
- Production Supabase project ycuazkjxsninkkzsxgvo has 96 entries through 064, an Academy-only pilot, absent 054/060/065/066/067 and inactive registration outcome dispatch.
- Freshly downloaded Communications v94 matched the provenance manifest. Gateway JWT verification remains enabled. WhatsApp webhook v53 is a separately versioned artifact. Its shared-dependency drift remains a prerequisite for any later webhook deployment.
- Checkpoint 20261225T122933802Z.thq SHA-256 d05b69778dca1195f19dc3cbc5a42515ce4d96d37380ee95100e9c4691d9e180 was rechecked against the archive. Its prior isolated restore verified 45 Storage bodies and private photo access. Independent USB and paper-key custody and new storage uploads after restore remain separate recovery limitations.
- Communications rollback archive communications-v94-f954c86a-rollback.zip SHA-256 eade86100a18123c7e94e18b2ae361454be75c8b7df9788d191d8e3899ab90e9.

| Migration | SHA-256 |
| --- | --- |
| 20261220006500 | f1df4f0de4ff476d3762c86dfdb7c8376e9c8206c16dd5696cd59fc500fe0f24 |
| 20261220006600 | 178af53dcf85402ac5b12a3675d9daf874933a9f231feac03df933e0f40f1eaf |
| 20261220006700 | 393c244b2fa9e6202ce8d8f0c63389c186adfb6ac4a30e6315f6492a938cc8f6 |

## Production order after explicit approval

1. Use the approved candidate SHA in an isolated release checkout. Verify the production project link and the live source, Netlify deployment, migration ledger and pilot again. Match a fresh Communications download with node scripts/check-communications-release-parity.mjs and confirm both THQ_REGISTRATION_OUTCOMES_EMAIL_ENABLED and THQ_REGISTRATION_OUTCOMES_WHATSAPP_ENABLED are absent or false with the scheduler inactive. Keep other activation settings and live payments unchanged.
2. Verify all three source checksums. Prepare and rehearse one guarded transaction on the disposable database containing only 065, then 066, then 067. The production statement locks the migration ledger, asserts the expected 96 entries ending at 064, absence of held and proposed entries and sole Academy pilot, and applies exact source with the corresponding ledger writes in the same transaction. Execute the approved bundle with supabase db query --linked --workdir $productionLinkedDir --file $approvedSql. Abort on an error or changed baseline. Confirm exactly 99 ledger entries through 067 and continued absence of 054 and 060.
3. Deploy only Communications with supabase functions deploy communications --project-ref ycuazkjxsninkkzsxgvo --use-api. Verify its new version, gateway JWT verification and disabled dispatch. Leave WhatsApp webhook v53 as served today.
4. Fast-forward main to the explicitly approved SHA without force and observe the existing Netlify production build. Confirm its commit reference, deployment ID and serving asset. Run the synthetic smoke checklist below before handing over for owner UAT.
5. If smoke acceptance fails, stop promotion and restore Netlify deploy 6b2e4271867724dc6e6d7940. If Communications must be restored, redeploy the verified v94 bundle and verify gateway JWT and delivery settings. Preserve the migration ledger and audit records. Database recovery or a forward correction requires separate authorisation and a rehearsed procedure.

## Academy-only synthetic smoke

- Confirm Academy is the sole pilot and Bexley/general registration remain unavailable. Verify authorisation and tenant denial using synthetic accounts.
- Open a reusable link and an eligible individual invitation. Confirm correct branding, youth or adult requirements, and that a reusable link requires staff review.
- Submit a synthetic youth application with a private image, review entered information and exercise save/cancel. Approve one eligible application once and confirm the right player, team, season and private photograph. Confirm an age-discrepant application cannot be enrolled.
- Open Email and WhatsApp composers for original and correction links. Verify Copy Link and original-recipient binding. Do not press Send.
- Verify submission and enrolment outcomes in history. Confirm provider delivery has not started and scheduling remains off.

## Owner handset UAT

- On physical iPhone Safari and by opening the same synthetic Academy link from WhatsApp, confirm welcome and progress screens, responsiveness, theme and branding.
- Capture a real camera photograph, review the thumbnail, save one section edit, cancel a different edit, and verify photo retention and declaration revalidation.
- Submit once, confirm the receipt and check the private photo and registration in the correct Squad after staff review. Verify the approved and out-of-range behaviours using separate synthetic applications.
- Confirm the club-branded WhatsApp link preview using manual handset sharing. Avoid provider-backed sends and payments. Record the device, iOS/app versions, release commit and outcome before closing registration UAT.

REG-010–015 retain their existing [test mapping](registration-v94-reconciliation.md#defect-traceability-and-acceptance-tiers). REG-001–009 stay explicitly unmapped pending authoritative descriptions. REG-016, new-SIM onboarding, basketball, infrastructure migration and Bexley onboarding are outside this release.
