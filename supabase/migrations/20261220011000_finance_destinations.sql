begin;

-- Empty by design. Register only independently verified, reusable, reference-capable
-- destinations. A host alone is insufficient proof of ownership of a merchant path.
create table public.finance_verified_routes (
    id uuid primary key default gen_random_uuid(),
    organisation_id uuid not null references public.organisations,
    provider text not null check (length(provider) between 1 and 60),
    endpoint text not null unique check (
        endpoint ~ '^https://[a-z0-9]+([a-z0-9-]*[a-z0-9])?([.][a-z0-9]+([a-z0-9-]*[a-z0-9])?)*[.][a-z]{2,24}/[a-zA-Z0-9_-]+(/[a-zA-Z0-9_-]+)*$'
        and length(endpoint)<=500),
    currency text not null check (public.club_currency_scale(currency) is not null),
    fixed_amount numeric check (fixed_amount > 0),
    evidence_id text not null check (length(trim(evidence_id)) between 4 and 120),
    verified_by uuid not null,
    valid_until timestamptz not null,
    unique(organisation_id,id)
);
create table public.finance_link_versions (
    id uuid primary key default gen_random_uuid(),
    organisation_id uuid not null,
    route_id uuid not null,
    label text not null check(length(trim(label)) between 1 and 70),
    category text check (category ~ '^[a-z_]{1,50}$'),
    team_id uuid,
    expires_at timestamptz not null,
    created_by uuid not null,
    created_at timestamptz not null default clock_timestamp(),
    foreign key(organisation_id,route_id) references public.finance_verified_routes(organisation_id,id),
    foreign key(organisation_id,team_id) references public.teams(organisation_id,id),
    unique(organisation_id,id)
);
create table public.finance_link_events (
    seq bigint generated always as identity primary key,
    organisation_id uuid not null,
    version_id uuid not null,
    decision text not null check(decision in ('approved','suspended','rejected')),
    actor uuid not null,
    reason text not null check(length(trim(reason)) between 3 and 160),
    decided_at timestamptz not null default clock_timestamp(),
    foreign key(organisation_id,version_id) references public.finance_link_versions(organisation_id,id),
    unique(version_id,decision)
);
alter table public.finance_verified_routes enable row level security;
alter table public.finance_link_versions enable row level security;
alter table public.finance_link_events enable row level security;
revoke all on public.finance_verified_routes, public.finance_link_versions, public.finance_link_events from public,anon,authenticated,service_role;

create view public.finance_link_status with (security_invoker=true) as
select v.*,r.provider,split_part(r.endpoint,'/',3) as host,r.currency,r.fixed_amount,r.verified_by,
    case when e.decision in ('suspended','rejected') then e.decision
         when least(v.expires_at,r.valid_until)<=clock_timestamp() then 'expired'
         else coalesce(e.decision,'pending') end as state
from public.finance_link_versions v join public.finance_verified_routes r
on (r.organisation_id,r.id)=(v.organisation_id,v.route_id)
left join lateral (select decision from public.finance_link_events where version_id=v.id order by seq desc limit 1) e on true;
revoke all on public.finance_link_status from public,anon,authenticated,service_role;

create function public.finance_links(p_org uuid, p_action text default 'list', p_data jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare
    actor_id uuid := auth.uid();
    v public.finance_link_status%rowtype;
    r public.finance_verified_routes%rowtype;
    expiry timestamptz;
begin
    if actor_id is null or public.club_finance_has_full_access(p_org) is not true then
        raise exception 'Club finance access required' using errcode='42501';
    end if;
    -- Token refresh is not a fresh sign-in. Suspension must remain immediately available.
    if p_action in ('approved','propose') and not exists (
        select 1 from auth.sessions s where s.id=(auth.jwt()->>'session_id')::uuid and s.user_id=actor_id
            and s.created_at between now()-interval '15 minutes' and clock_timestamp()
            and (s.not_after is null or s.not_after>now())
    ) then raise exception 'Sign in again to change a payment destination' using errcode='42501'; end if;
    if p_action <> 'list' then
        perform pg_advisory_xact_lock(hashtextextended('finance-links-' || p_org::text,0));
    end if;
    if p_action='propose' then
        select * into strict r from public.finance_verified_routes
        where organisation_id=p_org and id=(p_data->>'route')::uuid and valid_until>clock_timestamp();
        expiry := coalesce((p_data->>'expires')::timestamptz,r.valid_until);
        if expiry>r.valid_until or expiry<=clock_timestamp() then raise exception 'Invalid expiry'; end if;
        if r.fixed_amount is not null then perform public.club_finance_validate_amount(r.currency,r.fixed_amount); end if;
        if nullif(p_data->>'category','') is not null and not exists (
            select 1 from public.club_finance_charge_types where organisation_id=p_org and active and canonical_type=p_data->>'category'
        ) then raise exception 'Unknown category'; end if;
        insert into public.finance_link_versions(organisation_id,route_id,label,category,team_id,expires_at,created_by)
        values(p_org,r.id,trim(p_data->>'label'),nullif(p_data->>'category',''),nullif(p_data->>'team','')::uuid,expiry,actor_id);
    elsif p_action in ('approved','suspended','rejected') then
        select * into strict v from public.finance_link_status where organisation_id=p_org and id=(p_data->>'id')::uuid;
        if p_action='suspended' then
            if v.state<>'approved' then raise exception 'Link is not active'; end if;
        else
            if v.state<>'pending' or actor_id=v.created_by then raise exception 'Independent review required'; end if;
            if p_action='approved' and exists (
                select 1 from public.finance_link_status x where x.organisation_id=p_org and x.state='approved'
                and x.team_id is not distinct from v.team_id and x.category is not distinct from v.category and x.currency=v.currency
            ) then raise exception 'Suspend the current link for this scope first'; end if;
        end if;
        insert into public.finance_link_events(organisation_id,version_id,decision,actor,reason)
        values(p_org,v.id,p_action,actor_id,p_data->>'reason');
    elsif p_action is distinct from 'list' then raise exception 'Invalid action'; end if;
    return jsonb_build_object(
        'routes',coalesce((select jsonb_agg(jsonb_build_object('id',id,'provider',provider,'host',split_part(endpoint,'/',3),
            'currency',currency,'amount',fixed_amount,'until',valid_until))
            from public.finance_verified_routes where organisation_id=p_org and valid_until>clock_timestamp()),'[]'),
        'links',coalesce((select jsonb_agg(to_jsonb(x)||jsonb_build_object('can_review',x.created_by<>actor_id,
            'history',(select jsonb_agg(to_jsonb(h) order by h.seq) from public.finance_link_events h where h.version_id=x.id))
            order by x.created_at desc) from public.finance_link_status x where x.organisation_id=p_org),'[]'));
end $$;
revoke all on function public.finance_links(uuid,text,jsonb) from public,anon,service_role;
grant execute on function public.finance_links(uuid,text,jsonb) to authenticated;
commit;
