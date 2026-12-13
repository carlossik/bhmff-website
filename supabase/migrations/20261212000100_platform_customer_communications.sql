begin;

create table public.platform_customer_contacts (
    id uuid primary key default gen_random_uuid(),
    name text not null check (length(name) between 1 and 200),
    email text check (length(email) between 3 and 254),
    phone text unique check (phone ~ '^\+[1-9][0-9]{7,14}$'),
    email_allowed boolean not null default false,
    sms_allowed boolean not null default false,
    whatsapp_allowed boolean not null default false,
    check (email is not null or phone is not null),
    organisation_id uuid references public.organisations(id) on delete set null,
    created_at timestamptz not null default now()
);
create unique index platform_customer_contacts_email on public.platform_customer_contacts (lower(email));

create table public.platform_customer_templates (
    id uuid primary key default gen_random_uuid(),
    name text not null check (length(name) between 1 and 100),
    channel text not null default 'email' check (channel in ('email','sms','whatsapp')),
    provider_template text,
    subject text not null check (length(subject) between 1 and 200),
    body text not null check (length(body) between 1 and 20000)
);

create table public.platform_customer_messages (
    id uuid primary key,
    contact_id uuid not null references public.platform_customer_contacts(id),
    sender_id uuid not null,
    recipient text not null,
    channel text not null default 'email' check (channel in ('email','sms','whatsapp')),
    provider_template text,
    scheduled_at timestamptz,
    cc text[] not null default '{}',
    subject text not null check (length(subject) between 1 and 200),
    body text not null check (length(body) between 1 and 20000),
    documents jsonb not null default '[]',
    document_names text[] not null default '{}',
    status text not null default 'draft' check (status in ('draft','scheduled','cancelled','sending','sent','delivered','bounced','failed','unconfirmed')),
    created_at timestamptz not null default now(),
    submitted_at timestamptz,
    sent_at timestamptz,
    provider_id text unique,
    last_event_at timestamptz
);
create index platform_customer_history on public.platform_customer_messages (contact_id, created_at desc);

alter table public.platform_customer_contacts enable row level security;
alter table public.platform_customer_templates enable row level security;
alter table public.platform_customer_messages enable row level security;
revoke all on public.platform_customer_contacts, public.platform_customer_templates,
    public.platform_customer_messages from public, anon, authenticated, service_role;
grant select, insert on public.platform_customer_contacts, public.platform_customer_templates to service_role;
grant select, insert, update on public.platform_customer_messages to service_role;
grant select (user_id, active) on public.platform_admins to service_role;

-- Only the signed webhook can reach this service-only RPC. Strict ordering
-- prevents stale or duplicated events from overwriting a newer delivery status.
create function public.record_platform_customer_delivery(
    p_provider_id text, p_status text, p_event_at timestamptz, p_message_id uuid, p_provider text default 'resend'
) returns boolean
language sql set search_path = ''
as $$
    with changed as (
        update public.platform_customer_messages
        set status = p_status, last_event_at = p_event_at, provider_id = p_provider_id,
            sent_at = coalesce(sent_at, submitted_at)
        where id = p_message_id and (provider_id = p_provider_id or
            (provider_id is null and status in ('sending','unconfirmed')))
          and ((p_provider = 'resend' and channel = 'email') or (p_provider = 'twilio' and channel = 'sms') or (p_provider = 'meta' and channel = 'whatsapp'))
          and (p_provider <> 'twilio' or status not in ('delivered','bounced','failed'))
          and p_status in ('sent','delivered','bounced','failed')
          and (last_event_at is null or last_event_at < p_event_at
              or (last_event_at = p_event_at and status = 'sent' and p_status <> 'sent'))
          and (p_status <> 'sent' or status in ('sending','sent','unconfirmed'))
        returning 1
    )
    select exists(select from changed)
        or exists(select from public.platform_customer_messages where provider_id = p_provider_id);
$$;
revoke all on function public.record_platform_customer_delivery(text,text,timestamptz,uuid,text)
    from public, anon, authenticated;
grant execute on function public.record_platform_customer_delivery(text,text,timestamptz,uuid,text) to service_role;

create function public.finish_platform_customer_send(
    p_message_id uuid, p_provider_id text, p_status text
) returns void language sql set search_path = ''
as $$
    update public.platform_customer_messages
    set status = p_status, provider_id = p_provider_id,
        sent_at = case when p_status = 'sent' then now() end
    where id = p_message_id and status = 'sending'
      and p_status in ('sent','failed','unconfirmed');
