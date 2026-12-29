# Navigation v2 review

Review branch `codex/navigation-ux-modernisation` based on main `57acfce00f62eedd694ca75855352cdfe12bafca`. Use the handover SHA for the exact tested revision. No production approval. Changes are confined to AdminPortal, AdminHeader, admin/navigation, the browser test, its baseline and this document.

## Route inventory

The table maps existing AdminModule IDs to controls. Each row passed the menu comparison. Labels default to IDs and search also indexes group titles. A blank alias has no additional search terms. Gates in the last column are observed test fixtures, not a replacement permissions matrix.

- C and T are club and organiser super admins on Professional. E and O are club content editor and match official. M is organiser competition manager. S is Starter organiser super admin. X is expired club trial. P is Platform. Registrations uses the enabled club pilot fixture.
- AdminPortal retains canUseModule, subscription lock, organisation capabilities, registration feature and organisation checks, club WhatsApp Setup super-admin and Communications entitlement. The four Platform tools require the platform workspace. Search, rail, badges and drawer consume the same visible tabs.
- The platform membership loader may return another user's membership as an organisation representative. That row supplies no tenant choice here. Require an active membership for this user and matching active organisation. The existing delegated organiser assignments dashboard remains separate. No changes to auth, support approvals or backend permissions.
- There are no independent shell routes for guardian management, a tournament registration inbox, tournament Match Centre, tournament Finance, platform plan settings, onboarding, audit, separate channel composers or a customer help desk in these fixtures. Competition Teams handles entrants. Nested screens remain inside existing destinations. Participant terminology follows organisation settings.

| Workspace | Group | Existing ID | Display | Search terms | Visible in |
|---|---|---|---|---|---|
| club | Overview | Dashboard | Dashboard |  | C E O X |
| club | People & Membership | Registrations | Registrations | registration enrolment enrollment applications registration links | C |
| club | People & Membership | Squad | Players & Squad | players membership parents guardians | C |
| club | People & Membership | Teams | Teams |  | C |
| club | People & Membership | Trial Centre | Trial Centre | trials | C |
| club | Club Operations | Calendar | Calendar | training sessions availability | C O |
| club | Club Operations | Fixtures | Fixtures | schedule scheduling matches | C |
| club | Club Operations | Match Centre | Match Centre |  | C |
| club | Club Operations | Results | Results | scores results statistics | C O |
| club | Club Operations | Goals | Goals | statistics | C O |
| club | Club Operations | Sports Officials | Sports Officials | referees | C |
| club | Club Operations | Communications | Communications Centre | messages email inbox history | C |
| club | Club Operations | Club Finance | Club Finance | payments expenses receipts dues income fees reports intelligent finance | C |
| club | Management | Club Profile & Website | Club Profile & Website | website content club settings | C |
| club | Management | Articles | Articles |  | C E |
| club | Management | Media | Media |  | C O |
| club | Management | Sponsors | Sponsors | commercial sponsorship | C |
| club | Management | Enquiries | Enquiries |  | C |
| club | Management | Seasons | Seasons | club settings | C |
| club | Management | User Access | User Access | permissions roles settings | C |
| club | Management | WhatsApp Setup | WhatsApp Setup | club settings configuration | C |
| tournament | Overview | Dashboard | Dashboard |  | T M S |
| tournament | Competition Management | Competitions | Competitions | tournaments competition format | T M S |
| tournament | Competition Management | Competition Teams | Competition Teams | participating teams team entries tournament entries registration | T M S |
| tournament | Competition Management | Clubs | Configured plural (Schools) |  | T M S |
| tournament | Competition Management | Teams | Teams |  | T M S |
| tournament | Competition Management | Tournament Rules | Tournament Rules |  | T M S |
| tournament | Competition Management | Groups | Groups |  | T M S |
| tournament | Competition Management | Venues | Venues |  | T M S |
| tournament | Match Operations | Fixtures | Fixtures | schedule scheduling matches | T M S |
| tournament | Match Operations | Auto Fixture Generator | Auto Fixture Generator | schedule generator | T M |
| tournament | Match Operations | Sports Officials | Sports Officials | referees | T M |
| tournament | Match Operations | Results | Results | scores results statistics | T M S |
| tournament | Match Operations | Goals | Goals | statistics | T M |
| tournament | Communications | Communications | Tournament Communications | messages email inbox history | T M |
| tournament | Content & Commercial | Articles | Articles |  | T |
| tournament | Content & Commercial | Media | Media |  | T |
| tournament | Content & Commercial | Sponsors | Sponsors | commercial sponsorship | T |
| tournament | Content & Commercial | Enquiries | Enquiries |  | T |
| tournament | Administration | AI Tournament Director | AI Tournament Director | aitd | T M |
| tournament | Administration | User Access | User Access | permissions roles settings | T S |
| platform | Overview | Dashboard | Dashboard |  | P |
| platform | Customer Management | Organisations | Organisation Management | organisation management customers | P |
| platform | Operations & Support | Customer Support Centre | Support Centre | support cases diagnostics | P |
| platform | Operations & Support | Platform Operations | Platform Operations |  | P |
| platform | Operations & Support | Customer Communications | Platform Communications | messages email history | P |

