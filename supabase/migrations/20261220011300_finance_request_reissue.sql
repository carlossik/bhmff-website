begin;
-- The original reference, audience and charge remain immutable. Reissue rotates
-- only the private handle and reviewed destination, never the debt or recipient.
create table public.finance_request_rotations (
    id uuid primary key default gen_random_uuid(),
    original uuid not null references public.finance_request_issues,
    previous uuid not null unique,
    organisation_id uuid not null,
    version_id uuid not null,
    balance numeric not null check (balance>0),
    actor uuid not null,
    reason text not null check(length(btrim(reason)) between 3 and 160),
    recorded_at timestamptz not null default clock_timestamp(),
    foreign key(organisation_id,version_id) references public.finance_link_versions(organisation_id,id)
);
create index finance_rotation_history on public.finance_request_rotations(original);
alter table public.finance_request_rotations enable row level security;
revoke all on public.finance_request_rotations from public,anon,authenticated,service_role;

create view public.current_finance_issue with (security_invoker=true) as
select i.*,coalesce(x.id,i.id) as handle,coalesce(x.version_id,i.version_id) as binding
from public.finance_request_issues i
left join public.finance_request_rotations x on x.original=i.id and x.organisation_id=i.organisation_id
    and not exists(select from public.finance_request_rotations n where n.previous=x.id);
revoke all on public.current_finance_issue from public,anon,authenticated,service_role;

create or replace function public.private_finance_request(p_issue uuid)
returns jsonb language sql stable security definer set search_path='' as $$
    select jsonb_build_object('club',o.name,'colour',o.primary_colour,'team',t.name,'player',p.first_name,
        'title',i.description,'due',i.due_date,'reference',i.reference,'currency',i.currency,'amount',b.outstanding_amount,
        'provider',v.provider,'host',v.host,'manual',v.id is null)
    from public.current_finance_issue i join public.finance_request_readers r on r.issue_id=i.id and r.user_id=auth.uid()
    join public.organisations o on o.id=i.organisation_id and o.status='active'
    join public.teams t on t.organisation_id=o.id and t.id=i.team_id
    join public.club_players p on p.organisation_id=o.id and p.id=i.player_id and p.active
    join public.club_squad_members m on m.id=i.member_id and m.organisation_id=o.id and m.team_id=t.id
        and m.player_id=p.id and m.season_id=i.season_id and m.active
    join public.club_finance_charge_balances b on b.id=i.charge_id and b.organisation_id=o.id
        and b.squad_member_id=m.id and b.player_id=p.id and b.team_id=t.id and b.season_id=i.season_id
        and b.amount_due=i.amount and b.currency=i.currency and b.due_date=i.due_date and b.description=i.description
        and b.payment_status in ('not_due','due','part_paid') and b.outstanding_amount>0
    join lateral public.finance_eligible_readers(o.id,i.player_id) a on a.user_id=r.user_id and a.address=r.address
        and a.contact_id is not distinct from r.contact_id and a.verified_at is not distinct from r.verified_at
    left join public.finance_link_status v on v.id=i.binding and v.organisation_id=o.id
        and v.state='approved' and v.currency=i.currency and (v.fixed_amount is null or v.fixed_amount=b.outstanding_amount)
    where i.handle=p_issue
$$;

