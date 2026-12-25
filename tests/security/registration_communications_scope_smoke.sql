-- Run after migrations 065 and 066 in the disposable synthetic Academy database.
do $test$
declare
    source public.club_registration_links;
    actor uuid;
    reusable record;
    individual record;
    correction record;
    applicant uuid;
begin
    select l.* into strict source from public.club_registration_links l
    join public.organisations o on o.id=l.organisation_id and o.name='Synthetic Academy FC'
    where l.invite_email is null limit 1;
    update public.club_registration_pilot set organisation_id=source.organisation_id,enabled=true;
    select user_id into strict actor from public.organisation_memberships
    where organisation_id=source.organisation_id and active and role='super_admin' limit 1;
    perform set_config('request.jwt.claim.sub',actor::text,true);
    perform set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
    select * into strict reusable from public.issue_club_registration_with_eligibility(
        source.organisation_id,source.team_id,source.season_id,source.declaration_id,now()+interval '1 hour',null,false,'youth',null,null,null);
    select * into strict individual from public.issue_club_registration_with_eligibility(
        source.organisation_id,source.team_id,source.season_id,source.declaration_id,now()+interval '1 hour','bound@example.invalid',false,'youth',null,null,null);
    if public.validate_registration_communication(source.organisation_id,reusable.link_id,reusable.secret,'email','new@example.invalid') is null
       or public.validate_registration_communication(source.organisation_id,reusable.link_id,reusable.secret,'whatsapp','+233241234567') is null
       or public.validate_registration_communication(source.organisation_id,individual.link_id,individual.secret,'email','bound@example.invalid') is null
       or public.validate_registration_communication(source.organisation_id,individual.link_id,individual.secret,'email','wrong@example.invalid') is not null
       or public.validate_registration_communication(source.organisation_id,individual.link_id,individual.secret,'whatsapp','+233241234567') is not null
       or public.validate_registration_communication(source.organisation_id,individual.link_id,reusable.secret,'email','bound@example.invalid') is not null
       or public.validate_registration_communication(gen_random_uuid(),reusable.link_id,reusable.secret,'email','new@example.invalid') is not null then
        raise exception 'Registration communications capability guard failed';
    end if;
    insert into public.communication_contacts(organisation_id,team_id,subject_type,display_name,email,operational_email_enabled)
      values(source.organisation_id,source.team_id,'guardian','Synthetic Opt-out','optout@example.invalid',false);
    if public.validate_registration_communication(source.organisation_id,reusable.link_id,reusable.secret,'email','optout@example.invalid') is not null then
        raise exception 'Email opt-out was bypassed';
    end if;
    applicant:=public.submit_public_club_registration(reusable.secret,gen_random_uuid(),source.declaration_id,
        'Synthetic','Correction Invitation',(current_date-interval '14 years')::date,'Synthetic Guardian',
        'original@example.invalid','+233241234567','parent','Synthetic Guardian',true,true,true,false,'email',null,
        '{"emergencyPrimary":{"name":"Synthetic Contact","relationship":"Friend","phone":"+447400123456"},
          "medical":{"choice":"none"},"media":{"website":false,"social":false,"highlights":false,"livestream":false,"promotion":false},
          "playerAddress":{"country":"GB","postcode":"SW1A 1AA","line1":"1 Example Street","town":"London"},
          "guardianAddress":{"country":"GB","postcode":"SW1A 1AA","line1":"1 Example Street","town":"London"}}'::jsonb);
    perform public.record_club_registration_review(source.organisation_id,applicant,'correction_requested','Synthetic confidential staff note');
    select * into strict correction from public.issue_club_registration_correction(source.organisation_id,applicant);
    if public.validate_registration_communication(source.organisation_id,correction.link_id,correction.secret,'email','original@example.invalid',applicant) is null
        or public.validate_registration_communication(source.organisation_id,correction.link_id,correction.secret,'whatsapp','+233241234567',applicant) is null
        or public.validate_registration_communication(source.organisation_id,correction.link_id,correction.secret,'email','wrong@example.invalid',applicant) is not null
        or public.validate_registration_communication(source.organisation_id,correction.link_id,correction.secret,'whatsapp','+233241234568',applicant) is not null
        or public.validate_registration_communication(source.organisation_id,correction.link_id,correction.secret,'email','original@example.invalid',gen_random_uuid()) is not null
        or public.validate_registration_communication(source.organisation_id,correction.link_id,correction.secret,'email','original@example.invalid') is not null then
        raise exception 'Correction capability applicant binding failed';
    end if;
    begin
        perform public.reject_club_registration_with_outcome(source.organisation_id,applicant,'Synthetic confidential staff note',null);
        raise exception 'Rejection accepted without an applicant-facing reason';
    exception when invalid_parameter_value then null;
    end;
    perform public.reject_club_registration_with_outcome(source.organisation_id,applicant,'Synthetic confidential staff note','age');
    if (select count(*) from public.club_registration_outcome_events where submission_id=applicant)<>3
        or not exists(select from public.club_registration_outcome_events where submission_id=applicant and outcome='rejected'
            and applicant_reason like 'The applicant does not%' and applicant_reason not like '%confidential%')
        or public.validate_registration_communication(source.organisation_id,correction.link_id,correction.secret,'email','original@example.invalid',applicant) is not null then
        raise exception 'Outcome event or closed correction guard failed';
    end if;
    perform public.revoke_club_registration_link(source.organisation_id,reusable.link_id);
    if public.validate_registration_communication(source.organisation_id,reusable.link_id,reusable.secret,'email','new@example.invalid') is not null then
        raise exception 'Revoked link can still be sent';
    end if;
end
$test$;
