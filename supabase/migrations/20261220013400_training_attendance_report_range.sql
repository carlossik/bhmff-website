begin;

-- Keep the existing season-summary RPC available to deployed clients.
create function public.training_attendance_report_range(
    p_org uuid,p_team uuid,p_season uuid,p_from date,p_to date
) returns jsonb language plpgsql stable security invoker set search_path='' as $$
begin
    if p_from > p_to then
        raise exception 'The start date must be on or before the end date' using errcode='22023';
    end if;

    return (
        with sessions as (
            select e.*
            from public.club_calendar_events e
            where e.organisation_id=p_org and e.team_id=p_team and e.season_id=p_season
                and public.calendar_can_manage(p_org,p_team) and e.event_type='training'
                and e.status='scheduled' and e.starts_at<=now()
                and (p_from is null or (e.starts_at at time zone e.timezone)::date>=p_from)
                and (p_to is null or (e.starts_at at time zone e.timezone)::date<=p_to)
        ), summary as (
            select sm.id as member_id,concat_ws(' ',p.first_name,p.last_name) as player_name,
                p.first_name,p.last_name,
                count(*) filter(where a.attendance='present') as present,
                count(*) filter(where a.attendance='late') as late,
                count(*) filter(where a.attendance='absent') as absent,
                count(*) filter(where a.attendance='excused') as excused
            from sessions e
            join public.club_calendar_attendance a on a.event_id=e.id
            join public.club_squad_members sm on sm.id=a.squad_member_id
                and (sm.organisation_id,sm.team_id,sm.season_id)=(e.organisation_id,e.team_id,e.season_id)
            join public.club_players p on p.id=sm.player_id and p.organisation_id=e.organisation_id
            where a.attendance<>'unknown'
            group by sm.id,p.first_name,p.last_name
        )
        select jsonb_build_object(
            'summary',coalesce((select jsonb_agg(to_jsonb(s)-'first_name'-'last_name'
                order by s.last_name,s.first_name,s.member_id) from summary s),'[]'::jsonb),
            'sessions',coalesce((select jsonb_agg(e order by e.starts_at desc,e.id) from sessions e),'[]'::jsonb)
        )
    );
end;
$$;
revoke all on function public.training_attendance_report_range(uuid,uuid,uuid,date,date)
    from public,anon,authenticated,service_role;
grant execute on function public.training_attendance_report_range(uuid,uuid,uuid,date,date) to authenticated;
notify pgrst,'reload schema';
commit;
