begin;

-- Reuse the canonical response writer and its audit and deduplication tables.
create function public.record_academy_whatsapp_rsvp_button(
    p_waba text,p_phone text,p_sender text,p_message text,p_provider_at timestamptz,p_token text,p_response text
) returns boolean language plpgsql security definer set search_path='' as $$
begin
    if not exists (
        select from public.club_calendar_reminders i join public.club_calendar_events e on e.id=i.event_id
        where i.token_hash=encode(extensions.digest(p_token,'sha256'),'hex')
          and public.club_registration_pilot_enabled(e.organisation_id)
    ) then return false; end if;
    return public.record_calendar_whatsapp_response(p_waba,p_phone,p_sender,p_message,p_provider_at,p_token,p_response);
end;
$$;
revoke all on function public.record_academy_whatsapp_rsvp_button(text,text,text,text,timestamptz,text,text) from public,anon,authenticated;
grant execute on function public.record_academy_whatsapp_rsvp_button(text,text,text,text,timestamptz,text,text) to service_role;

-- Automated work has no initiating human. Manual queue rows retain their actor.
alter table public.club_calendar_rsvp_followups alter column requested_by drop not null;
alter table public.club_calendar_rsvp_followups add column automatically_queued boolean not null default false;
alter table public.club_calendar_rsvp_followups add constraint calendar_followup_actor
    check ((automatically_queued and requested_by is null) or (not automatically_queued and requested_by is not null));

create function public.queue_due_academy_rsvp_followups(p_limit integer default 25)
returns integer language plpgsql security definer set search_path='' as $$
declare queued integer;
begin
    with candidates as (
        select distinct on (e.id, r.squad_member_id)
            e.id event_id,r.squad_member_id member_id,r.id invitation_id,e.starts_at
        from public.club_calendar_events e
        join public.club_registration_pilot p on p.organisation_id=e.organisation_id and p.enabled
        join public.club_calendar_reminders r on r.event_id=e.id
        join public.communication_contacts c on c.id=r.contact_id and c.organisation_id=e.organisation_id
        join public.communication_settings cfg on cfg.organisation_id=e.organisation_id and cfg.email_enabled
        where e.status='scheduled' and e.reminder_minutes is not null
          and e.starts_at-make_interval(mins=>e.reminder_minutes)<=now()
          and e.starts_at-make_interval(mins=>e.rsvp_cutoff_minutes)>now()
          and r.squad_member_id is not null and r.channel='email' and r.status='accepted'
          and r.created_at<=now()-interval '1 hour'
          and c.operational_email_enabled and nullif(btrim(c.email),'') is not null
          and public.calendar_followup_eligible(r.id)
          and not exists(select from public.club_calendar_current_rsvps current_reply
            where current_reply.event_id=e.id and current_reply.squad_member_id=r.squad_member_id)
          and not exists(select from public.club_calendar_rsvp_followups f
            where f.event_id=e.id and f.recipient_key=r.squad_member_id and f.reminder_kind='outstanding')
        order by e.id,r.squad_member_id,r.created_at desc,r.id
    )
    insert into public.club_calendar_rsvp_followups(event_id,invitation_id,recipient_key,automatically_queued)
    select event_id,invitation_id,member_id,true from candidates
    order by starts_at,event_id,member_id
    limit least(greatest(coalesce(p_limit,25),1),50)
    on conflict(event_id,recipient_key,reminder_kind) do nothing;
    get diagnostics queued=row_count;
    return queued;
end;
$$;
revoke all on function public.queue_due_academy_rsvp_followups(integer) from public,anon,authenticated;
grant execute on function public.queue_due_academy_rsvp_followups(integer) to service_role;

commit;
