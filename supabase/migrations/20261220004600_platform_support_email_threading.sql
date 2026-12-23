begin;
alter table public.platform_inbound_email add column cc text[] not null default '{}',
    add column support_mailbox boolean not null default false,
    add column recovered_from_gmail boolean not null default false;
create unique index platform_inbound_support_rfc_id_uq on public.platform_inbound_email(message_id)
where support_mailbox and message_id is not null;
alter table public.platform_customer_messages add column inbound_reply_to uuid references public.platform_inbound_email(provider_id);
create index platform_customer_messages_inbound_reply_idx on public.platform_customer_messages(inbound_reply_to)
where inbound_reply_to is not null;
create index platform_inbound_email_rfc_id_idx on public.platform_inbound_email(message_id)
where message_id is not null;
commit;
