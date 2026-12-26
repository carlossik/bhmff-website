begin;
-- Report actual training records only. Missing attendance never counts as absence.
create function public.training_attendance_summary(p_org uuid,p_team uuid,p_season uuid)
returns table(member_id uuid,player_name text,present bigint,late bigint,absent bigint,excused bigint)
language sql stable security invoker set search_path='' as $$
    select sm.id,concat_ws(' ',p.first_name,p.last_name),
        count(*) filter(where a.attendance='present'),
        count(*) filter(where a.attendance='late'),
        count(*) filter(where a.attendance='absent'),
        count(*) filter(where a.attendance='excused')
    from public.club_calendar_events e
    join public.club_calendar_attendance a on a.event_id=e.id
    join public.club_squad_members sm on sm.id=a.squad_member_id and sm.organisation_id=e.organisation_id
        and sm.season_id=e.season_id and sm.team_id=e.team_id
    join public.club_players p on p.id=sm.player_id and p.organisation_id=e.organisation_id
    where e.organisation_id=p_org and e.team_id=p_team and e.season_id=p_season
        and public.calendar_can_manage(p_org,p_team) and e.event_type='training'
        and e.status='scheduled' and e.starts_at<=now() and a.attendance<>'unknown'
    group by sm.id,p.first_name,p.last_name order by p.last_name,p.first_name,sm.id;
$$;
revoke all on function public.training_attendance_summary(uuid,uuid,uuid) from public,anon,service_role;
grant execute on function public.training_attendance_summary(uuid,uuid,uuid) to authenticated;
notify pgrst,'reload schema';
commit;
