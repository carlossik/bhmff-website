begin;
-- A youth calendar recipient requires an explicit, verified guardian assignment.
-- Store the verified destinations so contact edits require reconfirmation.
create table public.club_calendar_guardians (
    contact_id uuid not null references public.communication_contacts(id) on delete cascade,
    player_id uuid not null references public.club_players(id) on delete cascade,
    email text,
    whatsapp_phone text,
    verified_by uuid not null,
    verified_at timestamptz not null default now(),
    revoked_at timestamptz,
    primary key (contact_id, player_id),
    check (email is not null or whatsapp_phone is not null)
);
alter table public.club_calendar_guardians enable row level security;
revoke all on public.club_calendar_guardians from public, anon, authenticated, service_role;

create function public.verify_calendar_guardian(p_contact uuid, p_player uuid, p_revoke boolean default false)
returns void language plpgsql security definer set search_path = ''
as $$
declare recipient public.communication_contacts%rowtype;
begin
    select c.* into recipient from public.communication_contacts c
    where c.id = p_contact and c.subject_type = 'guardian'
      and public.calendar_is_admin(c.organisation_id)
      and public.calendar_can_manage(c.organisation_id,c.team_id)
      and exists (select 1 from public.club_squad_members sm
          where sm.player_id = p_player and sm.organisation_id = c.organisation_id and sm.team_id = c.team_id);
    if recipient.id is null then
        raise exception 'An authorised guardian and a player in the same club and team are required.' using errcode = '42501';
    end if;
    if p_revoke then
        update public.club_calendar_guardians set revoked_at=now()
        where contact_id=p_contact and player_id=p_player and revoked_at is null;
        return;
    end if;
    if not recipient.active then raise exception 'The guardian contact must be active.'; end if;
    insert into public.club_calendar_guardians(contact_id,player_id,email,whatsapp_phone,verified_by)
    values (p_contact,p_player,recipient.email,coalesce(recipient.whatsapp_e164,recipient.phone_e164),auth.uid())
    on conflict (contact_id,player_id) do update
    set email=excluded.email,whatsapp_phone=excluded.whatsapp_phone,verified_by=excluded.verified_by,
        verified_at=now(),revoked_at=null;
end;
$$;
revoke all on function public.verify_calendar_guardian(uuid,uuid,boolean) from public, anon;
grant execute on function public.verify_calendar_guardian(uuid,uuid,boolean) to authenticated;

create function public.calendar_contact_is_eligible(p_event uuid, p_contact uuid, p_channel text)
returns boolean language sql stable security definer set search_path = ''
as $$
    select exists (
        select 1 from public.club_calendar_events e
        join public.teams t on t.id=e.team_id and t.organisation_id=e.organisation_id
        join public.communication_contacts c on c.id=p_contact and c.organisation_id=e.organisation_id
            and c.team_id=e.team_id and c.active
        where e.id=p_event
          and ((p_channel='email' and c.operational_email_enabled and c.email is not null)
            or (p_channel='whatsapp' and c.operational_whatsapp_enabled and coalesce(c.whatsapp_e164,c.phone_e164) is not null))
          and (
            lower(btrim(coalesce(t.age_group,''))) in ('adult','adults','senior','seniors','veterans','vets','open age','open-age')
            or (c.subject_type='guardian' and exists (
                select 1 from public.club_calendar_guardians g
                join public.club_squad_members sm on sm.player_id=g.player_id
                    and sm.organisation_id=e.organisation_id and sm.team_id=e.team_id and sm.season_id=e.season_id
                    and sm.registration_status <> 'inactive'
                where g.contact_id=c.id and g.revoked_at is null
                  and ((p_channel='email' and g.email=c.email)
                    or (p_channel='whatsapp' and g.whatsapp_phone=coalesce(c.whatsapp_e164,c.phone_e164)))
            ))
          )
    );
$$;
revoke all on function public.calendar_contact_is_eligible(uuid,uuid,text) from public, anon, authenticated;
grant execute on function public.calendar_contact_is_eligible(uuid,uuid,text) to service_role;

alter table public.club_calendar_reminders
    add column squad_member_id uuid references public.club_squad_members(id) on delete cascade;
alter table public.club_calendar_reminders
    drop constraint club_calendar_reminders_event_id_contact_id_channel_key;
alter table public.club_calendar_reminders
    add constraint club_calendar_reminders_recipient_key
    unique nulls not distinct (event_id,contact_id,channel,squad_member_id);

