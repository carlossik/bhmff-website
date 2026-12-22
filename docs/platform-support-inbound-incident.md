# Platform Support Centre inbound incident

## Production evidence

The platform outbound ledger recorded one delivered message to Sent on 22 December 2026 at 21:54:55 UTC, with one CC. The provider email identifier is `01a29fc0-1715-7d73-b2fd-bb2cdff1f677`. That value identifies the Resend record and is different from the RFC email Message-ID. The outbound platform row does not store the original From, Reply-To or RFC Message-ID. The transport sets From and Reply-To from platform-only configuration. Use the original provider record and the actual reply headers for correlation.

The production inbox had two total records, with the latest received on 17 December 2026. It contained no Sent sender row and no row addressed to `support@tournamenthq.co.uk`. The reply is absent before UI filtering. The active production inbound function returned HTTP 503 before signature checking. The deployed code requires the pilot enablement and complete synthetic pilot configuration and only accepts the fixed synthetic mailbox, the allowlisted sender and the subject marker. A normal corporate reply cannot pass the deployed pilot even if the webhook receives it.

The public MX records for `tournamenthq.co.uk` route to the existing registrar forwarding service. Resend receipt depends on an address-level forward or separate verified ingress route. The public records do not show the forwarding target or prove that the Sent reply included the support mailbox.

## Recovery and deployment

1. Obtain the reply To, Cc, Message-ID, In-Reply-To and References. Compare them with the delivered outbound record and the original Reply-To. If the reply went only to the personal CC address, it has no support-mailbox delivery to replay.
2. In the owning Resend account, look up the exact reply in Received Emails and inspect the `email.received` event and webhook response. If it is absent, check the registrar forwarding rule and its delivery logs for the support address and timestamp. Preserve the original message, provider ID, attachments and timestamps. Do not create an incident record from the original outbound provider ID.
3. Verify an address-level route from the support mailbox to its dedicated Resend receiving alias. Preserve the existing domain MX and other aliases. Verify the dedicated `email.received` subscription and signing secret for `platform-resend-inbound`.
4. Deploy the candidate handler with receiving disabled, then configure `PLATFORM_CUSTOMER_RESEND_INBOUND_MODE=support`, `PLATFORM_CUSTOMER_RESEND_INBOUND_ADDRESS=support@tournamenthq.co.uk` and, if forwarded, `PLATFORM_CUSTOMER_RESEND_INBOUND_FORWARD_ADDRESS` with the verified dedicated alias. Use the existing platform intake credential and webhook secret. Enable only after an authorised target and forwarding rule are verified. The handler checks both the signed event and the provider-retrieved recipient and uses the existing platform-only inbox.
5. Replay the exact signed provider event if available, then confirm one visible inbox row with the original timestamp and message references. Replay again to confirm deduplication. Use a separately authorised synthetic test for new mail and replies. Disable the inbound flag to roll back immediately.

This candidate introduces no DNS, provider, outbound or club communications changes. It keeps the existing PDF allowlist, size limit and restricted download path, so unknown attachments remain skipped. Cross-linking the original Sent item requires the actual RFC Message-ID or another independently verified association.
