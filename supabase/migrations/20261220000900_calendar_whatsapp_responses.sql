BEGIN;
ALTER TABLE public.club_calendar_rsvp_history
    ADD COLUMN source text NOT NULL DEFAULT 'web' CHECK (source IN ('web','whatsapp'));
CREATE TABLE public.club_calendar_whatsapp_response_receipts (
    phone_number_id text NOT NULL,
    provider_message_id text NOT NULL,
    invitation_id uuid NOT NULL REFERENCES public.club_calendar_reminders(id) ON DELETE CASCADE,
    received_at timestamptz NOT NULL,
    PRIMARY KEY (phone_number_id,provider_message_id)
);
ALTER TABLE public.club_calendar_whatsapp_response_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.club_calendar_whatsapp_response_receipts FROM public,anon,authenticated,service_role;

CREATE FUNCTION public.record_calendar_whatsapp_response(
    p_waba text,p_phone text,p_sender text,p_message text,p_provider_at timestamptz,p_token text,p_response text
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE invitation record; previous_id bigint; response_result jsonb;
BEGIN
    IF p_token IS NULL OR p_token !~ '^[0-9a-f]{64}$'
        OR p_response IS NULL OR p_response NOT IN ('yes','no','maybe')
        OR p_message IS NULL OR length(p_message) NOT BETWEEN 1 AND 256
        OR p_provider_at IS NULL OR p_provider_at > clock_timestamp()
    THEN RETURN false; END IF;
    SELECT r.id,r.event_id,r.contact_id,r.squad_member_id INTO invitation
    FROM public.club_calendar_reminders r
    JOIN public.club_calendar_events e ON e.id=r.event_id
    JOIN public.organisations o ON o.id=e.organisation_id AND o.status='active'
    JOIN public.organisation_whatsapp_connections w ON w.organisation_id=e.organisation_id AND w.waba_id=p_waba AND w.phone_number_id=p_phone
    JOIN public.communication_contacts c ON c.id=r.contact_id AND c.organisation_id=e.organisation_id
    WHERE r.token_hash=encode(extensions.digest(p_token,'sha256'),'hex')
      AND r.channel='whatsapp' AND r.status='accepted' AND r.squad_member_id IS NOT NULL
      AND c.subject_type='guardian' AND c.active AND c.operational_whatsapp_enabled
      AND coalesce(c.whatsapp_e164,c.phone_e164)=p_sender
      AND e.status='scheduled' AND e.starts_at-make_interval(mins=>e.rsvp_cutoff_minutes)>clock_timestamp()
      AND EXISTS (SELECT FROM public.calendar_guardian_targets(e.id,r.contact_id,'whatsapp') g WHERE g.squad_member_id=r.squad_member_id);
    IF invitation.id IS NULL THEN RETURN false; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended(invitation.event_id::text || ':' || invitation.contact_id::text ||
        ':' || invitation.squad_member_id::text,0));
    IF EXISTS (SELECT FROM public.club_calendar_whatsapp_response_receipts WHERE invitation_id=invitation.id AND received_at>=p_provider_at)
    THEN RETURN false; END IF;
    INSERT INTO public.club_calendar_whatsapp_response_receipts(phone_number_id,provider_message_id,invitation_id,received_at)
    VALUES(p_phone,p_message,invitation.id,p_provider_at) ON CONFLICT DO NOTHING;
    IF NOT FOUND THEN RETURN false; END IF;
    SELECT max(id) INTO previous_id FROM public.club_calendar_rsvp_history
    WHERE event_id=invitation.event_id AND contact_id=invitation.contact_id AND squad_member_id=invitation.squad_member_id;
    BEGIN
        response_result := public.calendar_rsvp(p_token,p_response);
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM = 'This session is no longer accepting replies.' THEN RETURN false; END IF;
        RAISE;
    END;
    IF response_result IS NULL THEN RETURN false; END IF;
    UPDATE public.club_calendar_rsvp_history SET source='whatsapp'
    WHERE event_id=invitation.event_id AND contact_id=invitation.contact_id AND squad_member_id=invitation.squad_member_id
      AND id>coalesce(previous_id,0);
    RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.record_calendar_whatsapp_response(text,text,text,text,timestamptz,text,text) FROM public,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.record_calendar_whatsapp_response(text,text,text,text,timestamptz,text,text) TO service_role;
create or replace function public.get_calendar_responses(p_event uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare event public.club_calendar_events%rowtype;
begin
 select * into event from public.club_calendar_events where id=p_event;
 if event.id is null or not public.calendar_can_manage(event.organisation_id,event.team_id) then
    raise exception 'Calendar access required.' using errcode='42501';
 end if;
 return coalesce((
    select jsonb_agg(jsonb_build_object('contactName',c.display_name,'playerName',p.first_name,
        'contactId',r.contact_id,'playerId',r.squad_member_id,'respondedAt',r.responded_at,
        'channel',r.channel,'status',r.status,'response',r.response,'error',r.error_message,
        'responseSource',(select h.source from public.club_calendar_rsvp_history h
          where h.event_id=r.event_id and h.contact_id=r.contact_id and h.squad_member_id is not distinct from r.squad_member_id
            and h.response=r.response order by h.recorded_at desc,h.id desc limit 1)))
    from public.club_calendar_reminders r
    join public.communication_contacts c on c.id=r.contact_id and c.organisation_id=event.organisation_id
    left join public.club_squad_members sm on sm.id=r.squad_member_id
    left join public.club_players p on p.id=sm.player_id and p.organisation_id=event.organisation_id
    where r.event_id=p_event
 ),'[]'::jsonb);
end;
$$;

COMMIT;
