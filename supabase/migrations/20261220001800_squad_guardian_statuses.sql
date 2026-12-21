begin;

create function public.list_squad_guardian_statuses(p_org uuid,p_team uuid,p_season uuid)
returns table(player_id uuid,guardian_status text)
language sql stable security definer set search_path = ''
as $$
    select sm.player_id,
        case
            when p.squad_age_classification='adult'
              and not (lower(btrim(coalesce(t.age_group,''))) ~ '^(u|under[ -]*)(0?[1-9]|1[0-8])([^0-9]|$)')
              then 'direct'
            when links.verified then 'matched'
            when links.pending or p.squad_age_classification is null
              and not (lower(btrim(coalesce(t.age_group,''))) ~ '^(u|under[ -]*)(0?[1-9]|1[0-8])([^0-9]|$)')
              then 'pending'
            else 'required'
        end
    from public.club_squad_members sm
    join public.club_players p on p.id=sm.player_id and p.organisation_id=p_org
    join public.teams t on t.id=sm.team_id and t.organisation_id=p_org
    cross join lateral (
        select coalesce(bool_or(c.active and c.subject_type='guardian'
                   and g.email is not distinct from c.email
                   and g.whatsapp_phone is not distinct from coalesce(c.whatsapp_e164,c.phone_e164)),false) as verified,
               count(*)>0 as pending
        from public.club_calendar_guardians g
        join public.communication_contacts c on c.id=g.contact_id
          and c.organisation_id=p_org and c.team_id=p_team
        where g.player_id=sm.player_id and g.revoked_at is null
    ) links
    where sm.organisation_id=p_org and sm.team_id=p_team and sm.season_id=p_season and sm.active
      and exists (select from public.organisation_memberships m
        join public.profiles actor on actor.id=m.user_id and actor.active
        where m.organisation_id=p_org and m.user_id=(select auth.uid())
          and m.active and m.role in ('super_admin','competition_manager'));
$$;

revoke all on function public.list_squad_guardian_statuses(uuid,uuid,uuid) from public,anon,service_role;
grant execute on function public.list_squad_guardian_statuses(uuid,uuid,uuid) to authenticated;

commit;
