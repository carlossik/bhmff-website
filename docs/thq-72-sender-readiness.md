# THQ-72 exact TournamentHQ managed sender

This candidate adds one permitted sender pair inside the CKEFA-owned WABA. The WABA ID is `1069738962552805` and the managed Phone Number ID is `1554386651091775`. The legacy Platform phone and its historical WABA attribution are retained. The new phone cannot be registered in the customer-owned connection table. The release makes no sender assignment and changes no outbound flags.

## Compatibility and recovery

- Before promotion, confirm the target ledger and the migration 126 binding constraint. Check read-only that neither the new phone under another WABA nor a dedicated connection using the new phone exists. Stop on a conflict rather than editing existing rows. Record the current source SHA and Edge versions and obtain an encrypted recovery checkpoint.
- Following separate release approval, apply the additive constraint change in migration 132. Deploy matching Communications and WhatsApp webhook bundles with existing JWT and signature controls, then verify source parity and denial behaviour. No frontend requirement. Keep the sender unassigned and all existing dispatch gates disabled.
- Restore the previous Communications and webhook bundles if required. Leave inbound receipts, opt-outs, claims and historical delivery attribution in place. The prior bundles ignore the new pair. Keep the new sender disabled and remove any active assignment only through an authorised operational change. Do not tighten the constraint again while retained bindings reference the new pair.

## Academy pilot preparation

1. Confirm the new number in Meta as verified and registered, with approved display name, healthy sender, funding on this WABA and the expected TournamentHQ app subscription. Verify the hosted credential, app ID, scopes and expiry through read-only access.
2. With separate configuration approval, set `THQ_MANAGED_SHARED_WHATSAPP_WABA_ID=1069738962552805` and `THQ_MANAGED_SHARED_WHATSAPP_PHONE_ID=1554386651091775`. Store `THQ_MANAGED_SHARED_WHATSAPP_ACCESS_TOKEN` in hosted secrets only. Do not reuse or change the legacy Platform configuration or any FCFS settings. Keep shared dispatch disabled and dry-run active.
3. Prepare an explicit Academy-only binding in `managed_whatsapp_inbound_bindings` for those two IDs, with `outbound_active=false`. For the Academy workspace, record the existing approved `fixture_update` Utility template in language `en` with its exact current provider ID and matching body. Authorise that template revision for the exact Academy, WABA and phone in `managed_whatsapp_template_authorisations`. Read-only preparation does not insert those records. Reserved-WABA template webhooks retain their existing treatment. The managed resolver verifies the current provider copy at review time.
4. Obtain explicit consent and pilot approval for one adult recipient and one operation ID. Explicitly authorise any activation change separately. Verify provider acceptance and delivery, quoted-reply correlation, exact retry without another provider call, and an unquoted STOP without a second send. Finance, Tournament, automated outcomes and all wider dispatch remain held.
