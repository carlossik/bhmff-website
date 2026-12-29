begin;

alter table public.organisation_whatsapp_replies
    add column if not exists provider_received_at timestamptz,
    add column if not exists media_type text,
    add column if not exists provider_media_id text,
    add column if not exists historical_waba_id text;
alter table public.communication_deliveries add column whatsapp_waba_id text;

-- Explicit, operator-reviewed assignments. No accounts are assigned by this migration.
create table public.managed_whatsapp_inbound_bindings (
    organisation_id uuid not null references public.organisations(id) on delete cascade,
    waba_id text not null check (waba_id ~ '^[0-9]{1,32}$' and waba_id<>'1069738962552805'),
    phone_number_id text not null check (phone_number_id ~ '^[0-9]{1,32}$' and phone_number_id<>'1338033572733418'),
    primary key (phone_number_id, waba_id, organisation_id)
);
alter table public.managed_whatsapp_inbound_bindings enable row level security;
revoke all on public.managed_whatsapp_inbound_bindings from public, anon, authenticated, service_role;
grant select on public.managed_whatsapp_inbound_bindings to service_role;

-- Unassigned replies retain routing evidence only, without the body or sender's number.
create table public.managed_whatsapp_inbound_receipts (
    phone_number_id text not null,
    provider_message_id text not null,
    waba_id text not null,
    disposition text not null check (disposition in ('missing_context','unmatched','ambiguous','routed')),
    delivery_id uuid references public.communication_deliveries(id) on delete set null,
    created_at timestamptz not null default now(),
    primary key (phone_number_id, provider_message_id)
);
alter table public.managed_whatsapp_inbound_receipts enable row level security;
revoke all on public.managed_whatsapp_inbound_receipts from public, anon, authenticated, service_role;

create function public.route_workspace_whatsapp_reply(
    p_waba_id text, p_phone_id text, p_provider_id text, p_reply_to text,
    p_sender text, p_body text, p_received_at timestamptz,
    p_media_type text, p_media_id text
) returns text language plpgsql security definer set search_path = '' as $$
declare
    v_org uuid;
    v_delivery uuid;
    v_matches integer;
    v_dedicated boolean;
    v_shared boolean;
    v_disposition text;
    v_at timestamptz := case when p_received_at <= now() then p_received_at end;
begin
    if not coalesce(p_waba_id ~ '^[0-9]{1,32}$' and p_phone_id ~ '^[0-9]{1,32}$'
        and length(p_provider_id) between 1 and 512 and p_sender ~ '^\+[1-9][0-9]{7,14}$'
        and length(p_body) <= 4000, false) then return 'ignored'; end if;
    if (p_media_type is null) <> (p_media_id is null) or
        (p_media_type is not null and (p_media_type not in ('image','document') or p_media_id !~ '^[0-9]{1,32}$')) then
        return 'ignored';
    end if;

    select exists(select from public.managed_whatsapp_inbound_bindings where phone_number_id=p_phone_id),
           exists(select from public.organisation_whatsapp_connections where phone_number_id=p_phone_id)
      into v_shared, v_dedicated;

    if v_shared then
        if p_media_type is not null then return 'ignored'; end if;
        if v_dedicated or exists(select from public.managed_whatsapp_inbound_bindings
            where phone_number_id=p_phone_id and waba_id<>p_waba_id) then
            v_disposition := 'ambiguous';
        elsif nullif(p_reply_to,'') is null then
            v_disposition := 'missing_context';
        else
            select count(*), min(d.id::text)::uuid, min(d.organisation_id::text)::uuid
            into v_matches, v_delivery, v_org
            from public.communication_deliveries d
            join public.communication_recipients r on r.id=d.recipient_id and r.message_id=d.message_id
                and r.organisation_id=d.organisation_id
            join public.communication_messages m on m.id=d.message_id and m.organisation_id=d.organisation_id
            join public.organisations o on o.id=d.organisation_id and o.status='active'
            join public.managed_whatsapp_inbound_bindings b on b.organisation_id=d.organisation_id
                and b.phone_number_id=d.whatsapp_phone_number_id and b.waba_id=p_waba_id
            where d.provider='meta' and d.channel='whatsapp' and d.whatsapp_phone_number_id=p_phone_id
                and d.whatsapp_waba_id=p_waba_id
                and d.provider_message_id=p_reply_to and coalesce(r.whatsapp_e164,r.phone_e164)=p_sender;
            v_disposition := case v_matches when 0 then 'unmatched' when 1 then 'routed' else 'ambiguous' end;
        end if;

        insert into public.managed_whatsapp_inbound_receipts(phone_number_id, provider_message_id, waba_id, disposition, delivery_id)
        values(p_phone_id,p_provider_id,p_waba_id,v_disposition,case when v_disposition='routed' then v_delivery end)
        on conflict do nothing;
        if not found then return 'duplicate'; end if;
        if v_disposition<>'routed' then return v_disposition; end if;
    else
        select c.organisation_id into v_org from public.organisation_whatsapp_connections c
        join public.organisations o on o.id=c.organisation_id and o.status='active'
        where c.phone_number_id=p_phone_id and c.waba_id=p_waba_id;
        if v_org is null then return 'ignored'; end if;
    end if;

    insert into public.organisation_whatsapp_replies(
        phone_number_id,provider_message_id,organisation_id,sender_phone,body,
        provider_received_at,media_type,provider_media_id,historical_waba_id
    ) values(p_phone_id,p_provider_id,v_org,p_sender,p_body,v_at,p_media_type,p_media_id,p_waba_id)
    on conflict do nothing;
    if found then return 'routed'; end if;
    if not v_shared and v_at is not null then
        update public.organisation_whatsapp_replies set provider_received_at=v_at
        where phone_number_id=p_phone_id and provider_message_id=p_provider_id
          and organisation_id=v_org and sender_phone=p_sender and provider_received_at is null
          and (historical_waba_id is null or historical_waba_id=p_waba_id);
    end if;
    return 'duplicate';
end;
$$;
revoke all on function public.route_workspace_whatsapp_reply(text,text,text,text,text,text,timestamptz,text,text)
    from public, anon, authenticated;
grant execute on function public.route_workspace_whatsapp_reply(text,text,text,text,text,text,timestamptz,text,text) to service_role;

commit;
