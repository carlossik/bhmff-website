# Academy FC communications acceptance

- WhatsApp inbound PDF. The product owner confirmed a signed-in Academy administrator downloaded and opened the synthetic PDF in production.
- Cross-club attachment access. Focused endpoint tests deny a user outside the owning club with HTTP 403 and deny a guessed foreign message reference in the caller's own club with HTTP 404, without a provider request. These tests use synthetic authentication and database responses. Production anonymous and authenticated roles cannot read private media references directly.
- Club email replies. The product owner confirmed the fresh Academy email carried the verified Reply-To and that their reply arrived in the intended mailbox.
- Platform inbound email. The restricted Resend pilot remains disabled. Club inbox receiving is outside this acceptance.
