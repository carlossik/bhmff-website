begin;
create function public.normalise_squad_guardian_phone(p_value text)
returns text language sql immutable set search_path='' as $$
    select case
        when compact ~ '^0[1-9][0-9]{9}$' then '+44'||substr(compact,2)
        when compact like '00%' then '+'||substr(compact,3)
        when compact like '+440%' then '+44'||substr(compact,5)
        when compact ~ '^44[1-9][0-9]{9}$' then '+'||compact
        else nullif(compact,'')
    end
    from (select regexp_replace(btrim(p_value),'[[:space:]().-]','','g') as compact) s
$$;
revoke all on function public.normalise_squad_guardian_phone(text) from public,anon;
grant execute on function public.normalise_squad_guardian_phone(text) to authenticated;


create or replace function public.update_squad_guardian_contact(
    p_org uuid,p_team uuid,p_contact uuid,p_name text,p_email text,p_phone text,p_whatsapp text,
    p_preference text,p_email_consent boolean,p_whatsapp_consent boolean,p_confirm_destinations boolean
) returns void language plpgsql security invoker set search_path='' as $$
declare old_contact public.communication_contacts; changed text[] := array[]::text[];
begin
    if auth.uid() is null or not public.has_customer_communications_membership(p_org,true)
       or not public.calendar_can_manage(p_org,p_team) then
        raise exception 'Club guardian access required.' using errcode='42501';
    end if;
    perform pg_advisory_xact_lock(hashtextextended('squad-guardian:' || p_org::text,0));
    select * into old_contact from public.communication_contacts c
    where c.organisation_id=p_org and c.team_id=p_team and c.id=p_contact and c.subject_type='guardian' and c.active for update;
    if not found then raise exception 'Guardian contact unavailable.' using errcode='42501'; end if;

    p_name := nullif(btrim(p_name),'');
    p_email := nullif(lower(btrim(p_email)),'');
    p_phone := public.normalise_squad_guardian_phone(p_phone);
    p_whatsapp := public.normalise_squad_guardian_phone(p_whatsapp);
    if p_name is null or length(p_name)>160 or p_phone is null
       or (p_email is not null and (length(p_email)>254 or p_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'))
       or (p_phone is not null and p_phone !~ '^\+[1-9][0-9]{7,14}$')
       or (p_whatsapp is not null and p_whatsapp !~ '^\+[1-9][0-9]{7,14}$')
       or p_preference is null or p_preference not in ('email','whatsapp','none')
       or (p_preference='email' and p_email is null)
       or (p_preference='whatsapp' and coalesce(p_whatsapp,p_phone) is null) then
        raise exception 'Enter a guardian name, valid mobile number and valid contact details.' using errcode='22023';
    end if;
    if (p_email,p_phone,p_whatsapp) is distinct from (old_contact.email,old_contact.phone_e164,old_contact.whatsapp_e164)
        and p_confirm_destinations is distinct from true then
        raise exception 'Confirm the updated contact details with the guardian before saving.' using errcode='22023';
    end if;
    if exists(select from public.communication_contacts c where c.organisation_id=p_org and c.id<>p_contact and c.subject_type='guardian'
        and ((p_email is not null and lower(btrim(c.email))=p_email)
          or (p_phone is not null and p_phone in(c.phone_e164,c.whatsapp_e164))
          or (p_whatsapp is not null and p_whatsapp in(c.phone_e164,c.whatsapp_e164)))) then
        raise exception 'These details are already assigned to another guardian in this club.' using errcode='23505';
    end if;
    update public.communication_contacts set display_name=p_name,email=p_email,phone_e164=p_phone,whatsapp_e164=p_whatsapp,
        squad_contact_preference=p_preference,
        operational_email_enabled=(p_email is not null and coalesce(p_email_consent,false)),
        operational_whatsapp_enabled=(coalesce(p_whatsapp,p_phone) is not null and coalesce(p_whatsapp_consent,false)),
        marketing_email_enabled=marketing_email_enabled and p_email is not distinct from old_contact.email,
        marketing_whatsapp_enabled=marketing_whatsapp_enabled and coalesce(p_whatsapp,p_phone) is not distinct from coalesce(old_contact.whatsapp_e164,old_contact.phone_e164),
        operational_sms_enabled=operational_sms_enabled and p_phone is not distinct from old_contact.phone_e164,
        marketing_sms_enabled=marketing_sms_enabled and p_phone is not distinct from old_contact.phone_e164,
        updated_at=clock_timestamp()
    where organisation_id=p_org and team_id=p_team and id=p_contact and subject_type='guardian';
end;
$$;
revoke all on function public.update_squad_guardian_contact(uuid,uuid,uuid,text,text,text,text,text,boolean,boolean,boolean) from public,anon,service_role;
grant execute on function public.update_squad_guardian_contact(uuid,uuid,uuid,text,text,text,text,text,boolean,boolean,boolean) to authenticated;


create or replace function public.save_squad_player_registration(
    p_org uuid, p_season uuid, p_team uuid, p_member uuid, p_player jsonb,
    p_age text, p_guardians jsonb
) returns uuid language plpgsql security invoker set search_path='' as $$
declare
    v_player uuid;
    v_member uuid := p_member;
    v_age_group text;
    v_guardian jsonb;
    v_contact uuid;
    v_email text;
    v_phone text;
    v_whatsapp text;
    v_name text;
    v_relationship text;
    v_matches uuid[];
    v_preference text;
begin
    if auth.uid() is null or not exists (
        select from public.organisation_memberships m join public.profiles p on p.id=m.user_id and p.active
        where m.organisation_id=p_org and m.user_id=auth.uid() and m.active
          and m.role in ('super_admin','competition_manager')
    ) or not exists (
        select from public.club_team_seasons s where s.organisation_id=p_org and s.season_id=p_season
          and s.team_id=p_team and s.status<>'archived'
    ) then
        raise exception 'Select an authorised club team and season.' using errcode='42501';
    end if;
    select lower(btrim(coalesce(t.age_group,''))) into v_age_group
    from public.teams t where t.organisation_id=p_org and t.id=p_team;
    if not found then raise exception 'Team unavailable.' using errcode='42501'; end if;
    if p_age is null or p_age not in ('minor','adult') or
       (v_age_group ~ '^(u|under[ -]*)[0-9]+' and
        (substring(v_age_group from '[0-9]+'))::numeric <= 18 and p_age <> 'minor') then
        raise exception 'An eligible age classification is required for this team.' using errcode='22023';
    end if;
    if p_guardians is null or jsonb_typeof(p_guardians)<>'array' then
        raise exception 'Guardian details must be a list.' using errcode='22023';
    end if;
    if jsonb_array_length(p_guardians)>5 or (p_age='adult' and jsonb_array_length(p_guardians)>0) then
        raise exception 'Review the guardian entries and player age classification.' using errcode='22023';
    end if;
    if p_age='minor' and p_member is null and jsonb_array_length(p_guardians)=0 then
        raise exception 'At least one authorised guardian is required.' using errcode='22023';
    end if;
    if nullif(btrim(p_player->>'first_name'),'') is null then
        raise exception 'First name is required.' using errcode='22023';
    end if;
    if p_member is not null then
        select sm.player_id into v_player from public.club_squad_members sm
        where sm.id=p_member and sm.organisation_id=p_org and sm.season_id=p_season and sm.team_id=p_team for update;
        if not found then raise exception 'Player unavailable in this squad.' using errcode='42501'; end if;
    else
        insert into public.club_players (organisation_id, first_name, last_name)
        values (p_org,btrim(p_player->>'first_name'),coalesce(btrim(p_player->>'last_name'),''))
        returning id into v_player;
        insert into public.club_squad_members (organisation_id,season_id,team_id,player_id)
        values (p_org,p_season,p_team,v_player) returning id into v_member;
    end if;

    update public.club_players p set
        first_name=btrim(p_player->>'first_name'), last_name=coalesce(btrim(p_player->>'last_name'),''),
        photo_url=nullif(p_player->>'photo_url',''), public_name_enabled=coalesce((p_player->>'public_name_enabled')::boolean,false),
        email=case when p_age='adult' then nullif(btrim(p_player->>'email'),'') else p.email end,
        phone=case when p_age='adult' then nullif(btrim(p_player->>'phone'),'') else p.phone end,
        active=coalesce((p_player->>'active')::boolean,true), updated_at=now(), squad_age_classification=p_age,
        squad_contact_preference=case when p_age='adult' then p_player->>'squad_contact_preference' end,
        squad_email_consent=p_age='adult' and coalesce((p_player->>'squad_email_consent')::boolean,false),
        squad_whatsapp_consent=p_age='adult' and coalesce((p_player->>'squad_whatsapp_consent')::boolean,false)
    where p.id=v_player and p.organisation_id=p_org;
    if not found then raise exception 'Unable to update this player.' using errcode='42501'; end if;
    update public.club_squad_members set
        squad_number=nullif(p_player->>'squad_number','')::integer, position=nullif(btrim(p_player->>'position'),''),
        registration_status=p_player->>'registration_status', sign_on_fee_amount=coalesce(nullif(p_player->>'sign_on_fee_amount','')::numeric,0),
        sign_on_fee_status=p_player->>'sign_on_fee_status', notes=nullif(btrim(p_player->>'notes'),''),
        active=coalesce((p_player->>'active')::boolean,true), updated_at=now()
    where id=v_member and organisation_id=p_org;
    if not found then raise exception 'Unable to update this squad membership.' using errcode='42501'; end if;

    -- Reuse is team-scoped so existing Calendar recipient authorisation remains valid.
    if jsonb_array_length(p_guardians)>0 then
        perform pg_advisory_xact_lock(hashtextextended('squad-guardian:' || p_org::text,0));
    end if;
    for v_guardian in select value from jsonb_array_elements(p_guardians) loop
        if (v_guardian->'authorised') is distinct from 'true'::jsonb then
            raise exception 'Confirm each guardian is authorised to respond.' using errcode='22023';
        end if;
        v_contact := nullif(v_guardian->>'contact_id','')::uuid;
        if v_contact is null then
            v_name := nullif(btrim(v_guardian->>'name'),'');
            v_relationship := nullif(btrim(v_guardian->>'relationship'),'');
            v_email := nullif(lower(btrim(v_guardian->>'email')),'');
            v_phone := public.normalise_squad_guardian_phone(v_guardian->>'phone');
            v_whatsapp := public.normalise_squad_guardian_phone(v_guardian->>'whatsapp');
            v_preference := v_guardian->>'preference';
            if v_name is null or v_relationship is null or length(v_name)>160 or length(v_relationship)>80
               or v_phone is null
               or (v_email is not null and (length(v_email)>254 or v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'))
               or (v_phone is not null and v_phone !~ '^\+[1-9][0-9]{7,14}$')
               or (v_whatsapp is not null and v_whatsapp !~ '^\+[1-9][0-9]{7,14}$')
               or v_preference is null or v_preference not in ('email','whatsapp','none')
               or (v_preference='email' and v_email is null)
               or (v_preference='whatsapp' and coalesce(v_whatsapp,v_phone) is null) then
                raise exception 'Enter the guardian name, relationship and a valid mobile number.' using errcode='22023';
            end if;
            select array_agg(c.id) into v_matches from public.communication_contacts c
            where c.organisation_id=p_org and c.subject_type='guardian'
              and ((v_email is not null and lower(btrim(c.email))=v_email)
                or (v_phone is not null and v_phone in (c.phone_e164,c.whatsapp_e164)) or (v_whatsapp is not null and v_whatsapp in (c.phone_e164,c.whatsapp_e164)));
            if cardinality(v_matches)>0 then
                raise exception 'A guardian already uses those details. Select the existing guardian or ask the club administrator to check their assignment.' using errcode='23505';
            end if;
            insert into public.communication_contacts(
                organisation_id,team_id,subject_type,display_name,relationship_label,email,phone_e164,whatsapp_e164,
                operational_email_enabled,operational_whatsapp_enabled,operational_sms_enabled,squad_contact_preference
            ) values (
                p_org,p_team,'guardian',v_name,v_relationship,v_email,v_phone,v_whatsapp,
                v_email is not null and coalesce((v_guardian->>'email_consent')::boolean,false),
                coalesce(v_whatsapp,v_phone) is not null and coalesce((v_guardian->>'whatsapp_consent')::boolean,false),false,v_preference
            ) returning id into v_contact;
        elsif not exists (
            select from public.communication_contacts c where c.id=v_contact and c.organisation_id=p_org
              and c.team_id=p_team and c.subject_type='guardian' and c.active
        ) then
            raise exception 'Guardian unavailable for this team.' using errcode='42501';
        end if;
        if not exists(select from public.communication_contacts c where c.id=v_contact
            and c.phone_e164 ~ '^\+[1-9][0-9]{7,14}$') then
            raise exception 'This existing guardian needs a valid mobile number. Update their contact details before registering.' using errcode='22023';
        end if;
        if v_guardian->>'relationship' in ('mother','father','parent','legal guardian','other') then
            perform public.save_squad_guardian_relationship(p_org,p_team,v_player,v_contact,v_guardian->>'relationship',true);
        else
            perform public.verify_calendar_guardian(v_contact,v_player,false);
        end if;
    end loop;
    if p_age='minor' and not exists (
        select from public.list_squad_guardian_matches(p_org,p_team,v_player) g where g.linked
    ) then raise exception 'At least one authorised guardian is required.' using errcode='22023'; end if;
    return v_member;
end;
$$;

revoke all on function public.save_squad_player_registration(uuid,uuid,uuid,uuid,jsonb,text,jsonb) from public, anon, service_role;
grant execute on function public.save_squad_player_registration(uuid,uuid,uuid,uuid,jsonb,text,jsonb) to authenticated;



create function public.save_squad_guardian_details(
    p_org uuid,p_team uuid,p_player uuid,p_contact uuid,p_name text,p_email text,p_phone text,p_whatsapp text,
    p_preference text,p_email_consent boolean,p_whatsapp_consent boolean,p_confirm_destinations boolean
) returns jsonb language plpgsql security definer set search_path='' as $$
declare

    persisted public.communication_contacts;
begin
    if not exists(select from public.list_squad_guardian_matches(p_org,p_team,p_player) m where m.contact_id=p_contact) then
        raise exception 'Guardian contact unavailable for this player.' using errcode='42501';
    end if;
    perform pg_advisory_xact_lock(hashtextextended('squad-guardian:' || p_org::text,0));

    perform public.update_squad_guardian_contact(p_org,p_team,p_contact,p_name,p_email,p_phone,p_whatsapp,p_preference,
        p_email_consent,p_whatsapp_consent,p_confirm_destinations);
    select * into strict persisted from public.communication_contacts where id=p_contact and organisation_id=p_org;

    if p_confirm_destinations is true then
        perform 1 from public.club_calendar_guardians g
        where g.contact_id=p_contact and g.player_id=p_player and g.revoked_at is null
          and (g.email,g.whatsapp_phone) is distinct from (persisted.email,coalesce(persisted.whatsapp_e164,persisted.phone_e164))
        for update;
        if found then
            perform public.verify_calendar_guardian(p_contact,p_player,false);
            update public.club_calendar_guardians set primary_designated_at=clock_timestamp()
            where contact_id=p_contact and player_id=p_player and revoked_at is null and primary_designated_at is not null;
        end if;
    end if;
    return jsonb_build_object('display_name',persisted.display_name,'email',persisted.email,'phone_e164',persisted.phone_e164,
        'whatsapp_e164',persisted.whatsapp_e164,'squad_contact_preference',persisted.squad_contact_preference,
        'operational_email_enabled',persisted.operational_email_enabled,'operational_whatsapp_enabled',persisted.operational_whatsapp_enabled);
end;
$$;
revoke all on function public.save_squad_guardian_details(uuid,uuid,uuid,uuid,text,text,text,text,text,boolean,boolean,boolean) from public,anon,service_role;
grant execute on function public.save_squad_guardian_details(uuid,uuid,uuid,uuid,text,text,text,text,text,boolean,boolean,boolean) to authenticated;

create function public.get_squad_guardian_summaries(p_org uuid,p_team uuid,p_season uuid)
returns table(player_id uuid,guardian_status text,guardian_name text)
language sql stable security definer set search_path='' as $$
    select s.player_id,
        case when s.guardian_status='direct' then 'direct'
            when contact.display_name is null then 'required'
            when contact.contact_ready then 'linked'
            else 'contact_required' end,
        contact.display_name
    from public.list_squad_guardian_statuses(p_org,p_team,p_season) s
    left join lateral (
        select c.display_name,(c.active and coalesce(c.phone_e164 ~ '^\+[1-9][0-9]{7,14}$',false)
            and g.email is not distinct from c.email
            and g.whatsapp_phone is not distinct from coalesce(c.whatsapp_e164,c.phone_e164)) as contact_ready
        from public.club_calendar_guardians g
        join public.communication_contacts c on c.id=g.contact_id
        where g.player_id=s.player_id and g.revoked_at is null
          and c.organisation_id=p_org and c.team_id=p_team and c.subject_type='guardian'
        order by (g.primary_designated_at is not null) desc,contact_ready desc,g.verified_at desc,c.id
        limit 1
    ) contact on true
$$;
revoke all on function public.get_squad_guardian_summaries(uuid,uuid,uuid) from public,anon,service_role;
grant execute on function public.get_squad_guardian_summaries(uuid,uuid,uuid) to authenticated;

commit;
