begin;

alter table public.club_calendar_rsvp_followups
    add column reminder_kind text not null default 'outstanding'
        check (reminder_kind in ('outstanding','maybe'));

create function public.calendar_followup_eligible(p_invitation uuid, p_kind text)
returns boolean language sql stable security definer set search_path='' as $$
    select exists (
        select from public.club_calendar_reminders r
        join public.club_calendar_events e on e.id=r.event_id
        join public.organisations o on o.id=e.organisation_id
        left join public.club_calendar_current_rsvps current_rsvp
          on current_rsvp.event_id=r.event_id and current_rsvp.squad_member_id=r.squad_member_id
        where r.id=p_invitation and r.channel='email' and r.status='accepted'
          and e.status='scheduled' and e.starts_at-make_interval(mins=>e.rsvp_cutoff_minutes)>now()
          and o.status='active' and o.subscription_status in ('active','trial','past_due')
          and 'Calendar'=any(o.enabled_modules)
          and (o.subscription_status<>'trial' or o.trial_end>now())
          and (o.pilot_expires_at is null or o.pilot_expires_at>now() or o.subscription_status='active')
          and exists (select from public.calendar_guardian_targets(e.id,r.contact_id,'email') t
                      where t.squad_member_id is not distinct from r.squad_member_id)
          and (
            (p_kind='maybe' and current_rsvp.response='maybe')
            or (p_kind='outstanding' and current_rsvp.response is null and not exists (
              select from public.club_calendar_reminders other
              where other.event_id=r.event_id and other.response is not null
                and (other.squad_member_id=r.squad_member_id or
                    (r.squad_member_id is null and other.squad_member_id is null and other.contact_id=r.contact_id))
            ))
          )
    );
$$;
revoke all on function public.calendar_followup_eligible(uuid,text) from public, anon, authenticated;
grant execute on function public.calendar_followup_eligible(uuid,text) to service_role;

create or replace function public.calendar_followup_eligible(p_invitation uuid)
returns boolean language sql stable security definer set search_path='' as $$
    select public.calendar_followup_eligible(p_invitation, 'outstanding');
$$;

create function public.queue_calendar_maybe_followups(p_event uuid)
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
    on conflict(event_id,recipient_key) do nothing;
    get diagnostics queued = row_count;
    return queued;
end $$;
revoke all on function public.queue_calendar_maybe_followups(uuid) from public, anon, service_role;
grant execute on function public.queue_calendar_maybe_followups(uuid) to authenticated;

commit;
