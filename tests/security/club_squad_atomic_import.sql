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
insert into public.teams(id,organisation_id,name,age_group) values
 ('ac100000-0000-4000-8000-000000000007','ac100000-0000-4000-8000-000000000003','Fixture juniors','U15'),
 ('ac100000-0000-4000-8000-000000000008','ac100000-0000-4000-8000-000000000003','Fixture veterans','Veterans');
insert into public.club_team_seasons(organisation_id,season_id,team_id) values
 ('ac100000-0000-4000-8000-000000000003','ac100000-0000-4000-8000-000000000005','ac100000-0000-4000-8000-000000000007'),
 ('ac100000-0000-4000-8000-000000000003','ac100000-0000-4000-8000-000000000005','ac100000-0000-4000-8000-000000000008');
insert into public.club_seasons(id,organisation_id,name,season_label) values
 ('ac100000-0000-4000-8000-000000000010','ac100000-0000-4000-8000-000000000003','Following season','Returning fixture');
insert into public.club_team_seasons(organisation_id,season_id,team_id) values
 ('ac100000-0000-4000-8000-000000000003','ac100000-0000-4000-8000-000000000010','ac100000-0000-4000-8000-000000000004');
insert into public.club_player_identifier_settings(organisation_id,scheme,enabled)
values ('ac100000-0000-4000-8000-000000000003','fa-fan',true);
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
    request uuid := 'ac100000-0000-4000-8000-000000000006';
    valid jsonb := jsonb_build_object('first_name','Synthetic','last_name','Player','age','adult','team_id',team);
    batch jsonb;
    preview jsonb;
    youth_team uuid := 'ac100000-0000-4000-8000-000000000007';
    veterans_team uuid := 'ac100000-0000-4000-8000-000000000008';
    related_guardian jsonb := '{"name":"Synthetic Guardian","email":"siblings@example.invalid","phone":"+447400123456","preference":"none","relationship":"parent","authorised":true}';
    additional_guardian jsonb := '{"name":"Additional Guardian","email":"additional@example.invalid","phone":"+447400123457","preference":"none","relationship":"parent","authorised":true}';
    siblings jsonb;
    veterans jsonb;
