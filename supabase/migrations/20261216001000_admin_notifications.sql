begin;

create table public.admin_notifications (
    id uuid primary key default gen_random_uuid(),
    recipient_id uuid not null references auth.users(id) on delete cascade,
    scope text not null check (scope in ('platform', 'personal', 'club')),
    organisation_id uuid references public.organisations(id) on delete cascade,
    check ((scope = 'club') = (organisation_id is not null)),
    kind text not null check (kind ~ '^[a-z][a-z0-9_.-]{0,79}$'),
    source_key text not null check (length(source_key) between 1 and 512),
    target_id uuid,
    created_at timestamptz not null default now(),
    read_at timestamptz,
    unique (recipient_id, scope, kind, source_key)
);

create index admin_notifications_recent_idx
    on public.admin_notifications(recipient_id, created_at desc, id desc);
create index admin_notifications_unread_idx
    on public.admin_notifications(recipient_id, scope)
    where read_at is null;

create function public.can_read_admin_notification(p_recipient uuid, p_scope text, p_org uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
    select p_recipient = auth.uid() and (
        (p_scope = 'personal' and exists (select 1 from public.profiles where id = auth.uid() and active)) or (p_scope = 'club' and exists (
            select 1 from public.organisation_memberships m
            join public.organisations o on o.id = m.organisation_id
            join public.profiles p on p.id = m.user_id
            where m.organisation_id = p_org and m.user_id = auth.uid()
              and m.active and p.active and o.status = 'active' and o.organisation_type = 'club'
              and m.role in ('super_admin', 'competition_manager')
        )) or (p_scope = 'platform' and exists (
            select 1 from public.platform_admins a join public.profiles p on p.id = a.user_id
            where a.user_id = auth.uid() and a.active and p.active
        ))
    );
$$;
revoke all on function public.can_read_admin_notification(uuid, text, uuid) from public;
grant execute on function public.can_read_admin_notification(uuid, text, uuid) to authenticated;

alter table public.admin_notifications enable row level security;
revoke all on public.admin_notifications from public, anon, authenticated;
grant select, update (read_at) on public.admin_notifications to authenticated;
grant select, insert on public.admin_notifications to service_role;

create policy admin_notifications_recipient_read on public.admin_notifications
    for select to authenticated using (public.can_read_admin_notification(recipient_id, scope, organisation_id));
create policy admin_notifications_recipient_mark on public.admin_notifications
    for update to authenticated
    using (public.can_read_admin_notification(recipient_id, scope, organisation_id))
    with check (public.can_read_admin_notification(recipient_id, scope, organisation_id));

create function public.notify_platform_communication()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare event_kind text;
declare target uuid;
begin
    if tg_table_name = 'platform_inbound_email' then
        event_kind := 'communications.email.received';
        target := new.provider_id;
    elsif tg_table_name = 'platform_customer_replies' and new.channel = 'whatsapp' then
        event_kind := 'communications.whatsapp.received';
        target := new.contact_id;
    else
        return new;
    end if;
    insert into public.admin_notifications(recipient_id, scope, kind, source_key, target_id)
    select user_id, 'platform', event_kind, new.provider_id::text, target
    from public.platform_admins where active
    on conflict (recipient_id, scope, kind, source_key) do nothing;
    return new;
end;
$$;
revoke all on function public.notify_platform_communication() from public, anon, authenticated;

create trigger platform_inbound_email_notification after insert on public.platform_inbound_email
for each row execute function public.notify_platform_communication();

create trigger platform_whatsapp_reply_notification after insert on public.platform_customer_replies
for each row execute function public.notify_platform_communication();

create function public.notify_club_whatsapp_reply()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
    insert into public.admin_notifications(recipient_id, scope, organisation_id, kind, source_key)
    select m.user_id, 'club', new.organisation_id, 'communications.club.whatsapp.received', new.provider_message_id
    from public.organisation_memberships m
    join public.organisations o on o.id = m.organisation_id
    join public.profiles p on p.id = m.user_id
    where m.organisation_id = new.organisation_id and m.active and p.active
      and o.status = 'active' and o.organisation_type = 'club'
      and m.role in ('super_admin', 'competition_manager')
    on conflict (recipient_id, scope, kind, source_key) do nothing;
    return new;
end;
$$;
revoke all on function public.notify_club_whatsapp_reply() from public, anon, authenticated;
create trigger club_whatsapp_reply_notification after insert on public.organisation_whatsapp_replies
for each row execute function public.notify_club_whatsapp_reply();

create function public.sync_email_notification_read()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
    if tg_table_name = 'platform_inbound_email_read' then
        update public.admin_notifications set read_at = now()
        where recipient_id = new.user_id and kind = 'communications.email.received'
          and scope = 'platform' and target_id = new.email_id and read_at is null;
    elsif new.scope = 'platform' and new.kind = 'communications.email.received' and new.target_id is not null then
        if new.read_at is null then
            delete from public.platform_inbound_email_read where user_id = new.recipient_id and email_id = new.target_id;
        else
            insert into public.platform_inbound_email_read(user_id, email_id)
            select new.recipient_id, provider_id from public.platform_inbound_email where provider_id = new.target_id
            on conflict do nothing;
        end if;
    end if;
    return new;
end;
$$;
revoke all on function public.sync_email_notification_read() from public, anon, authenticated;
create trigger inbox_email_read_notification after insert on public.platform_inbound_email_read
for each row execute function public.sync_email_notification_read();
create trigger notification_read_inbox_email after update of read_at on public.admin_notifications
for each row when (old.read_at is distinct from new.read_at)
execute function public.sync_email_notification_read();

alter publication supabase_realtime add table public.admin_notifications;

commit;
