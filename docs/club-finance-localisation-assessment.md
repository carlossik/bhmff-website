# Club Finance localisation

## Original FCFS behaviour

- `src/hooks/useGeoDefaults.js` maps a country returned by an IP lookup to a calling code and suggested currency. Browser locale is the fallback for the calling code.
- `src/pages/CreateEvent.jsx` starts with GBP, applies the country suggestion, and supports a manual override through `src/components/CurrencyInput.jsx`. An event location can also suggest a currency.
- `src/components/EditEventDialog.jsx` uses the same currency input. The Event and EventTemplate data models store a currency. The source reviewed establishes event-level defaults rather than a club ledger currency policy.

## TournamentHQ parity and gaps

TournamentHQ already reads the organisation currency in Club Finance, defaults legacy configuration to GBP, and stores currency on charges, payments and other ledger records. The dashboard passes the currency to Intl.NumberFormat, with a fixed en-GB display locale. Squad still shows GBP labels for signing-on fees. Finance income, expense and payment endpoints accept an optional currency, so cross-currency comparisons need an explicit rule. A regional suggestion should seed an authorised onboarding choice. An administrator's browser locale or travel should affect display preferences only.

## Separately reviewed implementation candidate

1. Add an ISO 4217 selector to club onboarding, preselected from club country where known. Persist the administrator's confirmed currency through the existing organisation configuration and keep this separate from telephone country and display locale.
2. Reuse one formatter across finance, Squad fee labels, exports and payment summaries. Use the selected or browser display locale and the currency stored on each record.
3. Validate the selected currency, amount precision and currency consistency at write and reconciliation boundaries. Keep mixed-currency totals partitioned until an explicit accounting policy exists.
4. Check minor-unit handling in existing Stripe integration with sandbox fixtures for GBP, GHS, NGN, JPY and a three-decimal currency. Check configured provider support before enabling a new payment currency.
5. Exercise manual payments, existing historical records and club isolation. Preserve all recorded currencies and amounts. Provider or live payment changes require separate approval.
