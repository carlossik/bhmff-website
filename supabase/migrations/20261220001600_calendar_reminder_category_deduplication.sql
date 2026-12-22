begin;

alter table public.club_calendar_rsvp_followups
    drop constraint club_calendar_rsvp_followups_event_id_recipient_key_key,
    add constraint club_calendar_rsvp_followups_category_key
        unique(event_id, recipient_key, reminder_kind);

create or replace function public.queue_calendar_rsvp_followups(p_event uuid)
returns integer language plpgsql security definer set search_path='' as $$
declare session_row public.club_calendar_events; queued integer;
begin
    select * into session_row from public.club_calendar_events where id=p_event;
    if auth.uid() is null or session_row.id is null or
        not coalesce(public.calendar_can_manage(session_row.organisation_id,session_row.team_id), false) then
        raise exception 'Calendar access required.' using errcode='42501';
    end if;
    insert into public.club_calendar_rsvp_followups(event_id,invitation_id,recipient_key,requested_by)
    select distinct on (coalesce(r.squad_member_id,r.contact_id))
        p_event,r.id,coalesce(r.squad_member_id,r.contact_id),auth.uid()
    from public.club_calendar_reminders r
    where r.event_id=p_event and public.calendar_followup_eligible(r.id)
    order by coalesce(r.squad_member_id,r.contact_id),r.id
    on conflict(event_id, recipient_key, reminder_kind) do nothing;
    get diagnostics queued = row_count;
    return queued;
end $$;

create or replace function public.queue_selected_calendar_rsvp_followups(p_event uuid, p_recipients uuid[])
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
    on conflict(event_id, recipient_key, reminder_kind) do nothing;

    get diagnostics queued = row_count;
    return queued;
end;
$$;

create or replace function public.queue_calendar_maybe_followups(p_event uuid)
returns integer language plpgsql security definer set search_path='' as $$
declare session_row public.club_calendar_events; queued integer;
begin
    select * into session_row from public.club_calendar_events where id=p_event;
    if auth.uid() is null or session_row.id is null or
        not coalesce(public.calendar_can_manage(session_row.organisation_id,session_row.team_id), false) then
        raise exception 'Calendar access required.' using errcode='42501';
    end if;

    insert into public.club_calendar_rsvp_followups(event_id,invitation_id,recipient_key,requested_by,reminder_kind)
    select distinct on (r.squad_member_id)
        p_event,r.id,r.squad_member_id,auth.uid(),'maybe'
    from public.club_calendar_reminders r
    join public.club_calendar_current_rsvps c on c.event_id=r.event_id and c.squad_member_id=r.squad_member_id
    where r.event_id=p_event and public.calendar_followup_eligible(r.id, 'maybe')
    order by r.squad_member_id, (r.contact_id=c.contact_id) desc nulls last, r.id
    on conflict(event_id, recipient_key, reminder_kind) do nothing;
    get diagnostics queued = row_count;
    return queued;
end $$;

revoke all on function public.queue_selected_calendar_rsvp_followups(uuid,uuid[]) from public,anon,service_role;
grant execute on function public.queue_selected_calendar_rsvp_followups(uuid,uuid[]) to authenticated;
-- Authorise the Maybe queue only with the compatible worker release.
revoke execute on function public.queue_calendar_maybe_followups(uuid) from authenticated;
commit;
