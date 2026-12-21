begin;

ALTER TABLE public.club_calendar_events ADD COLUMN rsvp_cutoff_minutes integer NOT NULL DEFAULT 0 CHECK (rsvp_cutoff_minutes BETWEEN 0 AND 10080);

create or replace function public.create_calendar_series_with_rsvp_deadline(p_org uuid,p_team uuid,p_season uuid,p_title text,p_type text,
 p_start timestamp,p_end timestamp,p_timezone text,p_venue text,p_notes text,p_repeat text,p_until date,
 p_reminder integer,p_channels text[],p_rsvp_cutoff_minutes integer)
returns integer language plpgsql security invoker set search_path=pg_catalog,public as $$
declare v_step interval;v_date timestamp;v_until timestamp;v_series uuid;v_count integer:=0;
begin
 if not public.calendar_can_manage(p_org,p_team) then raise exception 'Calendar access required.' using errcode='42501'; end if;
 if p_start is null or p_end is null or p_end<=p_start or p_end>p_start+interval '2 days' then raise exception 'Choose valid start and end times.'; end if;
 if p_repeat not in ('none','weekly','fortnightly') or p_repeat is null then raise exception 'Invalid repeat option.'; end if;
 if p_repeat<>'none' and (p_until is null or p_until<p_start::date or p_until>p_start::date+366) then raise exception 'Repeat end date must be within one year of the first session.'; end if;
 v_step=case when p_repeat='fortnightly' then interval '14 days' else interval '7 days' end;
 v_until=case when p_repeat='none' then p_start else p_until+p_start::time end;
 v_series=case when p_repeat='none' then null else gen_random_uuid() end;
 for v_date in select generate_series(p_start,v_until,v_step) loop
  if (v_date at time zone p_timezone) at time zone p_timezone <> v_date
   or ((v_date+(p_end-p_start)) at time zone p_timezone) at time zone p_timezone <> v_date+(p_end-p_start) then
   raise exception 'A recurring time does not exist when the clocks change. Choose another time.';
  end if;
  insert into public.club_calendar_events(organisation_id,team_id,season_id,series_id,title,event_type,starts_at,ends_at,timezone,venue,notes,reminder_minutes,reminder_channels,created_by,rsvp_cutoff_minutes)
  values(p_org,p_team,p_season,v_series,trim(p_title),p_type,v_date at time zone p_timezone,(v_date+(p_end-p_start)) at time zone p_timezone,p_timezone,coalesce(p_venue,''),coalesce(p_notes,''),p_reminder,p_channels,auth.uid(),p_rsvp_cutoff_minutes);
  v_count=v_count+1;
 end loop;return v_count;
end $$;
revoke all on function public.create_calendar_series_with_rsvp_deadline(uuid,uuid,uuid,text,text,timestamp,timestamp,text,text,text,text,date,integer,text[],integer) from public, anon;
grant execute on function public.create_calendar_series_with_rsvp_deadline(uuid,uuid,uuid,text,text,timestamp,timestamp,text,text,text,text,date,integer,text[],integer) to authenticated;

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
  update public.club_calendar_reminders set response=p_response,responded_at=now() where event_id=rec.event_id and contact_id=rec.contact_id and squad_member_id is not distinct from rec.squad_member_id;
  rec.response=p_response;
 end if;
 return jsonb_build_object('title',rec.title,'startsAt',rec.starts_at,'responseDeadline',rec.deadline,'endsAt',rec.ends_at,'timezone',rec.timezone,'venue',rec.venue,'organisation',rec.organisation_name,'playerName',rec.player_name,'response',rec.response);
end $$;

create or replace function public.calendar_followup_eligible(p_invitation uuid)
returns boolean language sql stable security definer set search_path='' as $$
    select exists (
        select 1 from public.club_calendar_reminders r
        join public.club_calendar_events e on e.id=r.event_id
        join public.organisations o on o.id=e.organisation_id
        where r.id=p_invitation and r.channel='email' and r.status='accepted'
          and r.response is null and e.status='scheduled' and e.starts_at-make_interval(mins=>e.rsvp_cutoff_minutes)>now()
          and o.status='active' and o.subscription_status in ('active','trial','past_due')
          and 'Calendar'=any(o.enabled_modules)
          and (o.subscription_status<>'trial' or o.trial_end>now())
          and (o.pilot_expires_at is null or o.pilot_expires_at>now() or o.subscription_status='active')
          and exists (select 1 from public.calendar_guardian_targets(e.id,r.contact_id,'email') t
                      where t.squad_member_id is not distinct from r.squad_member_id)
          and not exists (
              select 1 from public.club_calendar_reminders other
              where other.event_id=r.event_id and other.response is not null
                and (other.squad_member_id=r.squad_member_id or
                    (r.squad_member_id is null and other.squad_member_id is null and other.contact_id=r.contact_id))
          )
    );
$$;

create or replace function public.claim_calendar_reminders(p_limit integer default 50)
returns table(job_id uuid,token text) language plpgsql security definer set search_path=pg_catalog,public,extensions as $$
declare rec record;v_token text;v_id uuid;
begin
 if auth.role() is distinct from 'service_role' then raise exception 'Server access required.'; end if;
 for rec in
 select e.id as event_id,c.id as contact_id,ch.channel,target.squad_member_id
 from public.club_calendar_events e join public.organisations o on o.id=e.organisation_id
 join public.communication_contacts c on c.organisation_id=e.organisation_id and c.team_id=e.team_id and c.active
 cross join lateral unnest(e.reminder_channels) ch(channel)
 cross join lateral public.calendar_guardian_targets(e.id,c.id,ch.channel) target
 where e.status='scheduled' and e.reminder_minutes is not null and e.starts_at-make_interval(mins=>e.rsvp_cutoff_minutes)>now()
 and e.starts_at-make_interval(mins=>e.reminder_minutes)<=now()
 and o.status='active' and o.subscription_status in ('active','trial','past_due') and 'Calendar'=any(o.enabled_modules)
 and (o.subscription_status<>'trial' or o.trial_end>now())
 and (o.pilot_expires_at is null or o.pilot_expires_at>now() or o.subscription_status='active')
 and ((ch.channel='email' and c.operational_email_enabled and c.email is not null)
 or(ch.channel='whatsapp' and c.operational_whatsapp_enabled and coalesce(c.whatsapp_e164,c.phone_e164) is not null))
 and not exists(select 1 from public.club_calendar_reminders r where r.event_id=e.id and r.contact_id=c.id and r.channel=ch.channel and r.squad_member_id is not distinct from target.squad_member_id)
 order by e.starts_at,c.id limit least(greatest(p_limit,1),50)
 loop
  v_token=encode(gen_random_bytes(32),'hex');v_id=null;
  insert into public.club_calendar_reminders(event_id,contact_id,channel,squad_member_id,token_hash)
  values(rec.event_id,rec.contact_id,rec.channel,rec.squad_member_id,encode(digest(v_token,'sha256'),'hex'))
  on conflict(event_id,contact_id,channel,squad_member_id) do nothing returning id into v_id;
  if v_id is not null then job_id=v_id;token=v_token;return next;end if;
 end loop;
end $$;

commit;
