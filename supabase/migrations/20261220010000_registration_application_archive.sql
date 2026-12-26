begin;
create table public.club_registration_application_archives (
    id bigint generated always as identity primary key,
    submission_id uuid not null references public.club_registration_submissions(id),
    organisation_id uuid not null references public.organisations(id),
    archived boolean not null,
    changed_by uuid not null references auth.users(id),
    changed_at timestamptz not null default clock_timestamp()
);
create index club_registration_application_archive_current on public.club_registration_application_archives(submission_id,id desc);
alter table public.club_registration_application_archives enable row level security;
revoke all on public.club_registration_application_archives from public,anon,authenticated,service_role;

create function public.set_club_registration_application_archive(p_org uuid,p_submission uuid,p_archive boolean)
returns void language plpgsql security definer set search_path='' as $$
declare previous boolean;
begin
    if p_archive is null or not public.club_registration_pilot_enabled(p_org)
        or not public.has_customer_communications_membership(p_org,true) then
        raise insufficient_privilege using message='Club registration access is required.';
    end if;
    perform 1 from public.club_registration_submissions r join public.club_registration_links l on l.id=r.link_id
        where r.id=p_submission and l.organisation_id=p_org
            and public.calendar_can_manage(p_org,l.team_id) for update of r;
    if not found then raise insufficient_privilege using message='Application is unavailable in this club and team scope.'; end if;
    select a.archived into previous from public.club_registration_application_archives a
        where a.submission_id=p_submission order by a.id desc limit 1;
    if coalesce(previous,false) is distinct from p_archive then
        insert into public.club_registration_application_archives(submission_id,organisation_id,archived,changed_by)
        values(p_submission,p_org,p_archive,auth.uid());
    end if;
end;
$$;

create function public.list_archived_club_registration_applications(p_org uuid)
returns table(submission_id uuid)
language sql stable security definer set search_path='' as $$
    select r.id from public.club_registration_submissions r join public.club_registration_links l on l.id=r.link_id
    join lateral (select a.archived from public.club_registration_application_archives a
        where a.organisation_id=p_org and a.submission_id=r.id order by a.id desc limit 1) current on current.archived
    where l.organisation_id=p_org and public.club_registration_pilot_enabled(p_org)
        and public.has_customer_communications_membership(p_org,true) and public.calendar_can_manage(p_org,l.team_id);
$$;


revoke all on function public.set_club_registration_application_archive(uuid,uuid,boolean),
    public.list_archived_club_registration_applications(uuid) from public,anon,authenticated,service_role;
grant execute on function public.set_club_registration_application_archive(uuid,uuid,boolean),
    public.list_archived_club_registration_applications(uuid) to authenticated;
commit;