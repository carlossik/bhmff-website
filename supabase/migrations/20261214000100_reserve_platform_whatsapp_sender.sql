-- Require an exclusive platform sender before enabling platform WhatsApp.
-- A conflicting existing connection aborts this migration without deleting data.
alter table public.organisation_whatsapp_connections
    add constraint organisation_whatsapp_connections_exclude_platform_sender
    check (phone_number_id <> '1338033572733418');
