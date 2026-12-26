begin;
create table public.finance_request_issues (
    id uuid primary key default gen_random_uuid(),
    organisation_id uuid not null,
    charge_id uuid not null unique references public.club_player_charges,
    batch_id uuid not null,
    reference text unique not null default ('THQ-' || upper(substr(replace(gen_random_uuid()::text,'-',''),1,16))),
    player_id uuid not null,
    member_id uuid not null,
    team_id uuid not null,
    season_id uuid not null,
    description text not null,
    due_date date not null,
    amount numeric not null,
    currency text not null,
    version_id uuid,
    issued_by uuid not null,
    issued_at timestamptz not null default clock_timestamp(),
    foreign key(organisation_id,version_id) references public.finance_link_versions(organisation_id,id)
);
create table public.finance_request_readers (
    issue_id uuid references public.finance_request_issues,
    user_id uuid not null,
    address text not null,
    contact_id uuid,
    verified_at timestamptz,
    primary key(issue_id,user_id)
);
alter table public.finance_request_issues enable row level security;
alter table public.finance_request_readers enable row level security;
revoke all on public.finance_request_issues,public.finance_request_readers from public,anon,authenticated,service_role;

-- Match current verified identities both at issue and at every subsequent read.
create function public.finance_eligible_readers(p_org uuid,p_player uuid)
returns table (user_id uuid,address text,contact_id uuid,verified_at timestamptz)
language sql stable security definer set search_path='' as $$
    with candidates as (
        select lower(trim(p.email)) as address,null::uuid as contact_id,null::timestamptz as verified_at
        from public.club_players p where p.organisation_id=p_org and p.id=p_player and p.active
            and p.squad_age_classification='adult' and p.squad_email_consent
            and not exists(select 1 from public.club_players other where other.active and other.organisation_id=p_org
                and other.id<>p_player and lower(trim(other.email))=lower(trim(p.email)))
        union all
        select lower(trim(g.email)),g.contact_id,g.verified_at
        from public.club_players p join public.club_calendar_guardians g on g.player_id=p.id
        join public.communication_contacts c on c.id=g.contact_id and c.organisation_id=p.organisation_id
        where p.id=p_player and p.organisation_id=p_org and p.active and p.squad_age_classification is distinct from 'adult'
            and c.active and c.subject_type='guardian' and c.operational_email_enabled
            and g.revoked_at is null and g.verified_at is not null and g.verified_by is not null and g.email=c.email
    )
    select u.id,x.address,x.contact_id,x.verified_at from candidates x join auth.users u on lower(u.email)=x.address
    where u.email_confirmed_at is not null and u.deleted_at is null and (u.banned_until is null or u.banned_until<now())
        and not exists(select 1 from public.communication_contacts c where c.organisation_id=p_org
            and c.active and lower(trim(c.email))=x.address and not c.operational_email_enabled)
$$;
revoke all on function public.finance_eligible_readers(uuid,uuid) from public,anon,authenticated,service_role;

create function public.freeze_finance_request() returns trigger language plpgsql security definer set search_path='' as $$
declare
    v public.finance_link_status%rowtype;
    issue uuid;
    matched_category text:=coalesce(nullif(new.metadata->>'collection_category',''),new.charge_type);
begin
    if public.club_finance_has_full_access(new.organisation_id) is not true or new.created_by is distinct from auth.uid()
        or not exists(select 1 from public.club_squad_members m where m.id=new.squad_member_id and m.active
            and (m.organisation_id,m.player_id,m.season_id,m.team_id)=(new.organisation_id,new.player_id,new.season_id,new.team_id))
    then raise exception 'Unauthorised payment request' using errcode='42501'; end if;
    if matched_category<>new.charge_type and not exists(
        select 1 from public.club_finance_charge_types t where t.organisation_id=new.organisation_id
            and t.active and t.canonical_type=matched_category
    ) then raise exception 'Invalid collection category'; end if;
    perform pg_advisory_xact_lock(hashtextextended('finance-links-' || new.organisation_id::text,0));
    select * into v from public.finance_link_status x where x.organisation_id=new.organisation_id
        and x.currency=new.currency and x.state='approved' and (x.category is null or x.category=matched_category)
        and (x.team_id is null or x.team_id=new.team_id)
        order by (x.team_id is not null) desc,(x.category is not null) desc limit 1;
    -- Never fall through to a different merchant on a fixed amount mismatch.
    insert into public.finance_request_issues(organisation_id,charge_id,batch_id,player_id,member_id,team_id,season_id,
        description,due_date,amount,currency,version_id,issued_by)
    values(new.organisation_id,new.id,(new.metadata->>'payment_request_id')::uuid,new.player_id,new.squad_member_id,
        new.team_id,new.season_id,new.description,new.due_date,new.amount_due,new.currency,
        case when v.fixed_amount is null or v.fixed_amount=new.amount_due then v.id end,auth.uid())
    returning id into issue;
    insert into public.finance_request_readers
    select issue,r.user_id,r.address,r.contact_id,r.verified_at from public.finance_eligible_readers(new.organisation_id,new.player_id) r
    on conflict do nothing;
    return new;
end $$;
revoke all on function public.freeze_finance_request() from public,anon,authenticated,service_role;
create trigger freeze_finance_request after insert on public.club_player_charges
for each row when (new.metadata->>'payment_request_id' is not null) execute function public.freeze_finance_request();

create function public.private_finance_request(p_issue uuid)
returns jsonb language sql stable security definer set search_path='' as $$
    select jsonb_build_object('club',o.name,'colour',o.primary_colour,'team',t.name,'player',p.first_name,
        'title',i.description,'due',i.due_date,'reference',i.reference,'currency',i.currency,'amount',b.outstanding_amount,
        'provider',v.provider,'host',v.host,'manual',v.id is null)
    from public.finance_request_issues i join public.finance_request_readers r on r.issue_id=i.id and r.user_id=auth.uid()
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
    left join public.finance_link_status v on v.id=i.version_id and v.organisation_id=o.id
        and v.state='approved' and v.currency=i.currency and (v.fixed_amount is null or v.fixed_amount=b.outstanding_amount)
    where i.id=p_issue
$$;
revoke all on function public.private_finance_request(uuid) from public,anon,service_role;
grant execute on function public.private_finance_request(uuid) to authenticated;

-- Single-recipient preview contract. No arbitrary address, message replay or delivery.
create function public.finance_request_preview(p_org uuid,p_charge uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
    if public.club_finance_has_full_access(p_org) is not true then raise exception 'Finance access required' using errcode='42501'; end if;
    return (select jsonb_build_object('issue',i.id,'reference',i.reference,'eligible',count(a.user_id),'batch',i.batch_id)
        from public.finance_request_issues i left join public.finance_request_readers r on r.issue_id=i.id
        left join lateral public.finance_eligible_readers(i.organisation_id,i.player_id) a on a.user_id=r.user_id
            and a.address=r.address and a.contact_id is not distinct from r.contact_id and a.verified_at is not distinct from r.verified_at
        where i.charge_id=p_charge and i.organisation_id=p_org group by i.id);
end $$;
revoke all on function public.finance_request_preview(uuid,uuid) from public,anon,service_role;
grant execute on function public.finance_request_preview(uuid,uuid) to authenticated;
commit;
