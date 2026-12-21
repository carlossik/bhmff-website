BEGIN;
CREATE TABLE public.club_calendar_rsvp_history (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    event_id uuid NOT NULL REFERENCES public.club_calendar_events(id) ON DELETE CASCADE,
    contact_id uuid REFERENCES public.communication_contacts(id) ON DELETE SET NULL,
    squad_member_id uuid REFERENCES public.club_squad_members(id) ON DELETE SET NULL,
    previous_response text CHECK (previous_response IN ('yes','no','maybe')),
    response text NOT NULL CHECK (response IN ('yes','no','maybe')),
    recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE public.club_calendar_rsvp_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.club_calendar_rsvp_history FROM PUBLIC, anon, authenticated, service_role;
CREATE INDEX club_calendar_rsvp_history_event_time ON public.club_calendar_rsvp_history(event_id, recorded_at DESC, id DESC);

create or replace function public.calendar_rsvp(p_token text,p_response text default null)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,extensions as $$
declare rec record;
begin
 if p_token is null or p_token !~ '^[a-f0-9]{64}$' then return null; end if;
 select r.id,r.event_id,r.contact_id,r.squad_member_id,p.first_name as player_name,r.response,e.title,e.starts_at,e.starts_at-make_interval(mins=>e.rsvp_cutoff_minutes) as deadline,e.ends_at,e.timezone,e.venue,e.status,o.name as organisation_name
 into rec from public.club_calendar_reminders r join public.club_calendar_events e on e.id=r.event_id
 join public.organisations o on o.id=e.organisation_id
 left join public.club_squad_members sm on sm.id=r.squad_member_id
 left join public.club_players p on p.id=sm.player_id and p.organisation_id=e.organisation_id
 where r.token_hash=encode(digest(p_token,'sha256'),'hex') and e.ends_at+interval '1 day'>now()
 and e.status='scheduled' and o.status='active' and r.status in ('accepted','dry_run')
 and exists (select 1 from public.calendar_guardian_targets(e.id,r.contact_id,r.channel) t where t.squad_member_id is not distinct from r.squad_member_id);
 if rec.id is null then return null; end if;
 if p_response is not null then
  if p_response not in ('yes','no','maybe') or rec.deadline<=now() then raise exception 'This session is no longer accepting replies.'; end if;
  -- Serialize changes for this contact, event and participant across invitation channels.
  perform pg_advisory_xact_lock(hashtextextended(rec.event_id::text || ':' || rec.contact_id::text
    || ':' || coalesce(rec.squad_member_id::text,''),0));
  IF NOT EXISTS (
    SELECT FROM public.club_calendar_events e
    WHERE e.id=rec.event_id AND e.status='scheduled'
      AND e.starts_at-make_interval(mins=>e.rsvp_cutoff_minutes)>clock_timestamp()
  ) THEN RAISE EXCEPTION 'This session is no longer accepting replies.'; END IF;
  select response into rec.response from public.club_calendar_reminders r where r.id=rec.id;
  if rec.response is distinct from p_response then
    insert into public.club_calendar_rsvp_history(event_id,contact_id,squad_member_id,previous_response,response)
    values(rec.event_id,rec.contact_id,rec.squad_member_id,rec.response,p_response);
    update public.club_calendar_reminders set response=p_response,responded_at=clock_timestamp()
      where event_id=rec.event_id and contact_id=rec.contact_id and squad_member_id is not distinct from rec.squad_member_id;
    rec.response=p_response;
  end if;
 end if;
 return jsonb_build_object('title',rec.title,'startsAt',rec.starts_at,'responseDeadline',rec.deadline,'endsAt',rec.ends_at,'timezone',rec.timezone,'venue',rec.venue,'organisation',rec.organisation_name,'playerName',rec.player_name,'response',rec.response);
end $$;


CREATE FUNCTION public.get_calendar_rsvp_history(p_event uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE session_row public.club_calendar_events%ROWTYPE;
BEGIN
    SELECT * INTO session_row FROM public.club_calendar_events WHERE id=p_event;
    IF session_row.id IS NULL OR NOT public.calendar_can_manage(session_row.organisation_id,session_row.team_id) THEN
        RAISE EXCEPTION 'Calendar access required.' USING errcode='42501';
    END IF;
    RETURN coalesce((
        SELECT jsonb_agg(to_jsonb(row) ORDER BY row."recordedAt" DESC, row.id DESC)
        FROM (
            SELECT h.id,h.recorded_at AS "recordedAt",h.previous_response AS "previousResponse",h.response,
                c.display_name AS "contactName",p.first_name AS "playerName"
            FROM public.club_calendar_rsvp_history h
            LEFT JOIN public.communication_contacts c ON c.id=h.contact_id AND c.organisation_id=session_row.organisation_id
            LEFT JOIN public.club_squad_members sm ON sm.id=h.squad_member_id AND sm.organisation_id=session_row.organisation_id
            LEFT JOIN public.club_players p ON p.id=sm.player_id AND p.organisation_id=session_row.organisation_id
            WHERE h.event_id=p_event ORDER BY h.recorded_at DESC,h.id DESC LIMIT 100
        ) row
    ),'[]'::jsonb);
END;
$$;
REVOKE ALL ON FUNCTION public.get_calendar_rsvp_history(uuid) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.get_calendar_rsvp_history(uuid) TO authenticated;

COMMIT;
