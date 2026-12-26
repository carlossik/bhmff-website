begin;

-- Folder actions are an audit trail over existing message and delivery records.
-- A removed item is hidden from the mailbox while the underlying evidence remains.
create table public.club_mailbox_folder_events (
    id bigint generated always as identity primary key,
    organisation_id uuid not null references public.organisations(id),
    channel text not null check (channel in ('email','whatsapp')),
    item_key text not null,
    folder text not null check (folder in ('active','archive','trash','removed')),
    actor_id uuid not null references auth.users(id),
    changed_at timestamptz not null default clock_timestamp()
);
create index club_mailbox_folder_latest
    on public.club_mailbox_folder_events(organisation_id,channel,item_key,id desc);
alter table public.club_mailbox_folder_events enable row level security;
revoke all on public.club_mailbox_folder_events from public,anon,authenticated,service_role;

create function public.club_mailbox_item_in_scope(p_org uuid,p_channel text,p_item text)
returns boolean language plpgsql stable security definer set search_path='' as $$
declare address_id uuid;
begin
    if p_item ~ '^delivery:[a-f0-9-]{36}$' then
        address_id:=substring(p_item from 10)::uuid;
        return exists(select from public.communication_deliveries d
            join public.communication_messages m on m.id=d.message_id and m.organisation_id=d.organisation_id
            join public.communication_recipients r on r.id=d.recipient_id and r.organisation_id=d.organisation_id
            where d.id=address_id and d.organisation_id=p_org and d.channel=p_channel and m.competition_id is null
              and (p_channel='email' or exists(select from public.organisation_whatsapp_connections c
                where c.organisation_id=p_org and c.phone_number_id=d.whatsapp_phone_number_id)));
    elsif p_channel='email' and p_item ~ '^inbound:[a-f0-9-]{36}$' then
        address_id:=substring(p_item from 9)::uuid;
        return exists(select from public.club_inbound_email m where m.provider_id=address_id and m.organisation_id=p_org);
    elsif p_channel='whatsapp' and p_item like 'inbound:%' then
        return exists(select from public.organisation_whatsapp_replies m
            join public.organisation_whatsapp_connections c on c.organisation_id=m.organisation_id
                and c.phone_number_id=m.phone_number_id
            where m.organisation_id=p_org and m.provider_message_id=substring(p_item from 9));
    end if;
    return false;
exception when invalid_text_representation then return false;
end;
$$;
revoke all on function public.club_mailbox_item_in_scope(uuid,text,text) from public,anon,authenticated,service_role;

create function public.list_club_mailbox_folders(p_org uuid,p_channel text,p_items text[])
returns table(item_key text,folder text) language sql stable security definer set search_path='' as $$
    select distinct on (e.item_key) e.item_key,e.folder
    from public.club_mailbox_folder_events e
    where e.organisation_id=p_org and e.channel=p_channel and e.item_key=any(p_items)
        and cardinality(p_items)<=200 and public.has_customer_communications_membership(p_org,true)
        and exists(select from public.organisations o where o.id=p_org and o.organisation_type='club')
        and public.club_mailbox_item_in_scope(p_org,p_channel,e.item_key)
    order by e.item_key,e.id desc;
$$;

create function public.change_club_mailbox_folder(p_org uuid,p_channel text,p_items text[],p_action text,p_confirmed boolean default false)
returns integer language plpgsql security definer set search_path='' as $$
declare changed integer; next_folder text;
begin
    if not public.has_customer_communications_membership(p_org,true)
       or not exists(select from public.organisations o where o.id=p_org and o.organisation_type='club')
       or p_channel is null or p_channel not in ('email','whatsapp') then
        raise insufficient_privilege using message='Club mailbox access is required.';
    end if;
    next_folder:=case p_action when 'archive' then 'archive' when 'trash' then 'trash'
        when 'restore' then 'active' when 'empty_trash' then 'removed' end;
    if next_folder is null or (p_action='empty_trash' and p_confirmed is distinct from true)
       or (p_action<>'empty_trash' and coalesce(cardinality(p_items),0) not between 1 and 200) then
        raise invalid_parameter_value using message='Select mailbox messages and confirm the action.';
    end if;
    perform pg_advisory_xact_lock(hashtextextended('club-mailbox-folder:'||p_org::text||':'||p_channel,0));
    if p_action<>'empty_trash' and exists(select from unnest(p_items) i
        where i is null or length(i)>512 or not public.club_mailbox_item_in_scope(p_org,p_channel,i)) then
        raise insufficient_privilege using message='A selected item is unavailable in this club mailbox.';
    end if;
    with current as (
        select distinct on (e.item_key) e.item_key,e.folder
        from public.club_mailbox_folder_events e where e.organisation_id=p_org and e.channel=p_channel
            and (p_action='empty_trash' or e.item_key=any(p_items))
        order by e.item_key,e.id desc
    ), selected as (
        select distinct value as key from unnest(p_items) value where p_action<>'empty_trash'
        union
        select c.item_key from current c where p_action='empty_trash' and c.folder='trash'
    )
    insert into public.club_mailbox_folder_events(organisation_id,channel,item_key,folder,actor_id)
    select p_org,p_channel,s.key,next_folder,auth.uid() from selected s left join current c on c.item_key=s.key
    cross join lateral (select coalesce(c.folder,case when p_channel='email' and s.key like 'inbound:%' and exists(
        select from public.club_inbound_email m join public.club_email_threads t
            on t.id=m.thread_id and t.organisation_id=m.organisation_id
        where m.provider_id::text=substring(s.key from 9) and m.organisation_id=p_org and t.archived_at is not null
    ) then 'archive' else 'active' end) as folder) prior
    where public.club_mailbox_item_in_scope(p_org,p_channel,s.key)
       and prior.folder is distinct from next_folder and prior.folder<>'removed'
       and (p_action<>'restore' or prior.folder in ('archive','trash'))
       and (p_action<>'archive' or prior.folder='active');
    get diagnostics changed=row_count;
    return changed;
end;
$$;
revoke all on function public.list_club_mailbox_folders(uuid,text,text[]),
    public.change_club_mailbox_folder(uuid,text,text[],text,boolean) from public,anon,authenticated,service_role;
grant execute on function public.list_club_mailbox_folders(uuid,text,text[]),
    public.change_club_mailbox_folder(uuid,text,text[],text,boolean) to authenticated;
notify pgrst,'reload schema';
commit;
