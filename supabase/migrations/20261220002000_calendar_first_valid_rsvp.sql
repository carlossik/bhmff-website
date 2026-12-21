begin;

alter table public.club_calendar_current_rsvps
    drop constraint club_calendar_current_rsvps_source_check,
    add constraint club_calendar_current_rsvps_source_check check (source in ('web','whatsapp','admin'));
alter table public.club_calendar_rsvp_history
    drop constraint club_calendar_rsvp_history_source_check,
    add constraint club_calendar_rsvp_history_source_check check (source in ('web','whatsapp','admin')),
    add column actor_user_id uuid,
    add column override_reason text;

-- Keep guardian eligibility unchanged and add an explicit, consented adult route.
create function public.calendar_invitation_targets(p_event uuid,p_contact uuid,p_channel text)
returns table(squad_member_id uuid)
language sql stable security definer set search_path='' as $$
    select g.squad_member_id from public.calendar_guardian_targets(p_event,p_contact,p_channel) g
    union
    select sm.id
    from public.club_calendar_events e
    join public.teams t on t.id=e.team_id and t.organisation_id=e.organisation_id
    join public.communication_contacts c on c.id=p_contact and c.organisation_id=e.organisation_id
      and c.team_id=e.team_id and c.subject_type='player' and c.active and c.operational_email_enabled
    join public.club_players p on p.id=c.subject_id and p.organisation_id=e.organisation_id
      and p.active and p.squad_age_classification='adult' and p.squad_email_consent
      and nullif(btrim(p.email),'') is not null and lower(btrim(p.email))=lower(btrim(c.email))
    join public.club_squad_members sm on sm.player_id=p.id and sm.organisation_id=e.organisation_id
      and sm.team_id=e.team_id and sm.season_id=e.season_id and sm.active and sm.registration_status<>'inactive'
    where e.id=p_event and p_channel='email'
      and not (lower(btrim(coalesce(t.age_group,''))) ~ '^(u|under[ -]*)(0?[1-9]|1[0-8])([^0-9]|$)')
