begin;

-- Guardian verification requires an active membership in the owning club.
create or replace function public.verify_calendar_guardian(p_contact uuid, p_player uuid, p_revoke boolean default false)
returns void language plpgsql security definer set search_path = ''
as $$
declare recipient public.communication_contacts%rowtype;
begin
    select c.* into recipient from public.communication_contacts c
    where c.id = p_contact and c.subject_type = 'guardian'
      and exists (
          select 1 from public.organisation_memberships m
          join public.profiles p on p.id = m.user_id and p.active
          where m.organisation_id = c.organisation_id and m.user_id = (select auth.uid())
            and m.active and m.role in ('super_admin', 'competition_manager')
      )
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
revoke all on function public.verify_calendar_guardian(uuid,uuid,boolean) from public, anon, service_role;
grant execute on function public.verify_calendar_guardian(uuid,uuid,boolean) to authenticated;

commit;
