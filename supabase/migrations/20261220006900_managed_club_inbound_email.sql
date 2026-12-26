begin;

create table public.club_email_mailboxes (
    organisation_id uuid primary key references public.organisations(id) on delete cascade,
    address_key uuid not null unique default gen_random_uuid(),
    receiving_domain text,
    enabled boolean not null default false,
    check (not enabled or (receiving_domain is not null and receiving_domain ~ '^[a-z0-9.-]+[.](tournamenthq[.]co[.]uk|resend[.]app)$'))
);

insert into public.club_email_mailboxes(organisation_id)
select id from public.organisations where organisation_type='club';

create function public.provision_club_email_mailbox()
returns trigger language plpgsql security definer set search_path='' as $$
begin
    if new.organisation_type='club' then
        insert into public.club_email_mailboxes(organisation_id) values (new.id) on conflict do nothing;
    end if;
    return new;
end;
$$;
revoke all on function public.provision_club_email_mailbox() from public,anon,authenticated,service_role;
create trigger provision_club_email_mailbox after insert or update of organisation_type on public.organisations
for each row execute function public.provision_club_email_mailbox();

create table public.club_email_threads (
    id uuid primary key default gen_random_uuid(),
    organisation_id uuid not null references public.club_email_mailboxes(organisation_id) on delete cascade,
    reply_key uuid not null unique default gen_random_uuid(),
    correspondent text not null,
    archived_at timestamptz,
    unique(organisation_id,id)
);

create table public.club_inbound_email (
    provider_id uuid primary key,
    organisation_id uuid not null,
    thread_id uuid not null,
    message_id text,
    sender text not null,
    subject text not null,
    body_text text,
    received_at timestamptz not null,
    attachment_count integer not null default 0 check(attachment_count between 0 and 100),
    foreign key(organisation_id,thread_id) references public.club_email_threads(organisation_id,id) on delete cascade
);
create index club_inbound_email_thread_time on public.club_inbound_email(organisation_id,thread_id,received_at desc);
create index club_inbound_email_thread_reference on public.club_inbound_email(organisation_id,sender,message_id) where message_id is not null;

alter table public.club_email_mailboxes enable row level security;
alter table public.club_email_threads enable row level security;
alter table public.club_inbound_email enable row level security;
revoke all on public.club_email_mailboxes,public.club_email_threads,public.club_inbound_email from public,anon,authenticated,service_role;

create function public.ingest_club_email(
    p_provider_id uuid,p_route_key uuid,p_domain text,p_is_reply boolean,p_sender text,p_subject text,
    p_body text,p_received_at timestamptz,p_message_id text,p_references text[],p_attachment_count integer
) returns text language plpgsql security definer set search_path='' as $$
declare org_id uuid; thread_id_found uuid;
begin
    if p_provider_id is null or p_sender is null or length(p_sender) not between 3 and 320 or p_received_at is null then
        raise exception 'Invalid received email metadata.' using errcode='22023';
    end if;

    if p_is_reply then
        select m.organisation_id,t.id into org_id,thread_id_found
        from public.club_email_threads t
        join public.club_email_mailboxes m on m.organisation_id=t.organisation_id
        join public.organisations o on o.id=m.organisation_id and o.organisation_type='club' and o.status='active'
        where t.reply_key=p_route_key and t.correspondent=p_sender and m.enabled and m.receiving_domain=p_domain;
    else
        select m.organisation_id into org_id
        from public.club_email_mailboxes m
        join public.organisations o on o.id=m.organisation_id and o.organisation_type='club' and o.status='active'
        where m.address_key=p_route_key and m.enabled and m.receiving_domain=p_domain;
    end if;
    if org_id is null then return 'filtered_recipient'; end if;

    perform pg_advisory_xact_lock(hashtextextended('club-email-provider:' || p_provider_id::text,0));
    if exists(select from public.club_inbound_email where provider_id=p_provider_id) then return 'duplicate'; end if;
    perform pg_advisory_xact_lock(hashtextextended('club-email-thread:' || org_id::text || ':' || p_sender,0));

    -- Header correlation never crosses a club or a correspondent.
    if thread_id_found is null and cardinality(p_references)>0 then
        select i.thread_id into thread_id_found from public.club_inbound_email i
        where i.organisation_id=org_id and i.sender=p_sender and i.message_id=any(p_references)
        order by i.received_at desc,i.provider_id limit 1;
    end if;
    if thread_id_found is null then
        insert into public.club_email_threads(organisation_id,correspondent)
        values(org_id,p_sender) returning id into thread_id_found;
    end if;

    insert into public.club_inbound_email(provider_id,organisation_id,thread_id,message_id,sender,subject,body_text,received_at,attachment_count)
    values(p_provider_id,org_id,thread_id_found,left(p_message_id,256),p_sender,left(coalesce(p_subject,''),500),
        left(p_body,100000),p_received_at,least(100,greatest(0,coalesce(p_attachment_count,0))));
    insert into public.admin_notifications(recipient_id,scope,organisation_id,kind,source_key,target_id)
    select m.user_id,'club',org_id,'communications.club.email.received',p_provider_id::text,thread_id_found
    from public.organisation_memberships m join public.profiles p on p.id=m.user_id and p.active
    where m.organisation_id=org_id and m.active and m.role in ('super_admin','competition_manager')
    on conflict(recipient_id,scope,kind,source_key) do nothing;
    return 'ingested';
