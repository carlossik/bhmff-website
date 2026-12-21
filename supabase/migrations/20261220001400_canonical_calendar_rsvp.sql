begin;

create table public.club_calendar_current_rsvps (
    event_id uuid not null references public.club_calendar_events(id) on delete cascade,
    squad_member_id uuid not null references public.club_squad_members(id) on delete cascade,
    response text not null check (response in ('yes','no','maybe')),
    contact_id uuid references public.communication_contacts(id) on delete set null,
    invitation_id uuid references public.club_calendar_reminders(id) on delete set null,
    source text check (source in ('web','whatsapp')),
    responded_at timestamptz not null,
    primary key (event_id, squad_member_id)
);
alter table public.club_calendar_current_rsvps enable row level security;
revoke all on public.club_calendar_current_rsvps from public, anon, authenticated, service_role;

alter table public.club_calendar_rsvp_history
    add column invitation_id uuid references public.club_calendar_reminders(id) on delete set null,
    add column delivery_channel text check (delivery_channel in ('email','whatsapp'));

-- Keep all legacy records. For historical ties prefer an actual history event
-- over an invitation snapshot, then use the stored identifiers as a stable tie-break.
lock table public.club_calendar_reminders, public.club_calendar_rsvp_history in share row exclusive mode;
with candidates as (
    select h.event_id,h.squad_member_id,h.response,h.contact_id,null::uuid as invitation_id,
           h.source,h.recorded_at as responded_at,h.id as history_id
    from public.club_calendar_rsvp_history h where h.squad_member_id is not null
    union all
    select r.event_id,r.squad_member_id,r.response,r.contact_id,r.id,
           null::text,r.responded_at,null::bigint
    from public.club_calendar_reminders r
    where r.squad_member_id is not null and r.response is not null and r.responded_at is not null
)
insert into public.club_calendar_current_rsvps(event_id,squad_member_id,response,contact_id,invitation_id,source,responded_at)
select distinct on (c.event_id,c.squad_member_id)
    c.event_id,c.squad_member_id,c.response,c.contact_id,c.invitation_id,c.source,c.responded_at
from candidates c
join public.club_calendar_events e on e.id=c.event_id
join public.club_squad_members sm on sm.id=c.squad_member_id and sm.organisation_id=e.organisation_id
  and sm.team_id=e.team_id and sm.season_id=e.season_id
left join public.communication_contacts contact on contact.id=c.contact_id
where c.contact_id is null or contact.organisation_id=e.organisation_id
order by c.event_id,c.squad_member_id,c.responded_at desc,c.history_id desc nulls last,c.invitation_id;

