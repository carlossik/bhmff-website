begin;

alter table public.teams add column eligibility_category text
    check (eligibility_category in ('boys','girls','men','women','mixed_open','other'));
alter table public.competitions add column eligibility_category text
    check (eligibility_category in ('boys','girls','men','women','mixed_open','other'));

-- Keep personal information outside public player rows and general roster queries.
create table public.club_player_sex (
    player_id uuid primary key references public.club_players(id) on delete cascade,
    sex text not null check (sex in ('male','female','prefer_not_to_say'))
);
create table public.club_registration_participant_sex (
    submission_id uuid primary key references public.club_registration_submissions(id) on delete cascade,
    sex text not null check (sex in ('male','female','prefer_not_to_say'))
);
create table public.club_player_sex_audit (
    id bigint generated always as identity primary key,
    organisation_id uuid not null references public.organisations(id),
    player_id uuid not null references public.club_players(id) on delete cascade,
    actor_id uuid not null,
    changed_at timestamptz not null default now()
);
alter table public.club_player_sex enable row level security;
alter table public.club_registration_participant_sex enable row level security;
alter table public.club_player_sex_audit enable row level security;
revoke all on public.club_player_sex,public.club_registration_participant_sex,public.club_player_sex_audit from public,anon,authenticated,service_role;

create function public.apply_registration_participant_sex(p_submission uuid)
returns void language sql security definer set search_path='' as $$
    insert into public.club_player_sex(player_id,sex)
    select m.player_id,s.sex from public.club_registration_participant_sex s
    join public.club_registration_submissions r on r.id=s.submission_id
    join public.club_squad_members m on m.id=r.member_id
    join public.club_registration_links l on l.id=r.link_id and l.organisation_id=m.organisation_id
        and l.team_id=m.team_id and l.season_id=m.season_id
    where s.submission_id=p_submission and r.approved_at is not null
    on conflict (player_id) do nothing
$$;
revoke all on function public.apply_registration_participant_sex(uuid) from public,anon,authenticated,service_role;

create function public.capture_registration_participant_sex()
returns trigger language plpgsql security definer set search_path='' as $$
begin
    if old.member_id is null and new.member_id is not null then
        perform public.apply_registration_participant_sex(new.id);
    end if;
    return new;
end;
$$;
revoke all on function public.capture_registration_participant_sex() from public,anon,authenticated,service_role;
create trigger capture_registration_participant_sex after update of member_id on public.club_registration_submissions
for each row execute function public.capture_registration_participant_sex();

create function public.submit_public_registration_with_participant_sex(
    p_sex text,p_secret text,p_request uuid,p_declaration uuid,p_first text,p_last text,p_dob date,
    p_guardian text,p_applicant_email text,p_mobile text,p_relationship text,p_signature text,p_authority boolean,
    p_email_consent boolean,p_whatsapp_consent boolean,p_publicity boolean,p_preferred_channel text,p_alternative_whatsapp text,p_details jsonb
) returns uuid language plpgsql security definer set search_path='' as $$
declare receipt uuid;
begin
    if p_sex is null or p_sex not in ('male','female','prefer_not_to_say') then
        raise exception 'Choose a sex option, including Prefer not to say if appropriate.' using errcode='22023';
    end if;
    receipt:=public.submit_public_club_registration(p_secret,p_request,p_declaration,p_first,p_last,p_dob,p_guardian,
        p_applicant_email,p_mobile,p_relationship,p_signature,p_authority,p_email_consent,p_whatsapp_consent,p_publicity,
        p_preferred_channel,p_alternative_whatsapp,p_details);
    insert into public.club_registration_participant_sex values(receipt,p_sex) on conflict do nothing;
    perform public.apply_registration_participant_sex(receipt);
    return receipt;
end;
$$;
revoke all on function public.submit_public_registration_with_participant_sex(text,text,uuid,uuid,text,text,date,text,text,text,text,text,boolean,boolean,boolean,boolean,text,text,jsonb) from public,service_role;
grant execute on function public.submit_public_registration_with_participant_sex(text,text,uuid,uuid,text,text,date,text,text,text,text,text,boolean,boolean,boolean,boolean,text,text,jsonb) to anon,authenticated;

create function public.submit_individual_registration_with_participant_sex(
    p_sex text,p_applicant_email text,p_secret text,p_request uuid,p_declaration uuid,p_first text,p_last text,p_dob date,
    p_guardian text,p_mobile text,p_relationship text,p_signature text,p_authority boolean,
    p_email_consent boolean,p_whatsapp_consent boolean,p_publicity boolean,p_preferred_channel text,p_alternative_whatsapp text
) returns uuid language plpgsql security definer set search_path='' as $$
declare receipt uuid;
begin
    if p_sex is null or p_sex not in ('male','female','prefer_not_to_say') then
        raise exception 'Choose a sex option, including Prefer not to say if appropriate.' using errcode='22023';
    end if;
    receipt:=public.submit_club_registration_with_identity(p_applicant_email,p_secret,p_request,p_declaration,p_first,
        p_last,p_dob,p_guardian,p_mobile,p_relationship,p_signature,p_authority,p_email_consent,p_whatsapp_consent,p_publicity,
        p_preferred_channel,p_alternative_whatsapp);
    insert into public.club_registration_participant_sex values(receipt,p_sex) on conflict do nothing;
    perform public.apply_registration_participant_sex(receipt);
    return receipt;
end;
$$;
revoke all on function public.submit_individual_registration_with_participant_sex(text,text,text,uuid,uuid,text,text,date,text,text,text,text,boolean,boolean,boolean,boolean,text,text) from public,anon,service_role;
grant execute on function public.submit_individual_registration_with_participant_sex(text,text,text,uuid,uuid,text,text,date,text,text,text,text,boolean,boolean,boolean,boolean,text,text) to authenticated;

