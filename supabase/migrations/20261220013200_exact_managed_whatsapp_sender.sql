begin;
set local lock_timeout = '5s';

alter table public.managed_whatsapp_inbound_bindings
    drop constraint managed_whatsapp_inbound_bindings_waba_id_check,
    add constraint managed_whatsapp_inbound_bindings_waba_id_check
        check (waba_id ~ '^[0-9]{1,32}$'
            and ((waba_id = '1069738962552805') = (phone_number_id = '1554386651091775')));

alter table public.organisation_whatsapp_connections
    add constraint organisation_whatsapp_connections_thq_managed_phone_check
        check (phone_number_id <> '1554386651091775');

commit;
