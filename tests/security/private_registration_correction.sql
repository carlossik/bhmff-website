begin;
do $test$
declare
    scope public.club_registration_links;
    staff uuid;
    parent uuid := gen_random_uuid();
    other_parent uuid := gen_random_uuid();
    team uuid;
    season uuid;
    issued record;
    correction record;
    application uuid;
    original public.club_registration_submissions;
    corrected public.club_registration_submissions;
    signature jsonb;
    details jsonb := '{
        "emergencyPrimary":{"name":"Synthetic Contact","relationship":"mother","phone":"+447400123456"},
        "medical":{"choice":"none"},
        "media":{"website":false,"social":false,"highlights":false,"livestream":false,"promotion":false},
        "playerAddress":{"country":"GB","postcode":"SW1A 1AA","line1":"1 Example Street","town":"London"}
    }';
begin
    select l.* into strict scope from public.club_registration_links l
    join public.club_registration_pilot p on l.organisation_id=p.organisation_id and p.enabled
    join public.organisations o on o.id=p.organisation_id and o.name like 'Synthetic %' limit 1;
    select m.user_id into strict staff from public.organisation_memberships m
    join public.profiles p on p.id=m.user_id and p.active
    where m.organisation_id=scope.organisation_id and m.active and m.role='super_admin' limit 1;

    insert into auth.users(id,email,email_confirmed_at) values
        (parent,'correction-parent@example.invalid',now()),
        (other_parent,'correction-other@example.invalid',now());
    insert into public.teams(organisation_id,name,age_group) values(scope.organisation_id,'Synthetic correction','Adults') returning id into team;
    insert into public.club_seasons(organisation_id,name,season_label,end_date)
        values(scope.organisation_id,'Synthetic correction season',gen_random_uuid()::text,current_date+120) returning id into season;
    insert into public.club_team_seasons(organisation_id,team_id,season_id) values(scope.organisation_id,team,season);
    perform set_config('request.jwt.claim.sub',staff::text,true);
    select * into strict issued from public.issue_club_registration_with_eligibility(scope.organisation_id,team,
        season,scope.declaration_id,now()+interval '7 days',null,false,'adult',null,null,null);

    perform set_config('request.jwt.claim.sub','',true);
    set local role anon;
    application:=public.submit_public_registration_with_participant_sex('prefer_not_to_say',issued.secret,gen_random_uuid(),scope.declaration_id,
        'Synthetic','Applicant','1985-12-27','Synthetic Applicant','correction-parent@example.invalid','+447400123458',
        'self','Synthetic Applicant',true,false,false,false,'email',null,details);
    reset role;
    select * into strict original from public.club_registration_submissions where id=application;
    insert into public.club_registration_signature_images
        (submission_id,declaration_id,declaration_version,declaration_text,method,signature_name,signatory_role,accepted_at,image_png)
    select application,id,version,declaration_text,'draw',original.signature_name,'self',original.submitted_at,
        decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg==','base64')
    from public.club_registration_declarations where id=scope.declaration_id;
    select to_jsonb(image) into strict signature
    from public.club_registration_signature_images image where submission_id=application;

    perform set_config('request.jwt.claim.sub',staff::text,true);
    begin
        perform public.issue_private_registration_correction(gen_random_uuid(),application,'Cross-club request');
        raise exception 'Cross-club correction issuance unexpectedly accepted';
    exception when insufficient_privilege then null;
    end;
    perform public.record_club_registration_review(scope.organisation_id,application,'correction_requested','Confidential staff note');
    select * into strict correction from public.issue_private_registration_correction(scope.organisation_id,application,'Correct your emergency contact phone.');
    if public.get_registration_context_with_category(correction.secret)->>'privateCorrection' is distinct from 'true' then
        raise exception 'Correction link did not identify its private flow';
    end if;
    if has_function_privilege('anon','public.read_private_registration_correction(text)','execute') then
        raise exception 'Anonymous read privilege';
    end if;

    set local role authenticated;
    perform set_config('request.jwt.claim.sub',other_parent::text,true);
    if public.read_private_registration_correction(correction.secret) is not null then
        raise exception 'Wrong account could read private correction';
    end if;
    begin
        perform public.submit_private_registration_correction(correction.secret,'+447400123457');
        raise exception 'Wrong account could write correction';
    exception when insufficient_privilege then null;
    end;

    perform set_config('request.jwt.claim.sub',parent::text,true);
    if public.read_private_registration_correction(correction.secret)->>'reason' is distinct from 'Correct your emergency contact phone.'
       or public.read_private_registration_correction(correction.secret)->>'emergencyPhone' is distinct from '+447400123456'
       or public.read_private_registration_correction(correction.secret)::text like '%Confidential%' then
        raise exception 'Private prefill or reason incorrect';
    end if;
    if public.submit_private_registration_correction(correction.secret,'+447400123457') is distinct from application then
        raise exception 'Correction returned a different application';
    end if;
    if public.submit_private_registration_correction(correction.secret,'+447400123459') is distinct from application then
        raise exception 'Retry did not return original receipt';
    end if;
    reset role;

    select * into strict corrected from public.club_registration_submissions where id=application;
    if (select to_jsonb(image) from public.club_registration_signature_images image where submission_id=application)
       is distinct from signature then
        raise exception 'Drawn signature evidence changed';
    end if;
    if corrected.review_state is not null
        or corrected.public_intake_details is distinct from jsonb_set(original.public_intake_details,'{emergencyPrimary,phone}','"+447400123457"')
        or to_jsonb(corrected)-array['public_intake_details','review_state','review_reason','reviewed_at','reviewed_by','updated_at']
        is distinct from to_jsonb(original)-array['public_intake_details','review_state','review_reason','reviewed_at','reviewed_by','updated_at']
        or exists(select from public.club_registration_submissions where link_id=correction.link_id)
        or (select count(*) from public.club_registration_outcome_events where submission_id=application and outcome='resubmitted')<>1 then
        raise exception 'Correction changed other fields, created a duplicate or emitted extra events';
    end if;
end
$test$;
rollback;
