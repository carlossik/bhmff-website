begin;
alter table public.club_calendar_guardians add column primary_designated_at timestamptz, add column squad_relationship_type text;
alter table public.club_guardian_contact_audit add column player_id uuid references public.club_players(id) on delete set null;

create function public.list_squad_guardian_relationships(p_org uuid,p_team uuid,p_player uuid)
returns table(contact_id uuid,display_name text,destination_hint text,linked boolean,has_relationship boolean,relationship_label text,is_primary boolean)
language sql stable security definer set search_path='' as $$
    select m.contact_id,m.display_name,m.destination_hint,m.linked,g.contact_id is not null,coalesce(g.squad_relationship_type,c.relationship_label),
           (m.linked and g.primary_designated_at >= g.verified_at) is true
    from public.list_squad_guardian_matches(p_org,p_team,p_player) m
    join public.communication_contacts c on c.id=m.contact_id
    left join public.club_calendar_guardians g
        on g.contact_id=m.contact_id and g.player_id=p_player and g.revoked_at is null
$$;

create function public.set_squad_primary_guardian(p_org uuid,p_team uuid,p_player uuid,p_contact uuid)
returns void language plpgsql security definer set search_path='' as $$
begin
    if not exists(select from public.list_squad_guardian_matches(p_org,p_team,p_player) m
                  where m.contact_id=p_contact and m.linked) then
        raise exception 'A verified guardian relationship is required.' using errcode='42501';
    end if;
    perform 1 from public.club_players where id=p_player and organisation_id=p_org for update;
    if not found then
        raise exception 'A club player is required.' using errcode='42501';
    end if;
    update public.club_calendar_guardians g set primary_designated_at=null
    where g.player_id=p_player and g.contact_id<>p_contact and g.primary_designated_at is not null;
    update public.club_calendar_guardians g set primary_designated_at=clock_timestamp()
    from public.communication_contacts c
    where g.player_id=p_player and g.contact_id=p_contact and g.revoked_at is null
      and c.id=g.contact_id and c.active and c.organisation_id=p_org and c.team_id=p_team
      and g.email is not distinct from c.email
      and g.whatsapp_phone is not distinct from coalesce(c.whatsapp_e164,c.phone_e164);
    if not found then raise exception 'A verified guardian relationship is required.' using errcode='42501'; end if;
    insert into public.club_guardian_contact_audit(organisation_id,contact_id,player_id,actor_user_id,changed_fields)
    values(p_org,p_contact,p_player,auth.uid(),array['primary_guardian']);
end;
$$;

revoke all on function public.list_squad_guardian_relationships(uuid,uuid,uuid) from public,anon,service_role;
revoke all on function public.set_squad_primary_guardian(uuid,uuid,uuid,uuid) from public,anon,service_role;
grant execute on function public.list_squad_guardian_relationships(uuid,uuid,uuid) to authenticated;
grant execute on function public.set_squad_primary_guardian(uuid,uuid,uuid,uuid) to authenticated;
create function public.save_squad_guardian_relationship(
    p_org uuid,p_team uuid,p_player uuid,p_contact uuid,p_relationship text,p_confirmed boolean,
    p_details jsonb default null,p_replace uuid default null
) returns uuid language plpgsql security definer set search_path='' as $$
declare
    contact_id_result uuid := p_contact;
    email_address text := nullif(lower(btrim(p_details->>'email')),'');
    mobile text := nullif(regexp_replace(btrim(p_details->>'phone'),'[ ()-]','','g'),'');
    whatsapp text := nullif(regexp_replace(btrim(p_details->>'whatsapp'),'[ ()-]','','g'),'');
begin
    if not public.has_customer_communications_membership(p_org,true)
       or not public.calendar_can_manage(p_org,p_team)
       or not exists(select from public.club_squad_members sm where sm.organisation_id=p_org and sm.team_id=p_team
                     and sm.player_id=p_player and sm.active) then
        raise exception 'Club guardian access required.' using errcode='42501';
    end if;
    if p_confirmed is distinct from true or p_relationship is null
       or p_relationship not in ('mother','father','legal guardian','parent','other') then
        raise exception 'Select the relationship and confirm this guardian can respond for the player.' using errcode='22023';
    end if;

    perform pg_advisory_xact_lock(hashtextextended('squad-guardian:' || p_org::text,0));
    if contact_id_result is null then
        if nullif(btrim(p_details->>'name'),'') is null or coalesce(email_address,mobile,whatsapp) is null then
            raise exception 'Enter the guardian name and at least one contact method.' using errcode='22023';
        end if;
        insert into public.communication_contacts(organisation_id,team_id,subject_type,display_name,email,phone_e164,whatsapp_e164,
            operational_email_enabled,operational_whatsapp_enabled,operational_sms_enabled)
        values(p_org,p_team,'guardian',btrim(p_details->>'name'),email_address,mobile,whatsapp,false,false,false)
        returning id into contact_id_result;
        perform public.update_squad_guardian_contact(p_org,p_team,contact_id_result,p_details->>'name',
            email_address,mobile,whatsapp,coalesce(p_details->>'preference','none'),
            coalesce((p_details->>'email_consent')::boolean,false),coalesce((p_details->>'whatsapp_consent')::boolean,false),true);
    elsif not exists(select from public.list_squad_guardian_matches(p_org,p_team,p_player) m where m.contact_id=p_contact) then
        raise exception 'Guardian unavailable for this team.' using errcode='42501';
    end if;

    if not exists(select from public.list_squad_guardian_matches(p_org,p_team,p_player) m
                  where m.contact_id=contact_id_result and m.linked) then
        perform public.verify_calendar_guardian(contact_id_result,p_player,false);
    end if;
    update public.club_calendar_guardians
    set squad_relationship_type=p_relationship
    where contact_id=contact_id_result and player_id=p_player and revoked_at is null;
    if not found then raise exception 'Guardian relationship unavailable.' using errcode='42501'; end if;
    if p_replace is not null then
        if p_replace=contact_id_result or not exists(
            select from public.list_squad_guardian_relationships(p_org,p_team,p_player) r
            where r.contact_id=p_replace and r.has_relationship
        ) then raise exception 'The guardian to replace is unavailable.' using errcode='22023'; end if;
        if exists(select from public.list_squad_guardian_relationships(p_org,p_team,p_player) r
                  where r.contact_id=p_replace and r.is_primary) then
            perform public.set_squad_primary_guardian(p_org,p_team,p_player,contact_id_result);
        end if;
        perform public.verify_calendar_guardian(p_replace,p_player,true);
        insert into public.club_guardian_contact_audit(organisation_id,contact_id,player_id,actor_user_id,changed_fields)
        values(p_org,p_replace,p_player,auth.uid(),array['guardian_replaced']);
    end if;
    insert into public.club_guardian_contact_audit(organisation_id,contact_id,player_id,actor_user_id,changed_fields)
    values(p_org,contact_id_result,p_player,auth.uid(),array['guardian_relationship']);
    return contact_id_result;
end;
$$;
revoke all on function public.save_squad_guardian_relationship(uuid,uuid,uuid,uuid,text,boolean,jsonb,uuid) from public,anon,service_role;
grant execute on function public.save_squad_guardian_relationship(uuid,uuid,uuid,uuid,text,boolean,jsonb,uuid) to authenticated;

commit;