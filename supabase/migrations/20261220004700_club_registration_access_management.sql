begin;
create table public.club_registration_access_audit (
    id bigint generated always as identity primary key,
    organisation_id uuid not null references public.organisations(id),
    staff_user_id uuid not null,
    actor_user_id uuid,
    actor_database_role text not null,
    permission text not null check(permission in ('medical','residential_address')),
    enabled boolean not null,
    recorded_at timestamptz not null default now()
);
alter table public.club_registration_access_audit enable row level security;
revoke all on public.club_registration_access_audit from public,anon,authenticated,service_role;

create function public.audit_club_registration_access()
returns trigger language plpgsql security definer set search_path='' as $$
begin
    if tg_op='UPDATE' and (old.revoked_at is null)=(new.revoked_at is null) then return new; end if;
    insert into public.club_registration_access_audit(organisation_id,staff_user_id,actor_user_id,actor_database_role,permission,enabled)
    values(new.organisation_id,new.user_id,auth.uid(),session_user,
        case when tg_table_name='club_registration_safeguarding_staff' then 'medical' else 'residential_address' end,new.revoked_at is null);
    return new;
end;
$$;
revoke all on function public.audit_club_registration_access() from public,anon,authenticated,service_role;
create trigger audit_registration_medical_access after insert or update on public.club_registration_safeguarding_staff
for each row execute function public.audit_club_registration_access();
create trigger audit_registration_address_access after insert or update on public.club_residential_address_staff
for each row execute function public.audit_club_registration_access();

create function public.manage_club_registration_access(p_org uuid,p_user uuid default null,
    p_medical boolean default null,p_addresses boolean default null)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
    if not public.club_registration_pilot_enabled(p_org)
       or not exists(select from public.organisation_memberships m join public.profiles p on p.id=m.user_id and p.active
          where m.organisation_id=p_org and m.user_id=auth.uid() and m.active and m.role='super_admin')
    then raise exception 'Club administrator access to registration is required.' using errcode='42501'; end if;
    if p_user is not null then
        if p_medical is null or p_addresses is null or not exists(
            select from public.organisation_memberships m join public.profiles p on p.id=m.user_id and p.active
            where m.organisation_id=p_org and m.user_id=p_user and m.active and m.role in ('super_admin','competition_manager'))
        then raise exception 'Select an active authorised club administrator.' using errcode='42501'; end if;
        perform pg_advisory_xact_lock(hashtextextended('registration-access:'||p_org::text||':'||p_user::text,0));
        if p_medical then
            insert into public.club_registration_safeguarding_staff(organisation_id,user_id) values(p_org,p_user)
            on conflict(organisation_id,user_id) do update set revoked_at=null;
        else
            update public.club_registration_safeguarding_staff set revoked_at=now()
            where organisation_id=p_org and user_id=p_user and revoked_at is null;
        end if;
        if p_addresses then
            insert into public.club_residential_address_staff(organisation_id,user_id) values(p_org,p_user)
            on conflict(organisation_id,user_id) do update set revoked_at=null;
        else
            update public.club_residential_address_staff set revoked_at=now(),can_view_restricted=false
            where organisation_id=p_org and user_id=p_user and revoked_at is null;
        end if;
    end if;
    return (select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'name',p.full_name,'email',p.email,
        'medical',s.user_id is not null,'addresses',a.user_id is not null) order by p.full_name,p.id),'[]'::jsonb)
        from public.organisation_memberships m join public.profiles p on p.id=m.user_id and p.active
        left join public.club_registration_safeguarding_staff s on s.organisation_id=p_org and s.user_id=p.id and s.revoked_at is null
        left join public.club_residential_address_staff a on a.organisation_id=p_org and a.user_id=p.id and a.revoked_at is null
        where m.organisation_id=p_org and m.active and m.role in ('super_admin','competition_manager'));
end;
$$;
revoke all on function public.manage_club_registration_access(uuid,uuid,boolean,boolean) from public,anon,service_role;
grant execute on function public.manage_club_registration_access(uuid,uuid,boolean,boolean) to authenticated;
commit;
