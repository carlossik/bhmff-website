# Club Finance · owner design review

**Decision requested** Approve or revise the navigation, request journey and control model. Implementation depends on separate owner approval and acceptance of the security integration. This branch contains static designs and tests only. It does not connect to a provider or issue requests.

[Open the offline preview](index.html) in a local browser. Use the navigation or follow **Request payment → View email → Pay £35 now**. The second Pay button opens an explanation only. The Finance and Email links in the parent preview are review shortcuts and would be excluded from the customer portal. Forms, filters and change examples are illustrative.

| Screen | Desktop | Mobile |
|---|---|---|
| Current dashboard with synthetic responses | [1440](current/current-1440.png) | [390](current/current-390.png) |
| Proposed dashboard | [1440](home-1440.png) | [390](home-390.png) |
| Payment links | [1440](links-1440.png) | [390](links-390.png) |
| Request review | [1440](requests-1440.png) | [390](requests-390.png) |
| Guardian Email | [1440](email-1440.png) | [390](email-390.png) |
| Private payment page | [1440](parent-1440.png) | [390](parent-390.png) |

### What changes

Compared the FCFS Finance 06–07 brief and owner examples with main `8cc85b92d7985c9871fbc4e1fdbe8a11ea86e769`. The current screenshots render the actual ClubFinanceDashboard with synthetic service results, outside the portal shell. No customer data or production session was used.

| Requirement | Baseline and gap | Proposed treatment |
|---|---|---|
| Summary and analysis | The dashboard already has fee totals, a trend chart, expenses, AI Finance and reports. Paid and outstanding recur on the same screen. On a 390px display the header and controls occupy most of the first viewport. | Compact club and season header, four rounded cards, grouped bars, actionable exceptions and recent history. The preview uses £12,450 income less £4,180 expenses = £8,270 net. Outstanding £2,340 includes overdue £420. Claims stay outstanding. |
| Meaning of totals | Collected fees, other income and monthly totals are different measures. | Aggregate the selected period by currency using existing dashboard and ledger definitions. Exclude unpaid charges from income. Show fees, other income, expenses and unallocated money separately. Never add mixed currencies. Withhold net and club expenditure for team-only staff. Confirm source coverage before displaying season net. |
| Navigation | Eight horizontally scrolling tabs and separate modal actions. | Persistent desktop menu and mobile Home, Requests, Payments, Links and More. Preserve Fees & Dues under Requests, income, allocations, refunds and ledger under Payments, receipts under Expenses and AI Finance under Reports. Keep Record payment, Log expense and receipt downloads. Detail destinations in the preview are representative, not feature-complete. |
| Individual and team requests | PaymentRequestDraft and recordRequests create unpaid charges using selected members and duplicate request protection. A batch request ID alone cannot identify each payment. | Retain recipient selection and issue one private reference per charge. Show matching destination, due date, outstanding amount and exclusions before opening the shared composer. |
| Claims and settlement | ManualClaims and migration 090 already support cash and bank transfer submission, rejection, independent approval, allocations and history. | Give reviewers a queue with actor, evidence, balance and duplicates. Keep independently verified staff recording distinct from a payer reporting payment. |
| Links and collection | No complete club-owned destination register, link version history or verified automated settlement path found in customer Finance. SaaS billing is separate. | Add Payment links under Finance settings. Include a bank or external provider, optional Connect and always-available manual routes. No provider assumptions. |
| Communications | Existing Communications Centre and Finance contact actions, no verified end-to-end link binding for all channels. | Pass a request ID and approved audience into the existing composer. Render the same obligation in Email, the portal and a future approved WhatsApp template. Track delivery separately. |
| Security | 102 candidate `14bb865` protects recalculation, manual retries, allocation contention and refreshed exports. Season ownership candidate `0967d9f` is separate. | Reconcile against the integrated baseline. Do not reintroduce platform overrides, bypass team scope or overwrite newer Registration and Communications work. |

**Visual rules** Reuse the TournamentHQ shield and resolved club identity. Map the review palette to existing appearance tokens, with lime reserved for primary actions, teal for verified activity and amber for attention. Include status text beside colour, visible keyboard focus, large touch targets, chart values in an accessible table and stacked mobile rows. Validate light, dark, high-contrast, text scaling and physical devices before release. Email is a design rendering only. Verify responsive email markup, plain text, blocked images and dark-mode clients separately.

### FIN-001–FIN-012

| Priority | ID | Delivery and exit check |
|---|---|---|
| P0 | FIN-001 | Confirm integrated 102 permissions, trigger owners and 093 team ownership with Codex 1. Deny platform-only, inactive and foreign accounts. |
| P0 | FIN-002 | Agree ledger definitions and currency precision. Reconcile cards, trend, reports and CSV to synthetic mixed- and single-currency cases. |
| P0 | FIN-003 | Implement versioned destinations and role-gated settings. Two reviewers cannot publish conflicting defaults. |
| P0 | FIN-004 | Validate provider capability and destination ownership. Block substitution, unsafe origins, expired versions and unsupported reuse. |
| P0 | FIN-005 | Bind individual and team requests to one charge, unique reference and link version. Prove safe retry and correct fixed-amount handling after a partial payment. |
| P0 | FIN-006 | Build private guardian and adult portal views. Prove sibling isolation, revoked-link denial and absence of credit on click. |
| P1 | FIN-007 | Deliver approved summary, chart, navigation and drill-downs. Compare desktop and mobile with existing functions and permissions. |
| P1 | FIN-008 | Integrate unified composer previews, consent and reminder suppression with Codex 1. No separate sender. |
| P1 | FIN-009 | Surface existing claims, independent verification, rejection reasons, credits, ledger history and unmatched transfers. Test concurrent approval. |
| P1 | FIN-010 | Add immutable link history, incident withdrawal, safe reissue and permission-checked receipts and export evidence. |
| P2 | FIN-011 | Assess each provider separately in test mode. Require proof of account ownership, finality, replay rejection and reversal support before automation. |
| P2 | FIN-012 | Run applicable consolidated regression after integration, device and email review, rollback rehearsal and owner UAT. Require explicit activation. |

See [collection and safeguarding design](collection.md) and [regression readiness](../../tests/regression/README.md).