create function public.apply_calendar_invitation_response(p_token text,p_response text,p_source text,p_provider_at timestamptz)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,extensions as $$
declare rec record; v_at timestamptz;
begin
 if p_token is null or p_token !~ '^[a-f0-9]{64}$' then return null; end if;
 select r.id,r.event_id,r.contact_id,r.squad_member_id,r.channel,p.first_name as player_name,r.response,e.title,e.starts_at,e.starts_at-make_interval(mins=>e.rsvp_cutoff_minutes) as deadline,e.ends_at,e.timezone,e.venue,e.status,o.name as organisation_name
 into rec from public.club_calendar_reminders r join public.club_calendar_events e on e.id=r.event_id
 join public.organisations o on o.id=e.organisation_id
 left join public.club_squad_members sm on sm.id=r.squad_member_id
 left join public.club_players p on p.id=sm.player_id and p.organisation_id=e.organisation_id
 where r.token_hash=encode(digest(p_token,'sha256'),'hex') and e.ends_at+interval '1 day'>now()
 and e.status='scheduled' and o.status='active' and r.status in ('accepted','dry_run')
 and exists (select 1 from public.calendar_guardian_targets(e.id,r.contact_id,r.channel) t where t.squad_member_id is not distinct from r.squad_member_id);
 if rec.id is null then return null; end if;
 if p_response is null and rec.squad_member_id is not null then
  select current_rsvp.response into rec.response from public.club_calendar_current_rsvps current_rsvp
   where current_rsvp.event_id=rec.event_id and current_rsvp.squad_member_id=rec.squad_member_id;
 end if;
 if p_response is not null then
  if p_response not in ('yes','no','maybe') or rec.deadline<=now() then raise exception 'This session is no longer accepting replies.'; end if;
  -- Serialize all responders for the same participant, including other guardians.
  perform pg_advisory_xact_lock(hashtextextended(rec.event_id::text || ':' ||
    coalesce(rec.squad_member_id,rec.contact_id)::text,0));
  IF NOT EXISTS (
    SELECT FROM public.club_calendar_events e
    WHERE e.id=rec.event_id AND e.status='scheduled'
      AND e.starts_at-make_interval(mins=>e.rsvp_cutoff_minutes)>clock_timestamp()
  ) THEN RAISE EXCEPTION 'This session is no longer accepting replies.'; END IF;
  IF NOT EXISTS (
    SELECT FROM public.calendar_guardian_targets(rec.event_id,rec.contact_id,rec.channel) t
    WHERE t.squad_member_id is not distinct from rec.squad_member_id
  ) THEN RETURN null; END IF;
  v_at := coalesce(p_provider_at, clock_timestamp());
  if rec.squad_member_id is not null then
    select c.response into rec.response from public.club_calendar_current_rsvps c
     where c.event_id=rec.event_id and c.squad_member_id=rec.squad_member_id;
    -- A delayed provider event cannot replace a newer response. For equal
    -- timestamps the first committed action wins.
    if exists (select from public.club_calendar_current_rsvps c
        where c.event_id=rec.event_id and c.squad_member_id=rec.squad_member_id and c.responded_at>=v_at)
    then return null; end if;
    insert into public.club_calendar_current_rsvps(event_id,squad_member_id,response,contact_id,invitation_id,source,responded_at)
    values(rec.event_id,rec.squad_member_id,p_response,rec.contact_id,rec.id,p_source,v_at)
    on conflict(event_id,squad_member_id) do update set response=excluded.response,contact_id=excluded.contact_id,
      invitation_id=excluded.invitation_id,source=excluded.source,responded_at=excluded.responded_at;
  else
    select response into rec.response from public.club_calendar_reminders r where r.id=rec.id;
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
 return jsonb_build_object('title',rec.title,'startsAt',rec.starts_at,'responseDeadline',rec.deadline,'endsAt',rec.ends_at,'timezone',rec.timezone,'venue',rec.venue,'organisation',rec.organisation_name,'playerName',rec.player_name,'response',rec.response);
end $$;



revoke all on function public.apply_calendar_invitation_response(text,text,text,timestamptz) from public, anon, authenticated, service_role;

create or replace function public.calendar_rsvp(p_token text,p_response text default null)
returns jsonb language sql security definer set search_path='' as $$
    select public.apply_calendar_invitation_response(p_token,p_response,'web',null);
$$;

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
    IF response_result IS NULL THEN RETURN false; END IF;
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
        'contactId',r.contact_id,'playerId',r.squad_member_id,'respondedAt',coalesce(current_rsvp.responded_at,r.responded_at),
        'channel',r.channel,'status',r.status,'response',coalesce(current_rsvp.response,r.response),'error',r.error_message,
        'responseSource',coalesce(current_rsvp.source,(select h.source from public.club_calendar_rsvp_history h
          where h.event_id=r.event_id and h.contact_id=r.contact_id and h.squad_member_id is not distinct from r.squad_member_id
            and h.response=r.response order by h.recorded_at desc,h.id desc limit 1))))
    from public.club_calendar_reminders r
    join public.communication_contacts c on c.id=r.contact_id and c.organisation_id=event.organisation_id
    left join public.club_calendar_current_rsvps current_rsvp on current_rsvp.event_id=r.event_id and current_rsvp.squad_member_id=r.squad_member_id
    left join public.club_squad_members sm on sm.id=r.squad_member_id
    left join public.club_players p on p.id=sm.player_id and p.organisation_id=event.organisation_id
    where r.event_id=p_event
 ),'[]'::jsonb);
end;
$$;

commit;
