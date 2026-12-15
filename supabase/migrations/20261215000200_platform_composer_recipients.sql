alter table public.platform_customer_contacts add column directory_visible boolean not null default true;
alter table public.platform_customer_messages add column bcc text[] not null default '{}';
alter table public.platform_customer_messages add column whatsapp_reply boolean not null default false;
alter table public.platform_customer_replies add column provider_received_at timestamptz;
create index platform_whatsapp_service_window
    on public.platform_customer_replies(contact_id,provider_received_at desc)
    where channel='whatsapp' and provider_received_at is not null;

create function public.route_meta_customer_reply(
    p_phone_id text,p_platform_phone_id text,p_provider_id text,p_reply_to text,
    p_sender text,p_body text,p_stop boolean,p_received_at timestamptz
) returns void language plpgsql security definer set search_path = ''
as $$
begin
    perform public.route_meta_customer_reply(p_phone_id,p_platform_phone_id,p_provider_id,p_reply_to,p_sender,p_body,p_stop);
    if p_phone_id=p_platform_phone_id and p_received_at <= now() then
        update public.platform_customer_replies r set provider_received_at=p_received_at
        from public.platform_customer_contacts c
        where r.provider_id=p_provider_id and r.channel='whatsapp' and r.contact_id=c.id and c.phone=p_sender
          and r.provider_received_at is null;
    end if;
end;
$$;
revoke all on function public.route_meta_customer_reply(text,text,text,text,text,text,boolean,timestamptz)
    from public, anon, authenticated;
grant execute on function public.route_meta_customer_reply(text,text,text,text,text,text,boolean,timestamptz)
    to service_role;

create function public.resolve_platform_composer_recipient(
    p_channel text, p_address text, p_save boolean, p_actor uuid, p_evidence text
) returns uuid language plpgsql security definer set search_path = ''
as $$
declare
    recipient public.platform_customer_contacts%rowtype;
    already_allowed boolean;
begin
    if p_actor is null or not exists (select 1 from public.platform_admins where user_id=p_actor and active) then
        raise exception 'Platform administrator permission required' using errcode = '42501';
    end if;
    if p_channel = 'email' and p_address = lower(p_address) and length(p_address) <= 254
        and p_address ~ '^[^[:space:]@<>,;]+@[^[:space:]@<>,;]+[.][^[:space:]@<>,;]+$' then
        insert into public.platform_customer_contacts(name,email,directory_visible)
            values(left(p_address,200),p_address,p_save) on conflict do nothing;
        select * into strict recipient from public.platform_customer_contacts where lower(email)=p_address for update;
        already_allowed := recipient.email_allowed;
    elsif p_channel = 'whatsapp' and p_address ~ '^\+[1-9][0-9]{7,14}$' then
        insert into public.platform_customer_contacts(name,phone,directory_visible)
            values('there',p_address,p_save) on conflict do nothing;
        select * into strict recipient from public.platform_customer_contacts where phone=p_address for update;
        already_allowed := recipient.whatsapp_allowed;
    else
        raise exception 'Invalid recipient address' using errcode = '22023';
    end if;
    if p_evidence is not null and not already_allowed then
        if exists (select 1 from public.platform_customer_preference_audit
            where contact_id=recipient.id and channel=p_channel and not allowed) then
            raise exception 'Recipient has opted out' using errcode = '23514';
        end if;
        perform public.set_platform_customer_preference(recipient.id,p_actor,p_channel,true,p_evidence);
    end if;
    if p_save and not recipient.directory_visible then
        update public.platform_customer_contacts set directory_visible=true where id=recipient.id;
    end if;
    return recipient.id;
end;
$$;
revoke all on function public.resolve_platform_composer_recipient(text,text,boolean,uuid,text)
    from public, anon, authenticated;
grant execute on function public.resolve_platform_composer_recipient(text,text,boolean,uuid,text) to service_role;
