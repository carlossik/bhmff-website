begin;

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
              and c.organisation_id = sm.organisation_id and c.team_id = sm.team_id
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
revoke all on function public.calendar_event_participants(uuid, uuid[]) from public, anon, service_role;
grant execute on function public.calendar_event_participants(uuid, uuid[]) to authenticated;

commit;