-- Return only authoritative preview fields and the opaque version that the
-- reviewer must echo. Do not expose the provider endpoint or contact addresses.
create or replace function public.finance_request_preview(p_org uuid,p_charge uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
    if public.club_finance_has_full_access(p_org) is not true then
        raise exception 'Finance access required' using errcode='42501';
    end if;
    select jsonb_build_object('issue',i.handle,'reference',i.reference,'batch',i.batch_id,
        'amount',b.outstanding_amount,'currency',i.currency,'title',i.description,'due',i.due_date,
        'team',t.name,'club',o.name,'player',p.first_name,
        'pending',exists(select from public.club_manual_claims c where c.organisation_id=p_org and c.charge_id=p_charge and c.status='pending'),
        'eligible',(select count(*) from public.finance_request_readers r
            join public.finance_eligible_readers(p_org,i.player_id) a on a.user_id=r.user_id and a.address=r.address
              and a.contact_id is not distinct from r.contact_id and a.verified_at is not distinct from r.verified_at
            where r.issue_id=i.id),
        'current',i.binding,'replacement',case when v.fixed_amount is null or v.fixed_amount=b.outstanding_amount then
            jsonb_build_object('version',v.id,'label',v.label,'provider',v.provider,'host',v.host,'route',v.route_id) end,
        'history',coalesce((select jsonb_agg(jsonb_build_object('at',x.recorded_at,'reason',x.reason,'actor',x.actor,
            'balance',x.balance,'version',x.version_id) order by x.recorded_at desc)
            from public.finance_request_rotations x where x.original=i.id),'[]'))
    into result
    from public.current_finance_issue i
    join public.organisations o on o.id=i.organisation_id and o.status='active'
    join public.teams t on t.id=i.team_id and t.organisation_id=p_org
    join public.club_players p on p.id=i.player_id and p.organisation_id=p_org and p.active
    join public.club_squad_members m on m.id=i.member_id and m.organisation_id=p_org and m.active
        and m.team_id=t.id and m.player_id=p.id and m.season_id=i.season_id
    join public.club_finance_charge_balances b on b.id=i.charge_id and b.organisation_id=p_org
        and b.squad_member_id=i.member_id and b.player_id=i.player_id and b.team_id=i.team_id and b.season_id=i.season_id
        and b.amount_due=i.amount and b.currency=i.currency and b.description=i.description and b.due_date=i.due_date
        and b.payment_status in ('due','not_due','part_paid') and b.outstanding_amount>0
    join public.club_player_charges ch on ch.id=b.id
    left join lateral (select * from public.finance_link_status s
        where s.organisation_id=p_org and s.state='approved' and s.currency=i.currency
            and (s.team_id is null or s.team_id=i.team_id)
            and (s.category is null or s.category=coalesce(nullif(ch.metadata->>'collection_category',''),ch.charge_type))
        order by (s.team_id is not null) desc,(s.category is not null) desc limit 1) v on true
    where i.charge_id=p_charge and i.organisation_id=p_org;
    return result;
end $$;

create function public.reissue_finance_request(p_org uuid,p_charge uuid,p_previous uuid,p_version uuid,p_balance numeric,p_reason text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare snapshot jsonb;
begin
    if public.club_finance_has_full_access(p_org) is not true or not exists(
        select from auth.sessions s where s.user_id=auth.uid() and s.id=(auth.jwt()->>'session_id')::uuid
        and s.created_at between now()-interval '15 minutes' and clock_timestamp()
        and (s.not_after is null or s.not_after>now()))
    then raise exception 'Recent Finance sign-in required' using errcode='42501'; end if;
    perform 1 from public.club_player_charges where organisation_id=p_org and id=p_charge for update;
    perform pg_advisory_xact_lock(hashtextextended('finance-links-'||p_org::text,0));
    snapshot:=public.finance_request_preview(p_org,p_charge);
    if snapshot is null or (snapshot->>'issue')::uuid is distinct from p_previous
        or p_version is null or (snapshot#>>'{replacement,version}')::uuid is distinct from p_version
        or (snapshot->>'amount')::numeric is distinct from p_balance
        or (snapshot->>'eligible')::integer=0 or (snapshot->>'pending')::boolean
    then raise exception 'Stale or ineligible payment request'; end if;
    insert into public.finance_request_rotations(original,previous,organisation_id,version_id,balance,actor,reason)
        select id,p_previous,p_org,p_version,p_balance,auth.uid(),btrim(p_reason)
        from public.finance_request_issues where charge_id=p_charge and organisation_id=p_org;
    return public.finance_request_preview(p_org,p_charge);
end $$;
revoke all on function public.reissue_finance_request(uuid,uuid,uuid,uuid,numeric,text) from public,anon,service_role;
grant execute on function public.reissue_finance_request(uuid,uuid,uuid,uuid,numeric,text) to authenticated;
commit;