$$;
revoke all on function public.calendar_invitation_targets(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.calendar_invitation_targets(uuid,uuid,text) to service_role;

create or replace function public.apply_calendar_invitation_response(p_token text,p_response text,p_source text,p_provider_at timestamptz)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,extensions as $$
declare rec record; v_at timestamptz; already_responded boolean := false;
begin
 if p_token is null or p_token !~ '^[a-f0-9]{64}$' then return null; end if;
 select r.id,r.event_id,r.contact_id,r.squad_member_id,r.channel,p.first_name as player_name,r.response,e.title,e.starts_at,e.starts_at-make_interval(mins=>e.rsvp_cutoff_minutes) as deadline,e.ends_at,e.timezone,e.venue,e.status,o.name as organisation_name
 into rec from public.club_calendar_reminders r join public.club_calendar_events e on e.id=r.event_id
 join public.organisations o on o.id=e.organisation_id
 left join public.club_squad_members sm on sm.id=r.squad_member_id
 left join public.club_players p on p.id=sm.player_id and p.organisation_id=e.organisation_id
 where r.token_hash=encode(digest(p_token,'sha256'),'hex') and e.ends_at+interval '1 day'>now()
 and e.status='scheduled' and o.status='active' and r.status in ('accepted','dry_run')
 and exists (select 1 from public.calendar_invitation_targets(e.id,r.contact_id,r.channel) t where t.squad_member_id is not distinct from r.squad_member_id);
 if rec.id is null then return null; end if;
 if p_response is null and rec.squad_member_id is not null then
  select current_rsvp.response into rec.response from public.club_calendar_current_rsvps current_rsvp
   where current_rsvp.event_id=rec.event_id and current_rsvp.squad_member_id=rec.squad_member_id;
 end if;
 if p_response is null then
  already_responded := rec.response is not null;
 else
  if p_response not in ('yes','no','maybe') then raise exception 'Choose a valid RSVP response.'; end if;
  -- Serialize all responders for the same participant, including other guardians.
  perform pg_advisory_xact_lock(hashtextextended(rec.event_id::text || ':' ||
    coalesce(rec.squad_member_id,rec.contact_id)::text,0));
  IF NOT EXISTS (
    SELECT FROM public.calendar_invitation_targets(rec.event_id,rec.contact_id,rec.channel) t
    WHERE t.squad_member_id is not distinct from rec.squad_member_id
  ) THEN RETURN null; END IF;
  if rec.squad_member_id is not null then
    select c.response into rec.response from public.club_calendar_current_rsvps c
     where c.event_id=rec.event_id and c.squad_member_id=rec.squad_member_id;
  else
    select response into rec.response from public.club_calendar_reminders r where r.id=rec.id;
  end if;
  already_responded := rec.response is not null;
  if not already_responded then
    IF NOT EXISTS (
      SELECT FROM public.club_calendar_events e
      WHERE e.id=rec.event_id AND e.status='scheduled'
        AND e.starts_at-make_interval(mins=>e.rsvp_cutoff_minutes)>clock_timestamp()
    ) THEN RAISE EXCEPTION 'This session is no longer accepting replies.'; END IF;
    v_at := coalesce(p_provider_at, clock_timestamp());
    if rec.squad_member_id is not null then
      insert into public.club_calendar_current_rsvps(event_id,squad_member_id,response,contact_id,invitation_id,source,responded_at)
      values(rec.event_id,rec.squad_member_id,p_response,rec.contact_id,rec.id,p_source,v_at);
    end if;
  if rec.response is distinct from p_response then
    insert into public.club_calendar_rsvp_history(event_id,contact_id,squad_member_id,previous_response,response,source,invitation_id,delivery_channel,recorded_at)
    values(rec.event_id,rec.contact_id,rec.squad_member_id,rec.response,p_response,p_source,rec.id,rec.channel,v_at);
  end if;
  -- Keep the legacy response on this recipient's invitation rows for existing
  -- reminder eligibility. Do not rewrite another guardian's delivery history.
  update public.club_calendar_reminders set response=p_response,responded_at=v_at
    where event_id=rec.event_id and contact_id=rec.contact_id and squad_member_id is not distinct from rec.squad_member_id;
    rec.response=p_response;
  end if;
 end if;
 return jsonb_build_object('title',rec.title,'startsAt',rec.starts_at,'responseDeadline',rec.deadline,'endsAt',rec.ends_at,'timezone',rec.timezone,'venue',rec.venue,'organisation',rec.organisation_name,'playerName',rec.player_name,'response',rec.response,'alreadyResponded',already_responded);
end $$;



CREATE OR REPLACE FUNCTION public.record_calendar_whatsapp_response(
    p_waba text,p_phone text,p_sender text,p_message text,p_provider_at timestamptz,p_token text,p_response text
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE invitation record; response_result jsonb;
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
    PERFORM pg_advisory_xact_lock(hashtextextended(invitation.event_id::text || ':' || invitation.squad_member_id::text,0));
    IF EXISTS (SELECT FROM public.club_calendar_whatsapp_response_receipts WHERE invitation_id=invitation.id AND received_at>=p_provider_at)
    THEN RETURN false; END IF;
    INSERT INTO public.club_calendar_whatsapp_response_receipts(phone_number_id,provider_message_id,invitation_id,received_at)
    VALUES(p_phone,p_message,invitation.id,p_provider_at) ON CONFLICT DO NOTHING;
    IF NOT FOUND THEN RETURN false; END IF;
    BEGIN
        response_result := public.apply_calendar_invitation_response(p_token,p_response,'whatsapp',p_provider_at);
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM = 'This session is no longer accepting replies.' THEN RETURN false; END IF;
        RAISE;
    END;
    IF response_result IS NULL OR response_result->>'alreadyResponded' = 'true' THEN RETURN false; END IF;
    RETURN true;
END;
$$;
create function public.override_calendar_participant_rsvp(p_event uuid,p_member uuid,p_response text,p_reason text)
returns boolean language plpgsql security definer set search_path='' as $$
declare e public.club_calendar_events; previous text; v_at timestamptz;
begin
    select * into e from public.club_calendar_events where id=p_event;
    if auth.uid() is null or e.id is null or not coalesce(public.calendar_is_admin(e.organisation_id),false)
       or not coalesce(public.calendar_can_manage(e.organisation_id,e.team_id),false) then
        raise exception 'Club Calendar administrator access required.' using errcode='42501';
    end if;
    if p_response is null or p_response not in ('yes','no','maybe')
       or coalesce(length(btrim(p_reason)),0) not between 1 and 300 then
        raise exception 'Choose a response and enter an override reason.' using errcode='22023';
    end if;
    perform pg_advisory_xact_lock(hashtextextended(p_event::text || ':' || p_member::text,0));
    if not exists (select from public.club_squad_members sm where sm.id=p_member
        and sm.organisation_id=e.organisation_id and sm.team_id=e.team_id and sm.season_id=e.season_id)
       or not (
        exists (select from public.club_calendar_event_participants ep where ep.event_id=p_event and ep.squad_member_id=p_member)
        or exists (select from public.club_calendar_reminders r where r.event_id=p_event and r.squad_member_id=p_member)
    ) then
        raise exception 'Select a participant from this event.' using errcode='42501';
    end if;
    select c.response into previous from public.club_calendar_current_rsvps c where c.event_id=p_event and c.squad_member_id=p_member;
    if previous is not distinct from p_response then return false; end if;
    v_at := clock_timestamp();
    insert into public.club_calendar_current_rsvps(event_id,squad_member_id,response,source,responded_at)
    values(p_event,p_member,p_response,'admin',v_at)
    on conflict(event_id,squad_member_id) do update set response=excluded.response,source=excluded.source,
      responded_at=excluded.responded_at,contact_id=null,invitation_id=null;
    insert into public.club_calendar_rsvp_history(event_id,squad_member_id,previous_response,response,source,recorded_at,actor_user_id,override_reason)
    values(p_event,p_member,previous,p_response,'admin',v_at,auth.uid(),btrim(p_reason));
    return true;
end;
$$;
revoke all on function public.override_calendar_participant_rsvp(uuid,uuid,text,text) from public,anon,service_role;
grant execute on function public.override_calendar_participant_rsvp(uuid,uuid,text,text) to authenticated;

commit;
