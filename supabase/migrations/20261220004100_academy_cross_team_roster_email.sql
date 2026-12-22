begin;

create or replace function public.calendar_guardian_targets(p_event uuid,p_contact uuid,p_channel text)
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
        and c.active and c.subject_type='guardian'
    join public.club_calendar_guardians g on g.contact_id=c.id and g.revoked_at is null
    join public.club_squad_members sm on sm.player_id=g.player_id and sm.organisation_id=e.organisation_id
        and sm.team_id=e.team_id and sm.season_id=e.season_id and sm.registration_status <> 'inactive'
    where e.id=p_event and sm.active
      and (c.team_id=e.team_id or (public.club_registration_pilot_enabled(e.organisation_id)
           and g.verified_at is not null))
      and lower(btrim(coalesce(t.age_group,''))) not in
        ('adult','adults','senior','seniors','veterans','vets','open age','open-age')
      and ((p_channel='email' and c.operational_email_enabled and g.email=c.email)
        or (p_channel='whatsapp' and c.operational_whatsapp_enabled and g.whatsapp_phone=coalesce(c.whatsapp_e164,c.phone_e164)));
$$;

create or replace function public.calendar_event_participants(p_event uuid, p_members uuid[] default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
    event_row public.club_calendar_events;
begin
    select * into event_row from public.club_calendar_events where id = p_event;
    if auth.uid() is null or event_row.id is null or not coalesce(
        public.calendar_can_manage(event_row.organisation_id, event_row.team_id), false
    ) then
        raise exception 'Calendar access required.' using errcode = '42501';
    end if;

    if p_members is not null then
        select * into event_row from public.club_calendar_events where id = p_event for update;
        if not found or event_row.status <> 'scheduled'
           or event_row.starts_at <= clock_timestamp()
           or not coalesce(public.calendar_can_manage(event_row.organisation_id, event_row.team_id), false) then
            raise exception 'This event is no longer open for participant changes.' using errcode = '42501';
        end if;
        if cardinality(p_members) > 500 or exists (
            select from unnest(p_members) chosen(id)
            where not exists (
                select from public.club_squad_members sm
                join public.club_players p on p.id = sm.player_id and p.organisation_id = sm.organisation_id and p.active
                where sm.id = chosen.id and sm.organisation_id = event_row.organisation_id
                  and sm.team_id = event_row.team_id and sm.season_id = event_row.season_id
                  and sm.active and sm.registration_status <> 'inactive'
            )
        ) then
            raise exception 'Select eligible players from this team and season.' using errcode = '22023';
        end if;
        delete from public.club_calendar_event_participants ep
        where ep.event_id = p_event and not (ep.squad_member_id = any(p_members));
        insert into public.club_calendar_event_participants(event_id, squad_member_id, added_by)
        select p_event, chosen.id, auth.uid() from unnest(p_members) chosen(id)
        on conflict do nothing;
    end if;

    return (
        select coalesce(jsonb_agg(jsonb_build_object(
            'id', sm.id, 'name', btrim(concat_ws(' ', p.first_name, p.last_name)),
            'selected', ep.squad_member_id is not null,
            'guardianCount', guardians.total, 'squadNumber', sm.squad_number,
            'recipientType', case when adults.direct then 'player' else 'guardian' end,
            'emailRecipients', case when adults.direct then
                case when p.squad_email_consent and nullif(btrim(p.email),'') is not null then 1 else 0 end
                else guardians.email_count end,
            'whatsappRecipients', case when adults.direct then
                case when p.squad_whatsapp_consent and p.phone ~ '^\+[1-9][0-9]{7,14}$' then 1 else 0 end
                else guardians.whatsapp_count end
        ) order by p.first_name, p.last_name, sm.id), '[]'::jsonb)
        from public.club_squad_members sm
        join public.club_players p on p.id = sm.player_id and p.organisation_id = sm.organisation_id and p.active
        left join public.club_calendar_event_participants ep on ep.event_id = p_event and ep.squad_member_id = sm.id
        join public.teams t on t.id=sm.team_id and t.organisation_id=sm.organisation_id
        cross join lateral (
            select p.squad_age_classification='adult'
              and not (lower(btrim(coalesce(t.age_group,''))) ~ '^(u|under[ -]*)(0?[1-9]|1[0-8])([^0-9]|$)') as direct
        ) adults
        cross join lateral (
            select count(*) as total,
                   count(*) filter (where c.operational_email_enabled and g.email=c.email) as email_count,
                   count(*) filter (where c.operational_whatsapp_enabled and g.whatsapp_phone=coalesce(c.whatsapp_e164,c.phone_e164)) as whatsapp_count
            from public.club_calendar_guardians g
            join public.communication_contacts c on c.id = g.contact_id
              and c.organisation_id = sm.organisation_id
              and (c.team_id=sm.team_id or (public.club_registration_pilot_enabled(sm.organisation_id)
                   and g.verified_at is not null))
              and c.active and c.subject_type = 'guardian'
            where g.player_id = p.id and g.revoked_at is null
              and ((c.operational_email_enabled and g.email = c.email)
                or (c.operational_whatsapp_enabled and g.whatsapp_phone = coalesce(c.whatsapp_e164, c.phone_e164)))
        ) guardians
        where sm.organisation_id = event_row.organisation_id and sm.team_id = event_row.team_id
          and sm.season_id = event_row.season_id and sm.active and sm.registration_status <> 'inactive'
    );
end;
$$;

create or replace function public.queue_calendar_roster_email(p_event uuid,p_participants uuid[],p_confirmed boolean)
returns integer language plpgsql security definer set search_path='' as $$
declare e public.club_calendar_events; queued integer;
begin
    select * into e from public.club_calendar_events where id=p_event;
    if auth.uid() is null or e.id is null
       or not coalesce(public.calendar_can_manage(e.organisation_id,e.team_id),false) then
        raise exception 'Calendar access required.' using errcode='42501';
    end if;
    if p_confirmed is distinct from true then
        raise exception 'Confirm the email invitation before queueing.' using errcode='22023';
    end if;
    if p_participants is null or cardinality(p_participants) not between 1 and 500 or exists (
        select from unnest(p_participants) chosen(id)
        where not exists(select from public.club_calendar_event_participants ep
                         where ep.event_id=p_event and ep.squad_member_id=chosen.id)
    ) then
        raise exception 'Choose participants from the saved event roster.' using errcode='22023';
    end if;
    if e.status<>'scheduled' or e.starts_at-make_interval(mins=>e.rsvp_cutoff_minutes)<=clock_timestamp() then
        return 0;
    end if;

    -- Materialise an adult delivery contact only for an explicitly consented email.
    -- Never overwrite an existing contact or restore a delivery opt-out.
    perform pg_advisory_xact_lock(hashtextextended('calendar-adult-contact:' || e.organisation_id::text,0));
    insert into public.communication_contacts(organisation_id,team_id,subject_type,subject_id,display_name,email,
        operational_email_enabled,operational_whatsapp_enabled,operational_sms_enabled)
    select e.organisation_id,e.team_id,'player',p.id,concat_ws(' ',p.first_name,p.last_name),lower(btrim(p.email)),
        true,false,false
    from public.club_calendar_event_participants ep
    join public.club_squad_members sm on sm.id=ep.squad_member_id and sm.active and sm.registration_status<>'inactive'
       and sm.organisation_id=e.organisation_id and sm.team_id=e.team_id and sm.season_id=e.season_id
    join public.club_players p on p.id=sm.player_id and p.organisation_id=e.organisation_id and p.active
    join public.teams t on t.id=e.team_id and t.organisation_id=e.organisation_id
    where ep.event_id=e.id and ep.squad_member_id=any(p_participants)
      and p.squad_age_classification='adult' and p.squad_email_consent and nullif(btrim(p.email),'') is not null
      and not (lower(btrim(coalesce(t.age_group,''))) ~ '^(u|under[ -]*)(0?[1-9]|1[0-8])([^0-9]|$)')
      and not exists(select from public.club_calendar_current_rsvps r where r.event_id=e.id and r.squad_member_id=ep.squad_member_id)
      and not exists(select from public.communication_contacts c where c.organisation_id=e.organisation_id
        and c.team_id=e.team_id and c.subject_type='player' and c.subject_id=p.id);

    insert into public.club_calendar_email_invitation_requests(event_id,squad_member_id,contact_id,requested_by)
    select ep.event_id,ep.squad_member_id,c.id,auth.uid()
    from public.club_calendar_event_participants ep
    join public.club_squad_members sm on sm.id=ep.squad_member_id and sm.active
      and sm.organisation_id=e.organisation_id and sm.team_id=e.team_id and sm.season_id=e.season_id
    join public.club_players p on p.id=sm.player_id and p.organisation_id=e.organisation_id and p.active
    join public.communication_contacts c on c.organisation_id=e.organisation_id
      and (c.team_id=e.team_id or (c.subject_type='guardian' and public.club_registration_pilot_enabled(e.organisation_id)))
      and c.active and c.operational_email_enabled and c.email is not null
      and ((p.squad_age_classification='adult' and c.subject_type='player' and c.subject_id=p.id)
        or (p.squad_age_classification is distinct from 'adult' and c.subject_type='guardian'))
    where ep.event_id=p_event and ep.squad_member_id=any(p_participants)
      and exists(select from public.calendar_invitation_targets(p_event,c.id,'email') t where t.squad_member_id=ep.squad_member_id)
      and not exists(select from public.club_calendar_current_rsvps r where r.event_id=p_event and r.squad_member_id=ep.squad_member_id)
      and not exists(select from public.club_calendar_reminders r where r.event_id=p_event and r.squad_member_id=ep.squad_member_id
                     and r.contact_id=c.id and r.channel='email')
    on conflict do nothing;
    get diagnostics queued=row_count;
    return queued;
end;
$$;

commit;