create function public.calendar_guardian_targets(p_event uuid,p_contact uuid,p_channel text)
returns table(squad_member_id uuid)
language sql stable security definer set search_path = ''
as $$
    select null::uuid from public.club_calendar_events e
    join public.teams t on t.id=e.team_id and t.organisation_id=e.organisation_id
    where e.id=p_event and lower(btrim(coalesce(t.age_group,''))) in
        ('adult','adults','senior','seniors','veterans','vets','open age','open-age')
      and public.calendar_contact_is_eligible(p_event,p_contact,p_channel)
    union all
    select sm.id from public.club_calendar_events e
    join public.teams t on t.id=e.team_id and t.organisation_id=e.organisation_id
    join public.communication_contacts c on c.id=p_contact and c.organisation_id=e.organisation_id
        and c.team_id=e.team_id and c.active and c.subject_type='guardian'
    join public.club_calendar_guardians g on g.contact_id=c.id and g.revoked_at is null
    join public.club_squad_members sm on sm.player_id=g.player_id and sm.organisation_id=e.organisation_id
        and sm.team_id=e.team_id and sm.season_id=e.season_id and sm.registration_status <> 'inactive'
    where e.id=p_event and lower(btrim(coalesce(t.age_group,''))) not in
        ('adult','adults','senior','seniors','veterans','vets','open age','open-age')
      and ((p_channel='email' and c.operational_email_enabled and g.email=c.email)
        or (p_channel='whatsapp' and c.operational_whatsapp_enabled and g.whatsapp_phone=coalesce(c.whatsapp_e164,c.phone_e164)));
$$;
revoke all on function public.calendar_guardian_targets(uuid,uuid,text) from public, anon, authenticated;
grant execute on function public.calendar_guardian_targets(uuid,uuid,text) to service_role;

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
 where e.status='scheduled' and e.reminder_minutes is not null and e.starts_at>now()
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

create or replace function public.calendar_rsvp(p_token text,p_response text default null)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,extensions as $$
declare rec record;
begin
 if p_token is null or p_token !~ '^[a-f0-9]{64}$' then return null; end if;
 select r.id,r.event_id,r.contact_id,r.squad_member_id,p.first_name as player_name,r.response,e.title,e.starts_at,e.ends_at,e.timezone,e.venue,e.status,o.name as organisation_name
 into rec from public.club_calendar_reminders r join public.club_calendar_events e on e.id=r.event_id
 join public.organisations o on o.id=e.organisation_id
 left join public.club_squad_members sm on sm.id=r.squad_member_id
 left join public.club_players p on p.id=sm.player_id and p.organisation_id=e.organisation_id
 where r.token_hash=encode(digest(p_token,'sha256'),'hex') and e.ends_at+interval '1 day'>now()
 and e.status='scheduled' and o.status='active' and r.status in ('accepted','dry_run')
 and exists (select 1 from public.calendar_guardian_targets(e.id,r.contact_id,r.channel) t where t.squad_member_id is not distinct from r.squad_member_id);
 if rec.id is null then return null; end if;
 if p_response is not null then
  if p_response not in ('yes','no','maybe') or rec.starts_at<=now() then raise exception 'This session is no longer accepting replies.'; end if;
  update public.club_calendar_reminders set response=p_response,responded_at=now() where event_id=rec.event_id and contact_id=rec.contact_id and squad_member_id is not distinct from rec.squad_member_id;
  rec.response=p_response;
 end if;
 return jsonb_build_object('title',rec.title,'startsAt',rec.starts_at,'endsAt',rec.ends_at,'timezone',rec.timezone,'venue',rec.venue,'organisation',rec.organisation_name,'playerName',rec.player_name,'response',rec.response);
end $$;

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
        'channel',r.channel,'status',r.status,'response',r.response,'error',r.error_message))
    from public.club_calendar_reminders r
    join public.communication_contacts c on c.id=r.contact_id and c.organisation_id=event.organisation_id
    left join public.club_squad_members sm on sm.id=r.squad_member_id
    left join public.club_players p on p.id=sm.player_id and p.organisation_id=event.organisation_id
    where r.event_id=p_event
 ),'[]'::jsonb);
end;
$$;
-- Resolve verified adult destinations from the same guardian relationship used by Calendar.
create function public.fixture_guardian_email_targets(p_org uuid, p_team uuid, p_season uuid)
returns table(squad_member_id uuid, email text)
language sql stable security definer set search_path = ''
as $$
    select distinct on (sm.id) sm.id, c.email::text
    from public.club_squad_members sm
    join public.club_calendar_guardians g on g.player_id=sm.player_id and g.revoked_at is null
    join public.communication_contacts c on c.id=g.contact_id and c.organisation_id=sm.organisation_id
        and c.team_id=sm.team_id and c.subject_type='guardian' and c.active
        and c.operational_email_enabled and c.email=g.email
    where sm.organisation_id=p_org and sm.team_id=p_team and sm.season_id=p_season
        and sm.active and sm.registration_status in ('registered','trialist')
    order by sm.id, g.verified_at desc, c.id;
$$;
revoke all on function public.fixture_guardian_email_targets(uuid,uuid,uuid) from public, anon, authenticated;
grant execute on function public.fixture_guardian_email_targets(uuid,uuid,uuid) to service_role;

commit;