$$;
revoke all on function public.finish_platform_customer_send(uuid,text,text) from public, anon, authenticated;
grant execute on function public.finish_platform_customer_send(uuid,text,text) to service_role;

-- Project only organisation names and acquisition linkage to the service.
create function public.list_platform_customer_organisations()
returns table (organisation_id uuid, name text, has_acquisition boolean)
language sql stable security definer set search_path = ''
as $$
    select o.id, o.name::text, a.organisation_id is not null
    from public.organisations o
    left join public.organisation_acquisition a on a.organisation_id = o.id
    order by o.name, o.id
    limit 500;
$$;
revoke all on function public.list_platform_customer_organisations() from public, anon, authenticated;
grant execute on function public.list_platform_customer_organisations() to service_role;

create table public.platform_customer_preference_audit (
    id bigint generated always as identity primary key,
    contact_id uuid not null references public.platform_customer_contacts,
    actor_id uuid,
    channel text not null check (channel in ('email','sms','whatsapp')),
    allowed boolean not null,
    evidence text not null,
    created_at timestamptz not null default now()
);
create table public.platform_customer_replies (
    provider_id text primary key,
    contact_id uuid not null references public.platform_customer_contacts,
    channel text not null check (channel in ('sms','whatsapp')),
    body text not null check (length(body) <= 4000),
    created_at timestamptz not null default now()
);
-- Inbound tenant texts have no outbound delivery row and must never enter the platform inbox.
create table public.organisation_whatsapp_replies (
    phone_number_id text not null,
    provider_message_id text not null,
    organisation_id uuid not null references public.organisations(id) on delete cascade,
    sender_phone text not null,
    body text not null check (length(body) <= 4000),
    created_at timestamptz not null default now(),
    primary key (phone_number_id, provider_message_id)
);
alter table public.organisation_whatsapp_replies enable row level security;
revoke all on public.organisation_whatsapp_replies from public, anon, authenticated, service_role;

create table public.platform_customer_documents (
    id uuid primary key default gen_random_uuid(),
    filename text not null,
    content text not null,
    added_by uuid not null,
    created_at timestamptz not null default now()
);
create index platform_customer_due on public.platform_customer_messages (scheduled_at) where status = 'scheduled';
alter table public.platform_customer_preference_audit enable row level security;
alter table public.platform_customer_replies enable row level security;
alter table public.platform_customer_documents enable row level security;
revoke all on public.platform_customer_preference_audit, public.platform_customer_replies,
    public.platform_customer_documents from public, anon, authenticated, service_role;
grant select on public.platform_customer_preference_audit to service_role;
grant select, insert on public.platform_customer_documents to service_role;
grant select on public.platform_customer_replies to service_role;

create function public.set_platform_customer_preference(
    p_contact uuid, p_actor uuid, p_channel text, p_allowed boolean, p_evidence text
) returns void language plpgsql security definer set search_path = '' as $$
begin
    if p_channel not in ('email','sms','whatsapp') or length(trim(p_evidence)) not between 1 and 500 then
        raise exception 'Invalid preference';
    end if;
    update public.platform_customer_contacts
    set email_allowed = case when p_channel = 'email' then p_allowed else email_allowed end,
        sms_allowed = case when p_channel = 'sms' then p_allowed else sms_allowed end,
        whatsapp_allowed = case when p_channel = 'whatsapp' then p_allowed else whatsapp_allowed end
    where id = p_contact;
    if not found then raise exception 'Unknown contact'; end if;
    insert into public.platform_customer_preference_audit(contact_id,actor_id,channel,allowed,evidence)
    values(p_contact,p_actor,p_channel,p_allowed,p_evidence);
end;
$$;

create function public.record_platform_customer_reply(
    p_provider_id text, p_channel text, p_phone text, p_body text, p_stop boolean
) returns void language plpgsql security definer set search_path = '' as $$
declare v_contact uuid;
begin
    select id into v_contact from public.platform_customer_contacts where phone = p_phone;
    if v_contact is null then return; end if;
    if p_channel = 'whatsapp' and not exists(select from public.platform_customer_messages
        where contact_id = v_contact and channel = 'whatsapp' and submitted_at is not null) then return; end if;
    insert into public.platform_customer_replies(provider_id,contact_id,channel,body)
    values(p_provider_id,v_contact,p_channel,p_body) on conflict do nothing;
    if found and p_stop then
        perform public.set_platform_customer_preference(v_contact,null,p_channel,false,'Verified provider opt-out');
    end if;
end;
$$;

