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

-- Transactional email does not establish a reusable communication preference.
alter table public.platform_customer_messages add column operational_email boolean not null default false;

create or replace function public.claim_platform_customer_send(p_message uuid, p_actor uuid)
returns setof public.platform_customer_messages language plpgsql security definer set search_path = '' as $$
declare
    m public.platform_customer_messages;
    c public.platform_customer_contacts;
    v_actor uuid;
begin
    perform pg_catalog.pg_advisory_xact_lock(90272601);
    select * into m from public.platform_customer_messages where id = p_message for update;
    if not found or not (
        (p_actor is not null and m.status = 'draft') or
        (p_actor is null and m.status = 'scheduled' and m.scheduled_at <= now())
    ) then return; end if;
    v_actor := coalesce(p_actor,m.sender_id);
    if not exists(select from public.platform_admins where user_id = v_actor and active) then
        if p_actor is null then update public.platform_customer_messages set status = 'cancelled' where id = m.id; end if;
        return;
    end if;
    select * into c from public.platform_customer_contacts where id = m.contact_id for update;
    if not coalesce(case m.channel when 'email' then c.email = m.recipient and (c.email_allowed or (m.operational_email and not exists (
            select 1 from public.platform_customer_preference_audit
            where contact_id=c.id and channel='email' and not allowed)))
        when 'sms' then c.sms_allowed and c.phone = m.recipient
        when 'whatsapp' then c.whatsapp_allowed and c.phone = m.recipient end,false) then
        if p_actor is null then update public.platform_customer_messages set status = 'cancelled' where id = m.id; end if;
        return;
    end if;
    if m.channel = 'email' and m.operational_email and cardinality(m.cc || m.bcc) > 0 then
        if (select count(*) from (
            select other.id from public.platform_customer_contacts other
            where lower(other.email)=any(m.cc || m.bcc)
                and (other.email_allowed or not exists (
                    select 1 from public.platform_customer_preference_audit
                    where contact_id=other.id and channel='email' and not allowed))
            order by other.id for update of other
        ) eligible) <> cardinality(m.cc || m.bcc) then return; end if;
    end if;
    if (select count(*) from public.platform_customer_messages where submitted_at > now() - interval '1 hour') >= 100
        or (select count(*) from public.platform_customer_messages where contact_id = c.id and submitted_at > now() - interval '1 hour') >= 10
    then return; end if;
    return query update public.platform_customer_messages
    set status = 'sending', submitted_at = now(), sender_id = v_actor where id = m.id returning *;
end;
$$;

create or replace function public.record_platform_customer_complaint(p_message uuid, p_provider_id text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_contact uuid;
begin
    select m.contact_id into v_contact from public.platform_customer_messages m
    join public.platform_customer_contacts c on c.id = m.contact_id
    where m.id = p_message and m.channel = 'email' and
        (m.provider_id = p_provider_id or (m.provider_id is null and m.status in ('sending','unconfirmed')))
        and (c.email_allowed or not exists (
            select 1 from public.platform_customer_preference_audit
            where contact_id=c.id and channel='email' and not allowed))
    for update of c;
    if v_contact is not null then
        perform public.set_platform_customer_preference(v_contact,null,'email',false,'Verified provider complaint');
    end if;
end;
$$;
