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
    challenge jsonb;
    verified text;
    form jsonb;
    youth boolean := coalesce(current_setting('thq.correction_fixture',true)='youth',false);
    expiry timestamptz;
    details jsonb := '{
        "emergencyPrimary":{"name":"Synthetic Contact","relationship":"mother","phone":"+447400123456"},
        "medical":{"choice":"none"},
        "media":{"website":false,"social":false,"highlights":false,"livestream":false,"promotion":false},
        "playerAddress":{"country":"GB","postcode":"SW1A 1AA","line1":"1 Example Street","town":"London"},
        "guardianAddress":{"country":"GB","postcode":"SW1A 1AA","line1":"1 Example Street","town":"London"}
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
    insert into public.teams(organisation_id,name,age_group) values(scope.organisation_id,'Synthetic correction',case when youth then 'U15' else 'Adults' end) returning id into team;
    insert into public.club_seasons(organisation_id,name,season_label,end_date)
        values(scope.organisation_id,'Synthetic correction season',gen_random_uuid()::text,current_date+120) returning id into season;
    insert into public.club_team_seasons(organisation_id,team_id,season_id) values(scope.organisation_id,team,season);
    perform set_config('request.jwt.claim.sub',staff::text,true);
    select * into strict issued from public.issue_club_registration_with_eligibility(scope.organisation_id,team,
        season,scope.declaration_id,now()+interval '7 days',null,false,case when youth then 'youth' else 'adult' end,null,null,null);

    perform set_config('request.jwt.claim.sub','',true);
    set local role anon;
    application:=public.submit_public_registration_with_participant_sex('prefer_not_to_say',issued.secret,gen_random_uuid(),scope.declaration_id,
        'Synthetic','Applicant',case when youth then (current_date-interval '14 years')::date else date '1985-12-27' end,
        'Synthetic Applicant','correction-parent@example.invalid','+447400123458',
        case when youth then 'parent' else 'self' end,'Synthetic Applicant',true,false,false,false,'email',null,details);
    reset role;
    select * into strict original from public.club_registration_submissions where id=application;
    insert into public.club_registration_signature_images
        (submission_id,declaration_id,declaration_version,declaration_text,method,signature_name,signatory_role,accepted_at,image_png)
    select application,id,version,declaration_text,'draw',original.signature_name,original.relationship_type,original.submitted_at,
        decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg==','base64')
    from public.club_registration_declarations where id=scope.declaration_id;
    select to_jsonb(image) into strict signature
    from public.club_registration_signature_images image where submission_id=application;

    perform set_config('request.jwt.claim.sub',staff::text,true);
    begin
        perform public.issue_accountless_registration_correction(gen_random_uuid(),application,'Cross club',null,array['surname']);
        raise exception 'Wrong club could issue correction';
    exception when insufficient_privilege then null;
    end;
    perform public.record_club_registration_review(scope.organisation_id,application,'correction_requested','Internal review');
    select * into strict correction from public.issue_accountless_registration_correction(
        scope.organisation_id,application,'Update your surname and emergency telephone.','Confidential fixture note',
        array['surname','emergencyPhone'],24);
    if public.get_registration_context_with_category(correction.secret)->>'accountlessCorrection' is distinct from 'true' then
        raise exception 'Open context did not identify the accountless flow';
    end if;
    if has_function_privilege('anon','public.issue_accountless_correction_code(text,text)','execute') then
        raise exception 'Anonymous users can issue and read codes directly';
    end if;
    if public.issue_accountless_correction_code(correction.secret,'not-the-applicant@example.invalid') is not null then
        raise exception 'Delivery to another destination was allowed';
    end if;
    challenge:=public.issue_accountless_correction_code(correction.secret,'correction-parent@example.invalid');
    if challenge->>'destination' is distinct from 'correction-parent@example.invalid'
       or public.issue_accountless_correction_code(correction.secret,'correction-parent@example.invalid') is not null then
        raise exception 'Wrong destination or cooldown failure';
    end if;
    update public.club_registration_private_corrections set code_expires=now()-interval '1 second'
    where link_id=correction.link_id;
    if public.confirm_accountless_correction_code(correction.secret,challenge->>'code') is not null then
        raise exception 'Expired verification code accepted';
    end if;
    update public.club_registration_private_corrections set code_expires=now()+interval '1 minute'
    where link_id=correction.link_id;

    perform set_config('request.jwt.claim.sub','',true);
    set local role anon;
    if public.read_accountless_registration_correction(correction.secret,repeat('c',64)) is not null
       or public.confirm_accountless_correction_code(correction.secret,
          case when challenge->>'code'='123456' then '654321' else '123456' end) is not null then
        raise exception 'Forwarded link or invalid code exposed application';
    end if;
    verified:=public.confirm_accountless_correction_code(correction.secret,challenge->>'code');
    if verified is null or public.confirm_accountless_correction_code(correction.secret,challenge->>'code') is not null then
        raise exception 'Verification failed or code could be reused';
    end if;
    form:=public.read_accountless_registration_correction(correction.secret,verified);
    if form->>'reason' is distinct from 'Update your surname and emergency telephone.'
       or form #>> '{values,emergencyPhone}' is distinct from '+447400123456'
       or form::text like '%Confidential%' then raise exception 'Wrong prefill or disclosure'; end if;
    reset role;
    insert into public.club_registration_correction_security(organisation_id,require_email_otp)
    values(scope.organisation_id,false) on conflict(organisation_id) do update set require_email_otp=false;
    select expires_at into strict expiry from public.club_registration_links where id=correction.link_id;
    if expiry is distinct from now()+interval '24 hours' then raise exception 'Staff-selected expiry was not preserved'; end if;
    update public.club_registration_links set expires_at=now()-interval '1 second' where id=correction.link_id;
    if public.read_accountless_registration_correction(correction.secret,null) is not null then
        raise exception 'Expired link exposed a correction';
    end if;
    update public.club_registration_links set expires_at=expiry,revoked_at=now() where id=correction.link_id;
    if public.read_accountless_registration_correction(correction.secret,null) is not null then
        raise exception 'Revoked link exposed a correction';
    end if;
    update public.club_registration_links set revoked_at=null where id=correction.link_id;

    set local role anon;
    if public.read_accountless_registration_correction(repeat('f',64),null) is not null then
        raise exception 'Invalid link exposed a correction';
    end if;
    form:=public.read_accountless_registration_correction(correction.secret,null);
    if form->>'reason' is distinct from 'Update your surname and emergency telephone.'
       or form#>>'{values,surname}' is distinct from 'Applicant'
       or form#>>'{values,dateOfBirth}' is not null or form#>>'{values,emergencyPhone}' is not null
       or form::text like '%Confidential%' or form::text like '%example.invalid%' or form::text like '%Example Street%' then
        raise exception 'Bearer link did not minimise disclosure';
    end if;
    if public.accountless_correction_contact(correction.secret) is not null then
        raise exception 'Inactive verification exposed the original destination';
    end if;
    for attempt in 1..28 loop
        if public.read_accountless_registration_correction(correction.secret,null) is null then
            raise exception 'Rate limit unexpectedly reached';
        end if;
    end loop;
    if public.read_accountless_registration_correction(correction.secret,null) is not null then
        raise exception 'Rate limit did not take effect';
    end if;
    begin
        perform public.submit_accountless_registration_correction(correction.secret,null,
            '{"surname":"Corrected","emergencyPhone":"+447400123457","applicant_email":"other@example.invalid"}',
            'Synthetic Signatory',true,null);
        raise exception 'Overposting succeeded';
    exception when invalid_parameter_value then null;
    end;
    if public.submit_accountless_registration_correction(correction.secret,null,
        '{"surname":"Corrected","emergencyPhone":"+447400123457"}','Synthetic Signatory',true,null)
       is distinct from application
       or public.submit_accountless_registration_correction(correction.secret,null,
        '{"surname":"Replay","emergencyPhone":"+447400123459"}','Synthetic Signatory',true,null)
       is distinct from application then
        raise exception 'Reference changed on submit or retry';
    end if;
    if public.read_accountless_registration_correction(correction.secret,null) is not null then
        raise exception 'Completed request still exposes private data';
    end if;
    reset role;

    select * into strict corrected from public.club_registration_submissions where id=application;
    if corrected.player_last_name<>'Corrected' or corrected.review_state is not null
        or corrected.public_intake_details is distinct from jsonb_set(original.public_intake_details,'{emergencyPrimary,phone}','"+447400123457"')
        or corrected.signature_name is distinct from original.signature_name
        or corrected.guardian_user_id is distinct from original.guardian_user_id
        or corrected.age_policy_snapshot is distinct from original.age_policy_snapshot
        or (select to_jsonb(image) from public.club_registration_signature_images image where submission_id=application) is distinct from signature
        or not exists(select from public.club_registration_private_corrections where link_id=correction.link_id
            and correction_evidence->>'signatureName'='Synthetic Signatory'
            and correction_evidence->>'accessMethod'='private_link'
            and correction_evidence #>> '{before,surname}'='Applicant'
            and correction_evidence #>> '{after,surname}'='Corrected')
        or exists(select from public.club_registration_submissions where link_id=correction.link_id)
        or (select count(*) from public.club_registration_outcome_events where submission_id=application and outcome='resubmitted')<>1 then
        raise exception 'Evidence or correction data changed unexpectedly';
    end if;
end
$test$;
rollback;
