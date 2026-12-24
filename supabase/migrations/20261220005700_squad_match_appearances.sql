begin;
create function public.get_squad_match_appearances(p_org uuid,p_member uuid)
returns table(fixture_id uuid,selection text,appearance text)
language sql stable security definer set search_path='' as $$
    select f.id, a.selection_role,
        case when f.status='played' and a.appearance_status in ('played','unused_substitute','absent')
            then a.appearance_status end
    from public.club_squad_members sm
    join public.club_match_squad_members a on a.squad_member_id=sm.id and a.organisation_id=sm.organisation_id
    join public.club_match_squads ms on ms.id=a.match_squad_id and ms.organisation_id=sm.organisation_id
        and ms.team_id=sm.team_id and ms.season_id=sm.season_id
    join public.club_fixtures f on f.id=ms.fixture_id and f.organisation_id=sm.organisation_id
        and f.team_id=sm.team_id and f.season_id=sm.season_id
    where sm.id=p_member and sm.organisation_id=p_org and sm.active
        and auth.uid() is not null and public.calendar_can_manage(p_org,sm.team_id)
        and ms.status in ('confirmed','completed') and f.status not in ('proposed','cancelled')
$$;
revoke all on function public.get_squad_match_appearances(uuid,uuid) from public,anon,service_role;
grant execute on function public.get_squad_match_appearances(uuid,uuid) to authenticated;
commit;