end;
$$;
revoke all on function public.ingest_club_email(uuid,uuid,text,boolean,text,text,text,timestamptz,text,text[],integer) from public,anon,authenticated;
grant execute on function public.ingest_club_email(uuid,uuid,text,boolean,text,text,text,timestamptz,text,text[],integer) to service_role;

create function public.list_club_inbound_email(p_org uuid,p_archived boolean default false)
returns table(id uuid,thread_id uuid,sender text,subject text,body_text text,received_at timestamptz,attachment_count integer,unread boolean)
language plpgsql stable security definer set search_path='' as $$
begin
    if auth.uid() is null or not public.has_customer_communications_membership(p_org,true) then
        raise exception 'Club Communications access required.' using errcode='42501';
    end if;
    return query
        select i.provider_id,i.thread_id,i.sender,i.subject,i.body_text,i.received_at,i.attachment_count,
             n.id is not null and n.read_at is null
        from public.club_inbound_email i
        join public.club_email_threads t on t.id=i.thread_id and t.organisation_id=i.organisation_id
        left join public.admin_notifications n on n.recipient_id=auth.uid() and n.organisation_id=i.organisation_id
          and n.scope='club' and n.kind='communications.club.email.received' and n.source_key=i.provider_id::text
        where i.organisation_id=p_org and (t.archived_at is not null)=p_archived
        order by i.received_at desc,i.provider_id desc limit 100;
end;
$$;
revoke all on function public.list_club_inbound_email(uuid,boolean) from public,anon,service_role;
grant execute on function public.list_club_inbound_email(uuid,boolean) to authenticated;

create function public.get_club_email_address(p_org uuid)
returns text language sql stable security definer set search_path='' as $$
    select 'club-' || m.address_key::text || '@' || m.receiving_domain
    from public.club_email_mailboxes m
    join public.organisations o on o.id=m.organisation_id and o.organisation_type='club' and o.status='active'
    where m.organisation_id=p_org and m.enabled and auth.uid() is not null
      and public.has_customer_communications_membership(p_org,true);
$$;
revoke all on function public.get_club_email_address(uuid) from public,anon,service_role;
grant execute on function public.get_club_email_address(uuid) to authenticated;

create function public.update_club_email_thread(p_org uuid,p_thread uuid,p_action text)
returns void language plpgsql security definer set search_path='' as $$
begin
    if auth.uid() is null or not public.has_customer_communications_membership(p_org,true)
       or not exists(select from public.club_email_threads t where t.organisation_id=p_org and t.id=p_thread) then
        raise exception 'Club Communications access required.' using errcode='42501';
    end if;
    if p_action='read' then
        update public.admin_notifications set read_at=coalesce(read_at,clock_timestamp())
        where recipient_id=auth.uid() and organisation_id=p_org and scope='club'
          and kind='communications.club.email.received' and target_id=p_thread;
    elsif p_action in ('archive','restore') then
        update public.club_email_threads set archived_at=case when p_action='archive' then clock_timestamp() end
        where organisation_id=p_org and id=p_thread;
    else
        raise exception 'Invalid mailbox action.' using errcode='22023';
    end if;
end;
$$;
revoke all on function public.update_club_email_thread(uuid,uuid,text) from public,anon,service_role;
grant execute on function public.update_club_email_thread(uuid,uuid,text) to authenticated;

commit;