create function public.squad_participant_sex_scope(p_org uuid,p_member uuid)
returns uuid language sql stable security definer set search_path='' as $$
    select m.player_id from public.club_squad_members m
    join public.club_players p on p.id=m.player_id and p.organisation_id=m.organisation_id
    where m.id=p_member and m.organisation_id=p_org and m.active and auth.uid() is not null
      and public.calendar_can_manage(p_org,m.team_id) and public.has_customer_communications_membership(p_org,true)
$$;
revoke all on function public.squad_participant_sex_scope(uuid,uuid) from public,anon,authenticated,service_role;

create function public.get_squad_participant_sex(p_org uuid,p_member uuid)
returns text language sql stable security definer set search_path='' as $$
    select coalesce(s.sex,'not_specified')
    from (select public.squad_participant_sex_scope(p_org,p_member) as player_id) scope
    left join public.club_player_sex s using(player_id)
    where scope.player_id is not null
$$;

create function public.set_squad_participant_sex(p_org uuid,p_member uuid,p_sex text)
returns void language plpgsql security definer set search_path='' as $$
declare player uuid := public.squad_participant_sex_scope(p_org,p_member);
begin
    if player is null then raise exception 'Player details are restricted.' using errcode='42501'; end if;
    if p_sex is null or p_sex not in ('male','female','prefer_not_to_say','not_specified') then
        raise exception 'Choose a valid sex option.' using errcode='22023';
    end if;
    perform 1 from public.club_players where id=player for update;
    if public.get_squad_participant_sex(p_org,p_member) is not distinct from p_sex then return; end if;
    if p_sex='not_specified' then
        delete from public.club_player_sex where player_id=player;
    else
        insert into public.club_player_sex values(player,p_sex)
        on conflict(player_id) do update set sex=excluded.sex;
    end if;
    insert into public.club_player_sex_audit(organisation_id,player_id,actor_id) values(p_org,player,auth.uid());
end;
$$;
revoke all on function public.get_squad_participant_sex(uuid,uuid),public.set_squad_participant_sex(uuid,uuid,text) from public,anon,service_role;
grant execute on function public.get_squad_participant_sex(uuid,uuid),public.set_squad_participant_sex(uuid,uuid,text) to authenticated;

create function public.get_registration_context_with_category(p_secret text)
returns jsonb language sql stable security definer set search_path='' as $$
    select public.get_public_registration_context(p_secret) ||
        jsonb_build_object('eligibilityCategory',t.eligibility_category)
    from public.club_registration_links l
    join public.teams t on t.id=l.team_id and t.organisation_id=l.organisation_id
    where p_secret ~ '^[a-f0-9]{64}$' and l.token_hash=extensions.digest(p_secret,'sha256')
$$;
revoke all on function public.get_registration_context_with_category(text) from public,service_role;
grant execute on function public.get_registration_context_with_category(text) to anon,authenticated;
create function public.save_squad_registration_with_participant_sex(
    p_org uuid,p_season uuid,p_team uuid,p_member uuid,p_player jsonb,p_age text,p_guardians jsonb,p_sex text
) returns uuid language plpgsql security invoker set search_path='' as $$
declare member uuid;
begin
    member:=public.save_squad_player_registration(p_org,p_season,p_team,p_member,p_player,p_age,p_guardians);
    if p_sex is not null and p_sex<>'not_specified' then
        perform public.set_squad_participant_sex(p_org,member,p_sex);
    end if;
    return member;
end;
$$;
revoke all on function public.save_squad_registration_with_participant_sex(uuid,uuid,uuid,uuid,jsonb,text,jsonb,text) from public,anon,service_role;
grant execute on function public.save_squad_registration_with_participant_sex(uuid,uuid,uuid,uuid,jsonb,text,jsonb,text) to authenticated;
create function public.import_squad_participant(p_org uuid,p_season uuid,p_team uuid,p_details jsonb,p_sex text)
returns uuid language plpgsql security invoker set search_path='' as $$
declare
    player_id uuid;
    member_id uuid;
    entry public.club_squad_members := jsonb_populate_record(null::public.club_squad_members,p_details);
begin
    if auth.uid() is null or not public.calendar_can_manage(p_org,p_team)
        or not public.has_customer_communications_membership(p_org,true)
        or not exists(select from public.club_team_seasons s where s.organisation_id=p_org and s.season_id=p_season
            and s.team_id=p_team and s.status<>'archived') then
        raise exception 'Select an authorised team and season.' using errcode='42501';
    end if;
    insert into public.club_players(organisation_id,first_name,last_name,photo_url,public_name_enabled,email,phone,active)
    values(p_org,btrim(p_details->>'first_name'),btrim(p_details->>'last_name'),p_details->>'photo_url',
        coalesce((p_details->>'public_name_enabled')::boolean,false),p_details->>'email',p_details->>'phone',entry.active)
    returning id into player_id;
    insert into public.club_squad_members(organisation_id,season_id,team_id,player_id,squad_number,position,registration_status,
        sign_on_fee_amount,sign_on_fee_status,notes,active)
    values(p_org,p_season,p_team,player_id,entry.squad_number,entry.position,entry.registration_status,
        entry.sign_on_fee_amount,entry.sign_on_fee_status,entry.notes,entry.active)
    returning id into member_id;
    if p_sex is not null and p_sex<>'not_specified' then perform public.set_squad_participant_sex(p_org,member_id,p_sex); end if;
    return member_id;
end;
$$;
revoke all on function public.import_squad_participant(uuid,uuid,uuid,jsonb,text) from public,anon,service_role;
grant execute on function public.import_squad_participant(uuid,uuid,uuid,jsonb,text) to authenticated;
commit;