create function public.route_meta_customer_reply(
    p_phone_id text, p_platform_phone_id text, p_provider_id text, p_reply_to text,
    p_sender text, p_body text, p_stop boolean
) returns void language plpgsql security definer set search_path = '' as $$
declare v_organisation uuid;
begin
    select organisation_id into v_organisation from public.organisation_whatsapp_connections
    where phone_number_id = p_phone_id;
    if p_phone_id = p_platform_phone_id and (
        v_organisation is null or exists (
            select from public.platform_customer_messages where provider_id = p_reply_to
            and channel = 'whatsapp' and recipient = p_sender
        )
    ) then
        perform public.record_platform_customer_reply(p_provider_id,'whatsapp',p_sender,p_body,p_stop);
    elsif v_organisation is not null then
        insert into public.organisation_whatsapp_replies(phone_number_id,provider_message_id,organisation_id,sender_phone,body)
        values(p_phone_id,p_provider_id,v_organisation,p_sender,p_body) on conflict do nothing;
    end if;
end;
$$;
revoke all on function public.route_meta_customer_reply(text,text,text,text,text,text,boolean) from public, anon, authenticated;
grant execute on function public.route_meta_customer_reply(text,text,text,text,text,text,boolean) to service_role;

create function public.claim_platform_customer_send(p_message uuid, p_actor uuid)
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
    if not coalesce(case m.channel when 'email' then c.email_allowed and c.email = m.recipient
        when 'sms' then c.sms_allowed and c.phone = m.recipient
        when 'whatsapp' then c.whatsapp_allowed and c.phone = m.recipient end,false) then
        if p_actor is null then update public.platform_customer_messages set status = 'cancelled' where id = m.id; end if;
        return;
    end if;
    if (select count(*) from public.platform_customer_messages where submitted_at > now() - interval '1 hour') >= 100
        or (select count(*) from public.platform_customer_messages where contact_id = c.id and submitted_at > now() - interval '1 hour') >= 10
    then return; end if;
    return query update public.platform_customer_messages
    set status = 'sending', submitted_at = now(), sender_id = v_actor where id = m.id returning *;
end;
$$;

create function public.record_platform_customer_complaint(p_message uuid, p_provider_id text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_contact uuid;
begin
    select m.contact_id into v_contact from public.platform_customer_messages m
    join public.platform_customer_contacts c on c.id = m.contact_id
    where m.id = p_message and m.channel = 'email' and
        (m.provider_id = p_provider_id or (m.provider_id is null and m.status in ('sending','unconfirmed')))
        and c.email_allowed for update of c;
    if v_contact is not null then
        perform public.set_platform_customer_preference(v_contact,null,'email',false,'Verified provider complaint');
    end if;
end;
$$;
revoke all on function public.record_platform_customer_complaint(uuid,text) from public, anon, authenticated;
grant execute on function public.record_platform_customer_complaint(uuid,text) to service_role;

create function public.purge_platform_customer_content() returns void
language sql security definer set search_path = '' as $$
    update public.platform_customer_messages set documents = '[]', body = '[Retention period ended]'
    where created_at < now() - interval '90 days' and (documents <> '[]' or body <> '[Retention period ended]');
    update public.platform_customer_messages set status = 'cancelled'
    where created_at < now() - interval '90 days' and status in ('draft','scheduled');
    delete from public.platform_customer_replies where created_at < now() - interval '90 days';
    delete from public.organisation_whatsapp_replies where created_at < now() - interval '90 days';
    delete from public.platform_customer_documents where created_at < now() - interval '90 days';
$$;

revoke all on function public.set_platform_customer_preference(uuid,uuid,text,boolean,text),
    public.record_platform_customer_reply(text,text,text,text,boolean),
    public.claim_platform_customer_send(uuid,uuid), public.purge_platform_customer_content()
    from public, anon, authenticated;
grant execute on function public.set_platform_customer_preference(uuid,uuid,text,boolean,text),
    public.record_platform_customer_reply(text,text,text,text,boolean),
    public.claim_platform_customer_send(uuid,uuid), public.purge_platform_customer_content() to service_role;

-- Unassigned demo enquiries are platform leads. Tenant-owned enquiries remain separate.
create function public.list_platform_customer_leads()
returns table (id uuid, name text, organisation text, email text, phone text)
language sql stable security definer set search_path = ''
as $$
    select d.id, d.contact_name::text, d.organisation::text, d.email::text,
        case when d.phone ~ '^\+[1-9][0-9]{7,14}$' then d.phone::text end
    from public.demo_requests d where d.organisation_id is null
    order by d.created_at desc limit 100;
$$;
revoke all on function public.list_platform_customer_leads() from public, anon, authenticated;
grant execute on function public.list_platform_customer_leads() to service_role;

commit;
