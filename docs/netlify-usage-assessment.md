# Netlify usage assessment

The owner reported 75% monthly usage. The account's billing breakdown, plan type and reset date are still needed to attribute the usage. Git commits and CI runs cannot establish which builds were published or how much credit they used.

On a credit-based plan, Netlify charges 15 credits per successful production deploy. Preview and branch deployments do not incur a production deployment charge. Bandwidth, web requests and compute are separate meters. Check the account's plan before applying these rates. [Netlify credit rules](https://docs.netlify.com/manage/billing/billing-for-credit-based-plans/how-credits-work/)

From the existing team dashboard, collect the billing period and remaining balance, the daily credit breakdown by meter, and project-level usage where available. Reconcile Production deploys with the published history and record each publish's commit. For bandwidth or requests, use the site observability view to identify the largest paths. If compute dominates, examine function invocation counts and duration. Record totals and paths without exporting customer data or credentials. [Netlify usage dashboard](https://docs.netlify.com/manage/billing/billing-for-credit-based-plans/monitor-usage-for-credit-based-plans/)

The Finance and FCFS release used one main-branch promotion and includes only Supabase migrations, Edge Function logic and focused tests. For future backend-only candidates, first confirm the Netlify build inputs and trigger configuration before proposing an ignore rule. Retain an explicit production build path for frontend or shared deployment changes and a known-good rollback reference.

The wider assessment should inventory domain and provider ownership, account access, data and storage exports, restore exercises, monitoring, capacity and operational dependencies. Compare the current stack against portable alternatives using actual usage and operating costs. Record recovery objectives and an approval checkpoint before proposing any move. This assessment changes no hosting, DNS, billing or production settings.

The [WhatsApp integration resilience assessment](whatsapp-integration-resilience.md) covers the Academy incident and an incremental monitoring and recovery plan.
