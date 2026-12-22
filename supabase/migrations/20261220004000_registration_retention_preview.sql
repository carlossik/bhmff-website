begin;
create table public.club_registration_retention_policies (
    organisation_id uuid primary key references public.organisations(id),
    address_months integer not null default 12 check(address_months between 1 and 120),
    audit_months integer not null default 24 check(audit_months between address_months and 120),
    unsuccessful_days integer not null default 90 check(unsuccessful_days between 1 and 3650)
);

create table public.club_registration_retention_holds (
    id bigint generated always as identity primary key,
    organisation_id uuid not null references public.organisations(id),
    subject_type text not null check(subject_type in ('registration','player','guardian')),
    subject_id uuid not null,
    reason text not null check(length(btrim(reason)) between 1 and 500),
    authorised_by uuid not null,
    created_at timestamptz not null default now(),
    released_at timestamptz
);

create table public.club_residential_address_history (
    event_id bigint primary key references public.club_residential_address_audit(id) on delete restrict,
    previous_address jsonb,
    new_address jsonb
);

alter table public.club_registration_retention_policies enable row level security;
alter table public.club_registration_retention_holds enable row level security;
alter table public.club_residential_address_history enable row level security;
revoke all on public.club_registration_retention_policies,public.club_registration_retention_holds,
    public.club_residential_address_history from public,anon,authenticated,service_role;

insert into public.club_residential_address_history(event_id,previous_address,new_address)
select id,previous_address,new_address from public.club_residential_address_audit
where previous_address is not null or new_address is not null;
create or replace function public.change_squad_residential_addresses(p_org uuid,p_member uuid,p_subjects jsonb,p_address jsonb,
    p_effective_on date,p_reason text,p_confirmed boolean)
returns integer language plpgsql security definer set search_path='' as $$
declare target record; prior public.club_residential_addresses; next_address jsonb; changed integer:=0; event_id bigint;
begin
    if auth.uid() is null or p_confirmed is distinct from true or p_effective_on is null or p_effective_on>current_date
       or coalesce(length(btrim(p_reason)),0) not between 1 and 500
       or jsonb_typeof(p_subjects) is distinct from 'array'
    then raise exception 'Confirm the affected family members, effective date and reason.' using errcode='22023'; end if;
    if jsonb_array_length(p_subjects) not between 1 and 30 then
        raise exception 'Select between 1 and 30 family members.' using errcode='22023';
    end if;
    next_address:=public.normalise_registration_address(p_address);
    perform pg_advisory_xact_lock(hashtextextended('registration-address:'||p_org::text,0));
    if exists (
        select from jsonb_to_recordset(p_subjects) x(subject_type text,subject_id uuid)
        where not exists(select from public.registration_address_scope(p_org,p_member) f
            where f.subject_type=x.subject_type and f.subject_id=x.subject_id)
    ) then raise exception 'One or more selected records are outside your authorised family scope.' using errcode='42501'; end if;

    for target in select distinct * from jsonb_to_recordset(p_subjects) x(subject_type text,subject_id uuid)
        order by subject_type,subject_id loop
        select a.* into prior from public.club_residential_addresses a
        where a.organisation_id=p_org and a.subject_type=target.subject_type and a.subject_id=target.subject_id for update;
        if prior.effective_on>p_effective_on then
            raise exception 'Use a date on or after the current address effective date.' using errcode='22023';
        end if;
        if prior.address is not distinct from next_address and prior.effective_on=p_effective_on then continue; end if;
        insert into public.club_residential_addresses(organisation_id,subject_type,subject_id,address,effective_on)
        values(p_org,target.subject_type,target.subject_id,next_address,p_effective_on)
        on conflict(organisation_id,subject_type,subject_id) do update
        set address=excluded.address,effective_on=excluded.effective_on;
        insert into public.club_residential_address_audit(organisation_id,subject_type,subject_id,actor_id,action,
            effective_on,reason)
        values(p_org,target.subject_type,target.subject_id,auth.uid(),'change',p_effective_on,btrim(p_reason)) returning id into event_id;
        insert into public.club_residential_address_history(event_id,previous_address,new_address)
        values(event_id,prior.address,next_address);
        changed:=changed+1;
    end loop;
    return changed;
end;
$$;

alter table public.club_residential_address_audit drop column previous_address, drop column new_address;

create function public.preview_club_registration_retention(p_org uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare policy public.club_registration_retention_policies;
begin
    if not public.club_registration_pilot_enabled(p_org) then return null; end if;
    select * into policy from public.club_registration_retention_policies where organisation_id=p_org;
    return (
        with holds as (
            select subject_type,subject_id from public.club_registration_retention_holds
            where organisation_id=p_org and released_at is null
        ), events as (
            select a.* from public.club_residential_address_audit a where a.organisation_id=p_org
            and not exists(select from holds h where h.subject_type=a.subject_type and h.subject_id=a.subject_id)
        )
        select jsonb_build_object(
            'historicalAddressRows', (select count(*) from events a join public.club_residential_address_history h on h.event_id=a.id
                where a.changed_at < now()-make_interval(months=>coalesce(policy.address_months,12))),
            'auditEvents', (select count(*) from events a
                where a.changed_at < now()-make_interval(months=>coalesce(policy.audit_months,24))),
            'unsuccessfulApplications', (select count(*) from public.club_registration_submissions r
                join public.club_registration_links l on l.id=r.link_id
                where l.organisation_id=p_org and r.review_state='rejected'
                and r.reviewed_at < now()-make_interval(days=>coalesce(policy.unsuccessful_days,90))
                and not exists(select from holds h where h.subject_type='registration' and h.subject_id=r.id)),
            'activeHolds', (select count(*) from holds)
        )
    );
end;
$$;
revoke all on function public.preview_club_registration_retention(uuid) from public,anon,authenticated,service_role;
grant execute on function public.preview_club_registration_retention(uuid) to service_role;
commit;
