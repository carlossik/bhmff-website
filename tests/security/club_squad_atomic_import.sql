begin;
insert into auth.users(id,email) values
 ('ac100000-0000-4000-8000-000000000001','squad-admin@example.invalid'),
 ('ac100000-0000-4000-8000-000000000002','squad-platform@example.invalid');
insert into public.profiles(id,email,role,active)
select id,email,'super_admin',true from auth.users where email in ('squad-admin@example.invalid','squad-platform@example.invalid')
on conflict(id) do update set active=true;
insert into public.platform_admins(user_id,active) values ('ac100000-0000-4000-8000-000000000002',true);
insert into public.organisations(id,name,slug,status,organisation_type,subscription_status,enabled_modules) values
 ('ac100000-0000-4000-8000-000000000003','Squad fixture','atomic-squad-fixture','active','club','active',array['Calendar']);
insert into public.organisation_memberships(organisation_id,user_id,role,active) values
 ('ac100000-0000-4000-8000-000000000003','ac100000-0000-4000-8000-000000000001','super_admin',true);
insert into public.teams(id,organisation_id,name) values
 ('ac100000-0000-4000-8000-000000000004','ac100000-0000-4000-8000-000000000003','Squad fixture team');
insert into public.club_seasons(id,organisation_id,name,season_label) values
 ('ac100000-0000-4000-8000-000000000005','ac100000-0000-4000-8000-000000000003','Squad fixture season','Acceptance');
insert into public.club_team_seasons(organisation_id,season_id,team_id) values
 ('ac100000-0000-4000-8000-000000000003','ac100000-0000-4000-8000-000000000005','ac100000-0000-4000-8000-000000000004');
set local request.jwt.claim.role='service_role';
update public.organisations set subscription_status='active',enabled_modules=array['Calendar','Squad Management']
where id='ac100000-0000-4000-8000-000000000003';
set local request.jwt.claim.role='authenticated';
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
rollback;