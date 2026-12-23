begin;

create function public.get_squad_profile_guardians(p_org uuid,p_member uuid)
returns table(contact_id uuid, full_name text, relationship text, is_primary boolean, email text, phone text,
    preference text, contact_state text, authority_recorded boolean, review_reason text)
language sql stable security definer set search_path='' as $$
    select c.id,c.display_name,coalesce(g.squad_relationship_type,c.relationship_label),
        g.primary_designated_at is not null,c.email,c.phone_e164,c.squad_contact_preference,
        case when not c.active then 'inactive'
             when not coalesce(c.phone_e164 ~ '^\+[1-9][0-9]{7,14}$',false) then 'missing'
             when g.email is distinct from c.email or g.whatsapp_phone is distinct from coalesce(c.whatsapp_e164,c.phone_e164) then 'review'
             else 'confirmed' end,
        g.verified_at is not null,
        case when not c.active then 'The linked guardian contact is inactive.'
             when not coalesce(c.phone_e164 ~ '^\+[1-9][0-9]{7,14}$',false) then 'The linked guardian needs a valid mobile number.'
             when g.email is distinct from c.email or g.whatsapp_phone is distinct from coalesce(c.whatsapp_e164,c.phone_e164)
                 then 'The saved email or telephone differs from the contact details confirmed for this player.'
        end
    from public.club_squad_members m
    join public.club_calendar_guardians g on g.player_id=m.player_id and g.revoked_at is null
    join public.communication_contacts c on c.id=g.contact_id and c.organisation_id=m.organisation_id and c.subject_type='guardian'
    where m.id=p_member and m.organisation_id=p_org and m.active and auth.uid() is not null
        and public.has_customer_communications_membership(p_org,true) and public.calendar_can_manage(p_org,m.team_id)
    order by g.primary_designated_at desc nulls last,c.display_name,c.id
$$;
revoke all on function public.get_squad_profile_guardians(uuid,uuid) from public,anon,service_role;
grant execute on function public.get_squad_profile_guardians(uuid,uuid) to authenticated;

create function public.get_squad_profile_sessions(p_org uuid,p_member uuid)
returns table(id uuid,title text,event_type text,starts_at timestamptz,ends_at timestamptz,timezone text,status text,
    response text,attendance text)
language sql stable security definer set search_path='' as $$
    select e.id,e.title,e.event_type,e.starts_at,e.ends_at,e.timezone,e.status,r.response,a.attendance
    from public.club_squad_members m
    join public.club_calendar_events e on e.organisation_id=m.organisation_id and e.team_id=m.team_id and e.season_id=m.season_id
    left join public.club_calendar_current_rsvps r on r.event_id=e.id and r.squad_member_id=m.id
    left join public.club_calendar_attendance a on a.event_id=e.id and a.squad_member_id=m.id
    where m.id=p_member and m.organisation_id=p_org and m.active and auth.uid() is not null
        and public.calendar_can_manage(p_org,m.team_id)
    union all
    select f.id,concat_ws(' · ',replace(initcap(f.fixture_type),'_',' '),o.name),f.fixture_type,
        (f.fixture_date+coalesce(f.kickoff_time,time '00:00')) at time zone 'Europe/London',
        (f.fixture_date+coalesce(f.kickoff_time,time '23:59')) at time zone 'Europe/London','Europe/London',
        f.status,case r.response when 'available' then 'yes' when 'unavailable' then 'no' else r.response end,null::text
    from public.club_squad_members m
    join public.club_fixtures f on f.organisation_id=m.organisation_id and f.team_id=m.team_id and f.season_id=m.season_id
    left join public.club_opponents o on o.id=f.opponent_id and o.organisation_id=f.organisation_id
    left join public.club_fixture_availability_recipients r on r.fixture_id=f.id and r.squad_member_id=m.id
        and r.organisation_id=m.organisation_id and r.team_id=m.team_id and r.season_id=m.season_id
    where m.id=p_member and m.organisation_id=p_org and m.active and auth.uid() is not null
        and public.calendar_can_manage(p_org,m.team_id) and f.status<>'proposed'
    order by 4 desc,1
$$;
revoke all on function public.get_squad_profile_sessions(uuid,uuid) from public,anon,service_role;
grant execute on function public.get_squad_profile_sessions(uuid,uuid) to authenticated;

commit;
