begin;
create function public.list_squad_guardian_matches(p_org uuid, p_team uuid, p_player uuid)
returns table(contact_id uuid, display_name text, destination_hint text, linked boolean)
language sql stable security definer set search_path = ''
as $$
    select c.id, c.display_name,
        case when c.email is not null then left(c.email, 2) || '…@' || split_part(c.email, '@', 2)
             else 'Mobile ending ' || right(coalesce(c.whatsapp_e164, c.phone_e164), 4) end,
        exists (select 1 from public.club_calendar_guardians g where g.contact_id = c.id
             and g.player_id = p_player and g.revoked_at is null
             and g.email is not distinct from c.email
             and g.whatsapp_phone is not distinct from coalesce(c.whatsapp_e164, c.phone_e164))
    from public.communication_contacts c
    where c.organisation_id = p_org and c.team_id = p_team and c.subject_type = 'guardian' and c.active
      and (c.email is not null or coalesce(c.whatsapp_e164, c.phone_e164) is not null)
      and public.calendar_can_manage(p_org, p_team)
      and exists (select 1 from public.organisation_memberships m
        join public.profiles p on p.id = m.user_id and p.active
        where m.organisation_id = p_org and m.user_id = (select auth.uid())
          and m.active and m.role in ('super_admin', 'competition_manager'))
      and exists (select 1 from public.club_squad_members sm where sm.organisation_id = p_org
        and sm.team_id = p_team and sm.player_id = p_player and sm.active)
    order by c.display_name, c.id
$$;
revoke all on function public.list_squad_guardian_matches(uuid, uuid, uuid) from public, anon, service_role;
grant execute on function public.list_squad_guardian_matches(uuid, uuid, uuid) to authenticated;
commit;