begin
    perform set_config('request.jwt.claim.sub','ac100000-0000-4000-8000-000000000002',true);
    begin
        perform public.preview_smart_squad_import(org,season,jsonb_build_array(valid));
        raise exception 'Platform-only actor previewed the import';
    exception when insufficient_privilege then null;
    end;
    perform set_config('request.jwt.claim.sub','ac100000-0000-4000-8000-000000000001',true);
    preview:=public.preview_smart_squad_import(org,season,jsonb_build_array(valid));
    if preview->0->'issues' is distinct from '[]'::jsonb then raise exception 'Expected valid preview'; end if;
    if exists(select from public.club_players where organisation_id=org) then raise exception 'Preview created players'; end if;

    batch:=jsonb_build_array(valid,valid||'{"first_name":"Second","age":"minor","guardian_email":"unverified@example.invalid","date_of_birth":"2012-05-01"}');
    begin
        perform public.commit_smart_squad_import(org,season,request,batch,true);
        raise exception 'Unverified youth row was imported';
    exception when invalid_parameter_value then null;
    end;
    if exists(select from public.club_players where organisation_id=org) then raise exception 'Partial import survived'; end if;

    batch:=jsonb_build_array(valid);
    if public.commit_smart_squad_import(org,season,request,batch,true)<>1 then raise exception 'Expected one imported record'; end if;
    if public.commit_smart_squad_import(org,season,request,batch,true)<>1 then raise exception 'Expected stable repeat result'; end if;
    if public.preview_smart_squad_import(org,season,batch)->0->'issues'='[]'::jsonb then raise exception 'Existing player was not flagged'; end if;
    preview:=public.preview_smart_squad_import(org,'ac100000-0000-4000-8000-000000000010',batch);
    if not (preview->0->'issues' ? 'Possible existing player or duplicate. Review in Squad Management.') then
        raise exception 'A returning player was not flagged before a new-season import';
    end if;
    begin
        perform public.commit_smart_squad_import(org,'ac100000-0000-4000-8000-000000000010',
            'ac100000-0000-4000-8000-000000000011',batch,true);
        raise exception 'New-season import created a duplicate player';
    exception when invalid_parameter_value then null;
    end;
    preview:=public.preview_smart_squad_import(org,season,jsonb_build_array(valid||'{"team_id":"7f000000-0000-4000-8000-000000000001"}'));
    if preview->0->'issues'='[]'::jsonb then raise exception 'Unexpected team access'; end if;
    perform public.save_squad_player_registration(org,season,youth_team,null,
        '{"first_name":"Existing","last_name":"Sibling","registration_status":"pending","sign_on_fee_status":"not_due","active":true}',
        'minor',jsonb_build_array(related_guardian,additional_guardian));
    siblings:=jsonb_build_object('first_name','New','last_name','Sibling','age','minor','team_id',youth_team,
        'date_of_birth',(current_date-interval '12 years')::date,'guardian_email','siblings@example.invalid',
        'guardian_relationship','parent','external_identifier','00123456',
        'additional_guardians',jsonb_build_array(jsonb_build_object('email','additional@example.invalid','relationship','parent'))::text);
    veterans:=jsonb_build_object('first_name','Senior','last_name','Veteran','age','adult','team_id',veterans_team,
        'date_of_birth',(current_date-interval '45 years')::date);
    preview:=public.preview_smart_squad_import(org,season,jsonb_build_array(siblings,veterans));
    if preview->0->>'match' is distinct from 'Existing guardian matched' or
       preview->1->'issues' is distinct from '[]'::jsonb then raise exception 'Expected authorised sibling and veterans preview'; end if;
    if public.commit_smart_squad_import(org,season,'ac100000-0000-4000-8000-000000000009',jsonb_build_array(siblings,veterans),true)<>2 then
        raise exception 'Expected two teams in one atomic import';
    end if;
    preview:=public.preview_smart_squad_import(org,season,jsonb_build_array(veterans||'{"first_name":"Another","external_identifier":"00123456"}'));
    if preview->0->'issues'='[]'::jsonb then raise exception 'An existing external identifier was not flagged'; end if;
end;
$test$;
reset role;
do $test$
begin
    if (select count(*) from public.club_players where organisation_id='ac100000-0000-4000-8000-000000000003'
        and not public_name_enabled and not squad_email_consent and not squad_whatsapp_consent) <> 4
        or (select count(*) from public.club_squad_members where organisation_id='ac100000-0000-4000-8000-000000000003'
            and registration_status='pending' and sign_on_fee_amount=0) <> 4
        or (select count(*) from squad_import_private.batches where organisation_id='ac100000-0000-4000-8000-000000000003') <> 2 then
        raise exception 'Import did not persist the expected private pending records and batch audit rows';
    end if;
    if not exists(select from public.player_external_identifiers where organisation_id='ac100000-0000-4000-8000-000000000003'
        and value='00123456' and checked_at is null) then raise exception 'Leading zeros or unchecked status lost'; end if;
    if (select count(*) from public.communication_contacts where organisation_id='ac100000-0000-4000-8000-000000000003'
        and email in ('siblings@example.invalid','additional@example.invalid'))<>2 then raise exception 'A guardian was duplicated or lost'; end if;
    if (select count(*) from public.club_calendar_guardians g
        join public.communication_contacts c on c.id=g.contact_id
        where c.organisation_id='ac100000-0000-4000-8000-000000000003' and g.revoked_at is null)<>4 then
        raise exception 'Expected both existing guardians to remain linked to both siblings';
    end if;
end;
$test$;
rollback;