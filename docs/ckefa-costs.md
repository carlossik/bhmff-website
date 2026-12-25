# Comparative infrastructure cost model

[Programme](ckefa-programme.md) • GBP planning scenario, excluding VAT. No supplier quote, purchase or realised saving.

## What is known

TournamentHQ and the AssureLink snapshot use managed services. Netlify responses were observed for TimeInvoice. Actual bills, enabled plans, usage caps, discounts, support contracts and overages have not been established for any product. Studio is unpriced. Do not extrapolate a single bill or assume separate subscriptions without checking account ownership.

Reference points only. [Supabase pricing](https://supabase.com/pricing) lists a USD 25 Pro starting plan and 250 GB egress allowance. [Netlify pricing](https://www.netlify.com/pricing/) lists a USD 20 Pro example with 3,000 monthly credits. Different plan generations and add-ons matter. These examples are not evidence of the accounts' tiers. Use invoice-date exchange rates and deduplicate included resources. See the [earlier capacity assumptions](strategic-infrastructure-roadmap.md#capacity-and-cost-gates).

## Budget sensitivity

One product with a production workload and limited non-production capacity. Base assumptions use 25 GB total stored data, 100 GB monthly transfer and 100 GB retained backup volume. Growth assumes four times each and more compute headroom. The illustrative cash allowances below include frontend and database compute, CI and staging in hosting, incremental storage and bandwidth beyond allowances, external encrypted copies and monitoring. Hybrid retains managed data. Compose includes recovery capacity but no guaranteed high availability. These are editable budgeting assumptions rather than measured resource requirements.

Maintenance covers engineering, patching and drills. Support covers incident response and operational review. Both use £50/hour. Setup assumes eight-hour engineering days, including validation and transition work. Apply setup once for the chosen starting scenario.

| Scenario | Hosting | Storage | Transfer | Backups | Monitor | Cash/mo | Maint h/mo | Support h/mo | Total/mo | Setup | Year 1 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Managed | 65 | 8 | 4 | 12 | 0 | 89 | 2 | 2 | 289 | 1600 | 5068 |
| Hybrid | 54 | 8 | 8 | 12 | 5 | 87 | 4 | 3 | 437 | 2800 | 8044 |
| Compose | 42 | 10 | 8 | 16 | 8 | 84 | 8 | 4 | 684 | 5600 | 13808 |
| Managed growth | 195 | 32 | 30 | 48 | 15 | 320 | 4 | 4 | 720 | 1600 | 10240 |
| Hybrid growth | 143 | 32 | 40 | 48 | 20 | 283 | 7 | 5 | 883 | 2800 | 13396 |
| Compose growth | 120 | 40 | 40 | 64 | 25 | 289 | 14 | 8 | 1389 | 5600 | 22268 |

Monthly total = sum of five cash columns + (maintenance hours + support hours) × loaded rate. Year 1 = 12 × monthly total + setup. Growth rows are standalone alternatives. Add parallel running, exit charges, paid on-call coverage, DNS, email, messaging and payment charges where applicable before approval. Model shared commitments once and allocate by metered use. Keep product isolation costs explicit.

At base load hybrid saves £2/month in cash but adds three labour hours, increasing monthly cost by £148. Compose saves £5 in cash but adds eight hours, increasing monthly cost by £395. At £50/hour those savings buy only 2.4 and 6 minutes respectively. Under the growth assumptions compare monthly cash differences with added labour and required redundancy before assigning savings. A lower cash bill alone does not justify migration.

## Decision

Retain managed services pending evidence. Finance should collect three itemised billing periods and actual support hours per product. Engineering should measure a peak window, storage growth, transfers, build minutes, function usage and backup retrieval charges. Reprice each option against the same recovery and availability targets. Reject a cheaper design that omits support cover. Calculate payback as incremental transition cost divided by verified positive monthly savings. If savings are zero or negative, record no financial payback and require an explicit resilience or compliance rationale.
