begin;
insert into auth.users(id,email) values
 ('ac100000-0000-4000-8000-000000000001','squad-admin@example.invalid'),
 ('ac100000-0000-4000-8000-000000000002','squad-platform@example.invalid');
insert into public.profiles(id,email,role,active)
select id,email,'super_admin',true from auth.users where email in ('squad-admin@example.invalid','squad-platform@example.invalid')
on conflict(id) do update set active=true;
insert into public.platform_admins(user_id,active) values ('ac100000-0000-4000-8000-000000000002',true);
-- Seed a paid workspace through the same billing guard used by production.
select set_config('request.jwt.claim.role','service_role',true);
insert into public.organisations(id,name,slug,status,organisation_type,subscription_status,enabled_modules) values
 ('ac100000-0000-4000-8000-000000000003','Squad fixture','atomic-squad-fixture','active','club','active',array['Calendar']);
select set_config('request.jwt.claim.role','authenticated',true);
insert into public.organisation_memberships(organisation_id,user_id,role,active) values
 ('ac100000-0000-4000-8000-000000000003','ac100000-0000-4000-8000-000000000001','super_admin',true);
insert into public.teams(id,organisation_id,name) values
 ('ac100000-0000-4000-8000-000000000004','ac100000-0000-4000-8000-000000000003','Squad fixture team');
insert into public.club_seasons(id,organisation_id,name,season_label) values
 ('ac100000-0000-4000-8000-000000000005','ac100000-0000-4000-8000-000000000003','Squad fixture season','Acceptance');
insert into public.club_team_seasons(organisation_id,season_id,team_id) values
 ('ac100000-0000-4000-8000-000000000003','ac100000-0000-4000-8000-000000000005','ac100000-0000-4000-8000-000000000004');
set local role authenticated;
do $test$
declare
    org uuid := 'ac100000-0000-4000-8000-000000000003';
    season uuid := 'ac100000-0000-4000-8000-000000000005';
    team uuid := 'ac100000-0000-4000-8000-000000000004';
    player jsonb := '{"first_name":"Synthetic","last_name":"Player","registration_status":"pending","sign_on_fee_status":"not_due"}';
begin
    perform set_config('request.jwt.claim.sub','ac100000-0000-4000-8000-000000000002',true);
    begin
        perform public.import_club_squad_players(org,season,team,jsonb_build_array(player));
        raise exception 'Platform-only actor imported a player';
    exception when insufficient_privilege then null;
    end;
    perform set_config('request.jwt.claim.sub','ac100000-0000-4000-8000-000000000001',true);
    begin
        perform public.import_club_squad_players(org,season,team,
            jsonb_build_array(player, player || '{"guardian_email":"unverified@example.invalid"}'::jsonb));
        raise exception 'Unverified guardian import succeeded';
    exception when invalid_parameter_value then null;
    end;
    if public.import_club_squad_players(org,season,team,jsonb_build_array(player)) <> 1 then
        raise exception 'Expected exactly one successful player import';
    end if;
    begin
        perform public.import_club_squad_players(org,season,team,jsonb_build_array(player));
        raise exception 'Import replay was accepted';
    exception when unique_violation then null;
    end;
end;
$test$;
reset role;
do $test$
begin
    if (select count(*) from public.club_players where organisation_id='ac100000-0000-4000-8000-000000000003'
        and not public_name_enabled) <> 1
        or (select count(*) from public.club_squad_members where organisation_id='ac100000-0000-4000-8000-000000000003') <> 1 then
        raise exception 'Import did not persist exactly one private player and squad record';
    end if;
end;
$test$;
insert into public.communication_contacts(id,organisation_id,team_id,subject_type,display_name,email)
values ('ac100000-0000-4000-8000-000000000006','ac100000-0000-4000-8000-000000000003',
        'ac100000-0000-4000-8000-000000000004','guardian','Synthetic Guardian','guardian@example.invalid');
select set_config('test.squad_player', (select id::text from public.club_players
    where organisation_id='ac100000-0000-4000-8000-000000000003'), true);
set local role authenticated;
do $guardian$
declare
    org uuid := 'ac100000-0000-4000-8000-000000000003';
    team uuid := 'ac100000-0000-4000-8000-000000000004';
    contact uuid := 'ac100000-0000-4000-8000-000000000006';
    player uuid := current_setting('test.squad_player')::uuid;
begin
    perform set_config('request.jwt.claim.sub','ac100000-0000-4000-8000-000000000002',true);
    if exists (select 1 from public.list_squad_guardian_matches(org,team,player)) then
        raise exception 'Platform-only actor saw guardian contacts';
    end if;
    begin
        perform public.verify_calendar_guardian(contact,player);
        raise exception 'Platform-only actor verified a guardian';
    exception when insufficient_privilege then null;
    end;

    perform set_config('request.jwt.claim.sub','ac100000-0000-4000-8000-000000000001',true);
    if (select count(*) from public.list_squad_guardian_matches(org,team,player) where contact_id=contact and not linked) <> 1 then
        raise exception 'Club administrator could not find the existing guardian';
    end if;
    perform public.verify_calendar_guardian(contact,player);
    if not exists (select 1 from public.list_squad_guardian_matches(org,team,player) where contact_id=contact and linked) then
        raise exception 'Verified link was not saved';
    end if;
    perform public.verify_calendar_guardian(contact,player,true);
    if exists (select 1 from public.list_squad_guardian_matches(org,team,player) where linked) then
        raise exception 'Revoked link is still active';
    end if;
end;
$guardian$;
reset role;
rollback;