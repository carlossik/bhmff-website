do $check$
<<fixture>>
declare
    template public.club_registration_links;
    issued record;
    submission uuid;
    correction uuid;
    enrolled uuid;
    parent uuid;
    second_contact uuid;
    job jsonb;
    actor uuid;
    latest_event uuid;
    event_count integer;
    adult_application uuid;
    comm_message uuid;
    comm_recipient uuid;
    photo_request uuid:=gen_random_uuid();
    photo_path text;
    review_details jsonb := '{
        "emergencyPrimary":{"name":"Emergency Only","relationship":"Friend","phone":"+447400123456","email":"emergency@example.invalid"},
        "medical":{"choice":"none"},
        "media":{"website":false,"social":false,"highlights":false,"livestream":false,"promotion":false},
        "playerAddress":{"country":"GB","postcode":"SW1A 1AA","line1":"1 Example Street","town":"London"},
        "guardianAddress":{"country":"GB","postcode":"SW1A 1AA","line1":"1 Example Street","town":"London"}}';
begin
    select l.* into strict template from public.club_registration_links l join public.organisations o on l.organisation_id=o.id
    where o.name='Synthetic Academy FC' and l.invite_email is null and l.registration_mode='adult' limit 1;
    update public.club_registration_pilot set organisation_id=template.organisation_id,enabled=true;
    insert into public.communication_settings(organisation_id,email_enabled,whatsapp_enabled)
        values(template.organisation_id,true,true) on conflict(organisation_id) do update set email_enabled=true,whatsapp_enabled=true;
    select user_id into strict actor from public.organisation_memberships
        where organisation_id=template.organisation_id and active and role='super_admin' limit 1;
    perform set_config('request.jwt.claim.sub',actor::text,true);
    perform set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
    select * into strict issued from public.issue_club_registration_with_eligibility(
        template.organisation_id,template.team_id,template.season_id,template.declaration_id,now()+interval '1 hour',null,false,'youth',null,null,null);
    submission:=public.submit_public_club_registration(issued.secret,gen_random_uuid(),template.declaration_id,
        'Synthetic','Outcome Child',(current_date-interval '14 years')::date,'Synthetic Parent',
        'outcome-parent@example.invalid','+447400123455','parent','Synthetic Parent',
        true,true,false,false,'email',null,review_details);
    if exists(select from public.registration_outcome_destinations(
        (select id from public.club_registration_outcome_events where submission_id=submission and outcome='submitted'),'email')) then
        raise exception 'Unverified applicant was eligible to receive an outcome';
    end if;
    update public.club_registration_submissions set public_email_verified_at=clock_timestamp() where id=submission;
    job:=public.claim_registration_outcome_delivery('email');
    if job->>'destination' is distinct from 'outcome-parent@example.invalid' or job->>'outcome' is distinct from 'submitted'
       or public.claim_registration_outcome_delivery('email') is not null then
        raise exception 'Claim, verified destination or idempotency failed';
    end if;
    if not public.finish_registration_outcome_delivery((job->>'id')::uuid,'blocked','Mock provider not configured')
       or not public.retry_blocked_registration_outcome(template.organisation_id,(job->>'id')::uuid)
       or public.claim_registration_outcome_delivery('email')->>'id' is distinct from job->>'id' then
        raise exception 'Safe pre-send retry did not keep the same delivery identity';
    end if;
    update public.club_registration_outcome_deliveries
        set claimed_at=clock_timestamp()-interval '16 minutes' where id=(job->>'id')::uuid;
    if public.reconcile_registration_outcome_claims('email')<>1
        or public.reconcile_registration_outcome_claims('email')<>0
        or not public.retry_blocked_registration_outcome(template.organisation_id,(job->>'id')::uuid)
        then raise exception 'Stale pre-dispatch recovery failed'; end if;
    perform public.claim_registration_outcome_delivery('email');
    if public.finish_leased_registration_outcome((job->>'id')::uuid,(job->>'claimed_at')::timestamptz,'blocked')
        then raise exception 'Superseded worker retained its lease'; end if;
    perform public.finish_registration_outcome_delivery((job->>'id')::uuid,'unconfirmed','Mock ambiguous transport failure');
    if public.retry_blocked_registration_outcome(template.organisation_id,(job->>'id')::uuid)
       or jsonb_array_length((select attempt_history from public.club_registration_outcome_deliveries where id=(job->>'id')::uuid))<>5 then
        raise exception 'Ambiguous retry or retry audit failed';
    end if;
    perform public.record_club_registration_review(template.organisation_id,submission,'correction_requested','First private staff note');
    perform public.record_club_registration_review(template.organisation_id,submission,'correction_requested','Second private staff note');
    select count(*) into event_count from public.club_registration_outcome_events where submission_id=submission and outcome='correction_requested';
    job:=public.claim_registration_outcome_delivery('email');
    if event_count<>2 or job->>'outcome' is distinct from 'correction_requested' then raise exception 'Repeated correction event was lost'; end if;
    correction:=public.prepare_registration_outcome_correction((job->>'id')::uuid,
        encode(extensions.digest(repeat('e',64),'sha256'),'hex'));
    if correction is null or not exists(select from public.club_registration_links where id=correction and corrects_submission_id=submission)
       or public.prepare_registration_outcome_correction((job->>'id')::uuid,repeat('0',64)) is not null then
        raise exception 'Scoped secure correction capability failed';
    end if;
    perform public.finish_registration_outcome_delivery((job->>'id')::uuid,'unconfirmed','Mock transport ambiguity');
    photo_path:=public.reserve_public_registration_photo(repeat('e',64),photo_request);
    if photo_path is null then raise exception 'Private photo reservation unavailable'; end if;
    insert into storage.objects(bucket_id,name) values('club-registration-photos',photo_path);
    parent:=public.submit_public_club_registration(repeat('e',64),photo_request,template.declaration_id,
        'Synthetic','Outcome Child',(current_date-interval '14 years')::date,'Synthetic Parent',
        'outcome-parent@example.invalid','+447400123455','parent','Synthetic Parent',
        true,true,false,false,'email',null,review_details||'{"includePhoto":true}'::jsonb);
    update public.club_registration_submissions set public_email_verified_at=clock_timestamp() where id=parent;
    if not exists(select from public.club_registration_outcome_events where submission_id=parent and outcome='resubmitted') then
        raise exception 'Resubmission event missing';
    end if;
    job:=public.claim_registration_outcome_delivery('email');
    if job->>'outcome' is distinct from 'resubmitted' then raise exception 'Resubmission not available for delivery'; end if;
    insert into public.communication_messages(organisation_id,source_type,source_id,body_template)
    values(template.organisation_id,'registration_outcome',parent,'Synthetic notification without a token') returning id into comm_message;
    insert into public.communication_recipients(message_id,organisation_id,recipient_name,email)
    values(comm_message,template.organisation_id,'Synthetic Parent','outcome-parent@example.invalid') returning id into comm_recipient;
    update public.club_registration_submissions set email_consent=false where id=parent;
    if public.finish_leased_registration_outcome((job->>'id')::uuid,(job->>'claimed_at')::timestamptz,'recorded',null,comm_message)
        then raise exception 'Changed recipient permission did not block dispatch'; end if;
    update public.club_registration_submissions set email_consent=true where id=parent;
    if not public.finish_leased_registration_outcome((job->>'id')::uuid,(job->>'claimed_at')::timestamptz,'recorded',null,comm_message)
       then raise exception 'Outcome could not attach its communications message'; end if;
    update public.club_registration_outcome_deliveries
        set claimed_at=clock_timestamp()-interval '16 minutes' where id=(job->>'id')::uuid;
    if public.reconcile_registration_outcome_claims('email')<>1
        or public.reconcile_registration_outcome_claims('email')<>0
        or public.retry_blocked_registration_outcome(template.organisation_id,(job->>'id')::uuid)
        then raise exception 'Uncertain provider attempt was not held'; end if;
    insert into public.communication_deliveries(organisation_id,message_id,recipient_id,channel,provider,status,provider_message_id)
    values(template.organisation_id,comm_message,comm_recipient,'email','resend','sent','synthetic-provider-id');

    if not exists(select from public.list_registration_outcome_deliveries(template.organisation_id,parent,null)
           where id=(job->>'id')::uuid and status='sent') then raise exception 'Provider acceptance missing from history'; end if;
    perform public.apply_resend_communication_event('synthetic-delivery-event','email.delivered','synthetic-provider-id',clock_timestamp(),null);
    if not exists(select from public.list_registration_outcome_deliveries(template.organisation_id,parent,null)
           where id=(job->>'id')::uuid and status='delivered') then raise exception 'Provider delivery missing from history'; end if;
    enrolled:=public.approve_staff_reviewed_registration(template.organisation_id,parent,null,'new',null,true);
    if not exists(select from public.club_squad_members where id=enrolled and team_id=template.team_id and season_id=template.season_id) then
        raise exception 'Notification outcome blocked Squad enrolment';
    end if;
    if not exists(select from public.club_registration_submissions where id=parent and member_id=enrolled and
        club_registration_submissions.photo_path=fixture.photo_path) then
        raise exception 'Approved enrolment lost its private photograph association';
    end if;
    insert into public.communication_contacts(organisation_id,team_id,subject_type,display_name,email,phone_e164,
        operational_email_enabled,operational_whatsapp_enabled,squad_contact_preference)
    values(template.organisation_id,template.team_id,'guardian','Verified Additional Parent',
      'second@example.invalid','+447400123457',true,true,'none') returning id into second_contact;
    insert into public.club_calendar_guardians(contact_id,player_id,verified_by,email,whatsapp_phone,squad_relationship_type)
    select second_contact,m.player_id,actor,'second@example.invalid','+447400123457','parent'
    from public.club_squad_members m where m.id=enrolled;
    select id into strict latest_event from public.club_registration_outcome_events where submission_id=parent and outcome='enrolled';
    if not exists(select from public.registration_outcome_destinations(latest_event,'email') where destination='second@example.invalid')
       or not exists(select from public.registration_outcome_destinations(latest_event,'whatsapp') where destination='+447400123457')
       or exists(select from public.registration_outcome_destinations(latest_event,'email') where destination='emergency@example.invalid')
       or exists(select from public.list_registration_outcome_deliveries(gen_random_uuid(),parent,null)) then
        raise exception 'Additional guardian, emergency contact or tenant boundary failed';
    end if;
    update public.communication_contacts set operational_whatsapp_enabled=false where id=second_contact;
    if exists(select from public.registration_outcome_destinations(latest_event,'whatsapp') where destination='+447400123457') then
        raise exception 'WhatsApp opt-out was ignored';
    end if;

    select * into strict issued from public.issue_club_registration_with_eligibility(
        template.organisation_id,template.team_id,template.season_id,template.declaration_id,now()+interval '1 hour',null,false,'adult',null,null,null);
    adult_application:=public.submit_public_club_registration(issued.secret,gen_random_uuid(),template.declaration_id,
        'Synthetic','Adult Outcome',(current_date-interval '40 years')::date,'Synthetic Adult',
        'adult-outcome@example.invalid','+447400123459','self','Synthetic Adult',true,false,false,false,'email',null,review_details);
    update public.club_registration_submissions set public_email_verified_at=clock_timestamp() where id=adult_application;
    select id into strict latest_event from public.club_registration_outcome_events where submission_id=adult_application and outcome='submitted';
    if exists(select from public.registration_outcome_destinations(latest_event,'email')) then
        raise exception 'Verified adult email bypassed missing consent';
    end if;
    update public.club_registration_submissions set email_consent=true where id=adult_application;
    if not exists(select from public.registration_outcome_destinations(latest_event,'email') where destination='adult-outcome@example.invalid') then
        raise exception 'Verified adult applicant did not resolve to their own email';
    end if;
end
$check$;
