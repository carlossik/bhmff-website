begin;

-- Directory entries do not confer membership, calendar or messaging privileges.
-- Protect both references on the existing private staff relation.
create function public.club_staff_reference_check() returns trigger
language plpgsql security definer set search_path='' as $$
begin
    if tg_op = 'UPDATE' and new.organisation_id is distinct from old.organisation_id then
        raise exception 'Staff assignments cannot move between organisations' using errcode='42501';
    end if;
    if tg_table_name = 'coaches' then
        if new.club_id is not null and not exists (
            select from public.clubs c where c.id=new.club_id and c.organisation_id=new.organisation_id
        ) then raise exception 'Club outside workspace' using errcode='42501'; end if;
    else
        if not exists (
            select from public.organisation_memberships m join public.profiles p on p.id=m.user_id
            where m.user_id=new.user_id and m.organisation_id=new.organisation_id and m.active and p.active
                and m.role='match_official'
        ) then raise exception 'An active team staff account is required' using errcode='42501'; end if;
    end if;
    if new.team_id is not null and not exists (
        select from public.teams t where t.id=new.team_id and t.organisation_id=new.organisation_id
    ) then raise exception 'Team outside workspace' using errcode='42501'; end if;
    return new;
end $$;
revoke all on function public.club_staff_reference_check() from public,anon,authenticated,service_role;
create trigger club_staff_reference_check before insert or update of organisation_id,team_id,club_id
    on public.coaches for each row execute function public.club_staff_reference_check();

-- Job title is descriptive. Existing calendar_can_manage and RLS remain authoritative.
alter table public.club_calendar_coaches add column duty text not null default 'coach'
    check (duty in ('coach','manager','official'));
create trigger calendar_staff_reference_check before insert or update
    on public.club_calendar_coaches for each row execute function public.club_staff_reference_check();
notify pgrst,'reload schema';
commit;
