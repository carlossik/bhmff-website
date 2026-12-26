begin;
set local lock_timeout='5s';

-- Replace the two single-column references atomically. Keep one relationship
-- per parent for PostgREST embedding. Existing mismatches abort validation.
create unique index teams_org_id_for_seasons on public.teams(organisation_id,id);
create unique index club_seasons_org_id_for_teams on public.club_seasons(organisation_id,id);
alter table public.club_team_seasons
    drop constraint club_team_seasons_team_id_fkey,
    drop constraint club_team_seasons_season_id_fkey,
    add constraint club_team_seasons_team_id_fkey foreign key(organisation_id,team_id)
        references public.teams(organisation_id,id) on delete cascade,
    add constraint club_team_seasons_season_id_fkey foreign key(organisation_id,season_id)
        references public.club_seasons(organisation_id,id) on delete cascade;

-- Reuse the active club administrator / operations manager scope from 055.
do $$
declare rel regclass;
begin
    foreach rel in array array['public.club_team_seasons'::regclass,'public.club_seasons'::regclass] loop
        execute format('create policy scoped_season_insert on %s as restrictive for insert to authenticated
          with check (public.can_manage_team_branding(organisation_id))',rel);
        execute format('create policy scoped_season_update on %s as restrictive for update to authenticated
          using (public.can_manage_team_branding(organisation_id))
          with check (public.can_manage_team_branding(organisation_id))',rel);
        execute format('create policy scoped_season_delete on %s as restrictive for delete to authenticated
          using (public.can_manage_team_branding(organisation_id))',rel);
    end loop;
end $$;

create function public.check_new_season_link() returns trigger language plpgsql
security definer set search_path='' as $$
begin
    if tg_op='UPDATE' then
        if (new.organisation_id,new.team_id,new.season_id) is distinct from
            (old.organisation_id,old.team_id,old.season_id) then
            raise exception 'Create a new team season link instead of moving its history.' using errcode='23514';
        end if;
        if new.status<>'active' or old.status='active' then return new; end if;
    end if;
    perform from public.club_seasons where id=new.season_id and organisation_id=new.organisation_id
        and status in ('active','draft') for share;
    if not found then raise exception 'Select an open season in this club.' using errcode='23514'; end if;
    return new;
end $$;
revoke all on function public.check_new_season_link() from public,anon,authenticated,service_role;
create trigger check_new_season_link before insert or update on public.club_team_seasons
    for each row execute function public.check_new_season_link();
notify pgrst,'reload schema';
commit;
