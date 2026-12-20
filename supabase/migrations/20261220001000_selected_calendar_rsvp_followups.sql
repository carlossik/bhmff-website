begin;

create function public.queue_selected_calendar_rsvp_followups(p_event uuid, p_recipients uuid[])
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
    session_row public.club_calendar_events;
    queued integer;
begin
    select * into session_row from public.club_calendar_events where id = p_event;
    if auth.uid() is null or session_row.id is null or
        not coalesce(public.calendar_can_manage(session_row.organisation_id, session_row.team_id), false) then
        raise exception 'Calendar access required.' using errcode = '42501';
    end if;

    if p_recipients is null or cardinality(p_recipients) not between 1 and 250 then
        raise exception 'Select between 1 and 250 participants.' using errcode = '22023';
    end if;

    insert into public.club_calendar_rsvp_followups(event_id, invitation_id, recipient_key, requested_by)
    select distinct on (coalesce(r.squad_member_id, r.contact_id))
        p_event, r.id, coalesce(r.squad_member_id, r.contact_id), auth.uid()
    from public.club_calendar_reminders r
    where r.event_id = p_event
      and coalesce(r.squad_member_id, r.contact_id) = any(p_recipients)
      and public.calendar_followup_eligible(r.id)
    order by coalesce(r.squad_member_id, r.contact_id), r.id
    on conflict(event_id, recipient_key) do nothing;

    get diagnostics queued = row_count;
    return queued;
end;
$$;

revoke all on function public.queue_selected_calendar_rsvp_followups(uuid, uuid[]) from public, anon;
grant execute on function public.queue_selected_calendar_rsvp_followups(uuid, uuid[]) to authenticated;

commit;
