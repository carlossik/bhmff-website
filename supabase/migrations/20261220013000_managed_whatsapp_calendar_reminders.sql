begin;

create function public.resolve_managed_calendar_whatsapp(p_job uuid,p_token text)
returns table(organisation_id uuid,actor_id uuid,club text,contact_id uuid,player_id uuid,
    team_id uuid,recipient_name text,destination text,title text,starts_at timestamptz,timezone text,venue text)
language sql stable security definer set search_path='' as $$
    select o.id,e.created_by,o.name,c.id,sm.player_id,e.team_id,c.display_name,g.whatsapp_phone,
        e.title,e.starts_at,e.timezone,e.venue
    from public.club_calendar_reminders job
    join public.club_calendar_events e on e.id=job.event_id and e.status='scheduled'
    join public.organisations o on o.id=e.organisation_id and o.status='active'
    join public.organisation_memberships staff on staff.organisation_id=o.id and staff.user_id=e.created_by
        and staff.active and staff.role in ('super_admin','competition_manager')
    join public.profiles actor on actor.id=staff.user_id and actor.active
    join public.club_squad_members sm on sm.id=job.squad_member_id and sm.active
        and (sm.organisation_id,sm.team_id,sm.season_id)=(o.id,e.team_id,e.season_id)
    join public.communication_contacts c on c.id=job.contact_id and c.organisation_id=o.id and c.active
        and c.operational_whatsapp_enabled and c.subject_type='guardian'
    join public.club_calendar_guardians g on g.contact_id=c.id and g.player_id=sm.player_id
        and g.revoked_at is null and g.verified_by is not null and g.verified_at is not null
        and g.whatsapp_phone=coalesce(c.whatsapp_e164,c.phone_e164)
    where job.id=p_job and job.channel='whatsapp' and job.status='processing' and job.response is null
        and p_token ~ '^[0-9a-f]{64}$' and job.token_hash=encode(extensions.digest(p_token,'sha256'),'hex')
        and e.starts_at-make_interval(mins=>e.rsvp_cutoff_minutes)>now()
        and 'Calendar'=any(o.enabled_modules) and o.subscription_status in ('active','trial','past_due')
        and (o.subscription_status<>'trial' or o.trial_end>now())
        and (o.pilot_expires_at is null or o.pilot_expires_at>now() or o.subscription_status='active')
        and exists(select from public.calendar_guardian_targets(e.id,c.id,'whatsapp') t where t.squad_member_id=sm.id)
$$;
revoke all on function public.resolve_managed_calendar_whatsapp(uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.resolve_managed_calendar_whatsapp(uuid,text) to service_role;

create function public.managed_whatsapp_club_fixture(p_org uuid,p_fixture uuid,p_contact uuid,p_player uuid,p_destination text)
returns table(id uuid,fixture_date date,kickoff_time time,home_away text,venue_name text,venue_address text,
    team_name text,opponent_name text) language sql stable security definer set search_path='' as $$
    select f.id,f.fixture_date,f.kickoff_time,f.home_away,f.venue_name,f.venue_address,t.name,opponent.name
    from public.club_fixtures f
    join public.teams t on t.id=f.team_id and t.organisation_id=p_org
    join public.club_opponents opponent on opponent.id=f.opponent_id and opponent.organisation_id=p_org
    join public.communication_contacts c on c.id=p_contact and c.organisation_id=p_org and c.active
        and c.operational_whatsapp_enabled and coalesce(c.whatsapp_e164,c.phone_e164)=p_destination
    where f.id=p_fixture and f.organisation_id=p_org and f.published and f.status in ('scheduled','confirmed')
        and f.fixture_date>= (now() at time zone 'Europe/London')::date
        and (
            (c.subject_type in ('official','administrator','team_secretary') and c.team_id=f.team_id)
            or (c.subject_type='guardian' and exists (
                select from public.club_calendar_guardians g
                join public.club_players p on p.id=g.player_id and p.organisation_id=p_org and p.active
                join public.club_squad_members sm on sm.player_id=p.id and sm.organisation_id=p_org and sm.active
                    and sm.team_id=f.team_id and sm.season_id=f.season_id and sm.registration_status<>'inactive'
                where g.contact_id=c.id and g.player_id=p_player and g.revoked_at is null
                    and g.verified_at is not null and g.verified_by is not null and g.whatsapp_phone=p_destination
            ))
        )
$$;
revoke all on function public.managed_whatsapp_club_fixture(uuid,uuid,uuid,uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.managed_whatsapp_club_fixture(uuid,uuid,uuid,uuid,text) to service_role;
commit;