## Acceptance

Local Windows, Chrome 158, Playwright, synthetic roles and records. Loopback Vite only. Real portal, header, notifications, access matrix, plan checks, registrations, fixtures, support, communications screens and selector. Synthetic competition context, mocked services and most other leaf modules. Empty and unavailable service states in screenshots are expected. No assertion of live service health or database isolation.

| ID | Result | Evidence |
|---|---|---|
| NAV-01 | Pass | Pre-change inventory matches eight fixtures, 21/20/5 primary destinations and 2/5/15/1/11 limited sets. |
| NAV-02 | Pass at shell | Registrations first, registration and enrolment lookup, Finance selection. Separate private correction and reminder journeys passed. |
| NAV-03 | Pass at shell | Entrants, rules, scheduling, generator, director, results and public site link retained. No generating or publishing. |
| NAV-04 | Pass at shell | Platform dashboard selection, Organisation Management and real Support Centre. |
| NAV-05 | Pass at shell | Limited roles and plan, missing restricted aliases, foreign membership excluded. |
| NAV-06 | Partial | Revoked membership, role change while searching, expired trial and foreign tenant. Server denial and timed support expiry not exercised. |
| NAV-07 | Pass at shell | Single context label, three authorised choices, Platform to Tournament to Club, default dashboard. Draft prompt requires manual integration check. |
| NAV-08 | Pass | Local search in each workspace, keyboard, focus, no matches, clearing, Enter and Escape. |
| NAV-09 | Pass | Collapse, reload, named flyouts, active leaf, independent user preferences. |
| NAV-10 | Pass at tested widths | 1440, 768, 390 and 720 CSS pixels as a reflow proxy for 200% zoom. Long-name overflow reproduced and fixed. Touch emulation, keyboard, reduced motion, modal dismissal and scroll lock. Native zoom and assistive technology still need manual review. |
| NAV-11 | Partial | Same-document Back/Forward and selected competition retained. Existing in-memory tab model still defaults to Dashboard on reload. No new URLs. Public/guardian bookmarks and dirty team/season forms require integrated retest. |
| NAV-12 | Pass at shell | Synthetic football and basketball competition selection, Schools terminology. No sport engine actions. |
| NAV-13 | Pass at shell | Communications in each workspace, existing WhatsApp Setup selection and separate Finance private reminder preview. No dispatch. |
| NAV-14 | Pass with existing diagnostics | Vite build succeeded with chunk warning. Compared with main, all 44 TypeScript diagnostics were identical. No configured lint script. |
| NAV-15 | Review pending | Shared files coordinated with Codex 1. Confirm combined baseline and owner review before release. |

Run `node --test tests/quality/workspace-navigation.browser.test.mjs` with optional NAV_OUTPUT directory and PLAYWRIGHT_CHROME executable. Browser check took about 12 seconds. Two independent smoke cases passed in 9 seconds using `node --test --test-name-pattern="THQ-30 private reminder|THQ-14 private link" tests/quality/finance-overview.browser.test.mjs tests/quality/accountless-registration-correction.browser.test.mjs`. No broad regression or nightly trend claim.

## Owner review

1. Find Registrations by enrolment. Try a draft and cancel a workspace change. Confirm the original team, season and correction link remain usable.
2. Switch competition, open Fixtures, collapse and expand, then check the drawer at native 200% zoom and on a phone.
3. Compare an editor and a platform-only account. Check Support Centre expiry and existing direct-route denial with authorised disposable accounts.
4. Check Communications and WhatsApp Setup entry points with Codex 1 on the combined candidate. Leave delivery disabled.

No live payments, messages, WhatsApp activation or recovery, database migrations, production deployment or Jira changes.
