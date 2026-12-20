begin;

create function public.preview_calendar_email_broadcast(p_event uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
    session_row public.club_calendar_events;
begin
    select * into session_row from public.club_calendar_events where id = p_event;
    if auth.uid() is null or session_row.id is null or
        not coalesce(public.calendar_can_manage(session_row.organisation_id, session_row.team_id), false) then
        raise exception 'Calendar access required.' using errcode = '42501';
    end if;

    return (
        select coalesce(jsonb_agg(jsonb_build_object(
            'contactId', c.id, 'name', c.display_name, 'eligibility', eligibility.reason
        ) order by c.display_name, c.id), '[]'::jsonb)
        from public.communication_contacts c
        cross join lateral (
            select case
                when nullif(btrim(c.email), '') is null then 'missing_email'
                when c.operational_email_enabled is not true then 'email_not_permitted'
                when not exists (
                    select from public.calendar_guardian_targets(p_event, c.id, 'email')
                ) then 'recipient_not_verified'
                else 'eligible'
            end as reason
        ) eligibility
        where c.organisation_id = session_row.organisation_id
          and c.team_id = session_row.team_id
          and c.active
    );
end;
$$;

revoke all on function public.preview_calendar_email_broadcast(uuid) from public, anon, service_role;
grant execute on function public.preview_calendar_email_broadcast(uuid) to authenticated;

commit;
