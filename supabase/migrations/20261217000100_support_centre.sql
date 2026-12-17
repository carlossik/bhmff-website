begin;
create table public.support_cases (
 id uuid primary key default gen_random_uuid(),
 organisation_id uuid not null references public.organisations(id),
 requester uuid not null references auth.users(id),
 title text not null check (length(title) between 1 and 120),
 priority text not null default 'normal' check (priority in ('low','normal','high','urgent')),
 approved_at timestamptz,
 reason text not null check (length(reason) between 1 and 500),
 state text not null default 'pending' check (state in ('pending','approved','rejected','active','revoked','ended','expired')),
 expires_at timestamptz,
 created_at timestamptz not null default now()
);
create index support_cases_org_idx on public.support_cases (organisation_id, created_at desc);
create table public.support_activity (
 id bigint generated always as identity primary key,
 case_id uuid not null references public.support_cases(id),
 actor uuid references auth.users(id),
 action text not null,
 occurred_at timestamptz not null default now()
);
create index support_activity_case_idx on public.support_activity (case_id, id desc);
alter table public.support_cases enable row level security;
alter table public.support_activity enable row level security;
revoke all on public.support_cases, public.support_activity from public, anon, authenticated;

create function public.support_centre(p_action text, p_org uuid default null, p_case uuid default null, p_reason text default null, p_title text default null, p_priority text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
 actor_id uuid := auth.uid();
 staff boolean;
 customer boolean;
 item public.support_cases;
 next_state text;
begin
 select exists (select 1 from public.platform_admins a join public.profiles p on p.id=a.user_id
    where a.user_id=actor_id and a.active and p.active) into staff;
 select exists (
    select 1 from public.organisation_memberships m
    join public.profiles p on p.id=m.user_id join public.organisations o on o.id=m.organisation_id
    where m.user_id=actor_id and m.organisation_id=p_org and m.active and p.active
       and m.role='super_admin' and o.status='active'
 ) into customer;
 if not ((p_org is null and staff) or customer or (staff and p_action in ('request','overview') and p_org is not null)) then
    raise insufficient_privilege using message='Support access denied';
 end if;
 if p_action='customers' and p_org is null and staff then
    return coalesce((select jsonb_agg(to_jsonb(o)) from (select id,name from public.organisations where status='active' order by name limit 100) o),'[]'::jsonb);
 end if;
 if p_action='list' then
    with expired as (
       update public.support_cases set state='expired'
       where state in ('approved','active') and expires_at <= clock_timestamp()
         and ((p_org is null and requester=actor_id) or organisation_id=p_org)
       returning id, requester, organisation_id
    ), history as (
       insert into public.support_activity(case_id, action)
       select id, 'expired' from expired
    )
    insert into public.admin_notifications(recipient_id, scope, organisation_id, kind, source_key, target_id)
    select requester, 'platform', null, 'support.case.updated', id::text || ':expired', id from expired
    union all
    select m.user_id, 'club', e.organisation_id, 'support.case.updated', e.id::text || ':expired', e.id
    from expired e join public.organisation_memberships m on m.organisation_id=e.organisation_id
    join public.profiles p on p.id=m.user_id
    join public.organisations o on o.id=m.organisation_id
    where m.active and p.active and m.role='super_admin' and o.status='active'
      and o.organisation_type='club' and m.user_id<>e.requester
    on conflict do nothing;
    return coalesce((select jsonb_agg(to_jsonb(c) || jsonb_build_object('customer_name', (select name from public.organisations where id=c.organisation_id), 'engineer_name', (select full_name from public.profiles where id=c.requester), 'state',
      case when c.expires_at <= clock_timestamp() and c.state in ('approved','active') then 'expired' else c.state end))
      from (select * from public.support_cases
       where (p_org is null and requester=actor_id) or organisation_id=p_org
       order by created_at desc limit 100) c), '[]'::jsonb);
 end if;
 if p_action='overview' and staff and p_org is not null then
    return jsonb_build_object(
       'account', (select jsonb_build_object('status',status,'plan',subscription_plan,'subscription',subscription_status,
         'workspace_type',organisation_type,'enabled_modules',enabled_modules) from public.organisations where id=p_org),
       'failed_deliveries', (select count(*) from public.communication_deliveries where organisation_id=p_org
         and status in ('failed','bounced') and queued_at >= now()-interval '24 hours'),
       'deliveries', coalesce((select jsonb_agg(to_jsonb(d)) from (
         select channel, provider, status, queued_at,
           case when error_code ~ '^[0-9]{1,9}$' then error_code end as provider_code
         from public.communication_deliveries where organisation_id=p_org and status in ('failed','bounced')
         order by queued_at desc limit 30) d), '[]'::jsonb),
       'events', coalesce((select jsonb_agg(to_jsonb(e)) from (select source, severity, processing_status, occurred_at,
         case when source='client' and event_type='client.error' then 'log-client-error'
              when source='stripe_webhook' then 'stripe-webhook' end as function_name,
         case when event_type ~ '^[a-z][a-z0-9_.-]{0,79}$' then event_type end as operation,
         case when correlation_id ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then correlation_id end as correlation_id,
         case when details->>'http_status' ~ '^[1-5][0-9]{2}$' then details->>'http_status' end as response_code,
         case when source='client' and event_type='client.error' then 'A client error was reported.'
              when processing_status='failed' then 'Processing failed. Inspect the corresponding restricted service log.'
              when processing_status='recovered' then 'Processing recovered after a prior failure.' end as safe_detail
         from public.platform_operations_events where organisation_id=p_org order by occurred_at desc limit 30) e), '[]'::jsonb)
    );
 end if;
 if p_action='request' and staff and p_org is not null then
    insert into public.support_cases(organisation_id, requester, reason, title, priority)
    values (p_org, actor_id, trim(p_reason), trim(p_title), coalesce(p_priority,'normal')) returning * into item;
    next_state := 'pending';
 else
    select * into item from public.support_cases c where c.id=p_case for update;
    if not found or not ((p_org is null and item.requester=actor_id) or item.organisation_id=p_org) then
       raise insufficient_privilege using message='Support case unavailable';
    end if;
    if p_action='history' then
       return coalesce((select jsonb_agg(to_jsonb(a) order by a.id desc)
        from (select a.id, a.action, a.occurred_at, p.full_name as actor_name from public.support_activity a
          left join public.profiles p on p.id=a.actor where a.case_id=item.id order by a.id desc limit 100) a), '[]'::jsonb);
    end if;
    if p_action in ('approve','reject') and customer and item.requester<>actor_id and item.state='pending' then
        next_state := case when p_action='approve' then 'approved' else 'rejected' end;
    elsif p_action='revoke' and customer and item.state in ('approved','active') then next_state := 'revoked';
    elsif p_org is null and staff and item.requester=actor_id and item.expires_at > clock_timestamp() then
        if p_action='activate' and item.state='approved' then next_state := 'active';
        elsif p_action='end' and item.state='active' then next_state := 'ended';
        elsif p_action='diagnostics' and item.state='active' then next_state := 'diagnostics viewed';
        end if;
    end if;
    if next_state is null then raise insufficient_privilege using message='Support action denied'; end if;
    if next_state <> 'diagnostics viewed' then
       update public.support_cases set state=next_state,
          approved_at=case when next_state='approved' then clock_timestamp() else approved_at end,
          expires_at=case when next_state='approved' then clock_timestamp()+interval '15 minutes' else expires_at end
       where id=item.id returning * into item;
    end if;
 end if;
 insert into public.support_activity(case_id, actor, action) values (item.id, actor_id, next_state);
 if next_state in ('pending','active','ended') then
    insert into public.admin_notifications(recipient_id, scope, organisation_id, kind, source_key, target_id)
    select m.user_id, 'club', item.organisation_id, 'support.case.updated', item.id::text || ':' || next_state, item.id
    from public.organisation_memberships m join public.profiles p on p.id=m.user_id
    join public.organisations o on o.id=m.organisation_id
    where m.organisation_id=item.organisation_id and m.active and p.active
      and o.status='active' and o.organisation_type='club' and m.role='super_admin' and m.user_id<>actor_id
    on conflict do nothing;
 elsif next_state in ('approved','rejected','revoked') and item.requester<>actor_id then
    insert into public.admin_notifications(recipient_id, scope, kind, source_key, target_id)
    values(item.requester, 'platform', 'support.case.updated', item.id::text || ':' || next_state, item.id)
    on conflict do nothing;
 end if;
 if next_state='diagnostics viewed' then
    return coalesce((select jsonb_agg(to_jsonb(d)) from (
      select provider, status, count(*) as deliveries from public.communication_deliveries
       where organisation_id=item.organisation_id group by provider,status
    ) d),'[]'::jsonb);
 end if;
 return to_jsonb(item) || jsonb_build_object('customer_name', (select name from public.organisations where id=item.organisation_id),
   'engineer_name', (select full_name from public.profiles where id=item.requester));
end;
$$;
revoke all on function public.support_centre(text,uuid,uuid,text,text,text) from public, anon, authenticated;
grant execute on function public.support_centre(text,uuid,uuid,text,text,text) to authenticated;
commit;
