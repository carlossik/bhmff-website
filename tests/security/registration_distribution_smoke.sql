-- Executed inside a rollback-only synthetic Academy fixture transaction.
do $$
declare
    source public.club_registration_links;
    actor uuid;
    source_id uuid;
    individual_id uuid;
    approved_link record;
    prepared jsonb;
    child uuid;
    child_secret text;
    enrollment uuid;
    member uuid;
    age_case record;
    test_link uuid;
    test_submission uuid;
    positive_veterans uuid;
    pending_before integer;
    request_id uuid:=gen_random_uuid();
    scope uuid;
begin
    select l.* into strict source from public.club_registration_links l
    join public.organisations o on o.id=l.organisation_id and o.name='Synthetic Academy FC'
    where l.registration_mode='adult' and l.invite_email is null limit 1;
    scope:=source.organisation_id;
    update public.teams set age_group='Adult' where id=source.team_id;
    update public.club_registration_pilot set organisation_id=scope,enabled=true;
    select user_id into strict actor from public.organisation_memberships
      where organisation_id=scope and active and role='super_admin' limit 1;
    perform set_config('request.jwt.claim.sub',actor::text,true);
    perform set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
    select link_id into strict source_id from public.issue_club_registration_with_eligibility(scope,source.team_id,source.season_id,
        source.declaration_id,now()+interval '2 hours',null,false,'adult',null,null,null);
    prepared:=public.prepare_registration_distribution(scope,source_id,null,'email','new-contact@example.invalid',true,request_id,false);
    child:=(prepared->>'linkId')::uuid;
    child_secret:=prepared->>'secret';
    if child=source_id or not exists(select from public.list_registration_link_management(scope)
      where id=child and recipient='new-contact@example.invalid' and not distributable) then
        raise exception 'Recipient-specific reusable link missing';
    end if;
    if (public.get_registration_context_with_category(prepared->>'secret')->>'registrationMode') is distinct from 'adult' then
        raise exception 'Distributed registration context failed';
    end if;
    begin
        perform public.prepare_registration_distribution(scope,source_id,null,'email','new-contact@example.invalid',true,request_id,false);
        raise exception 'Duplicate distribution recorded';
    exception when unique_violation then null;
    end;
    begin
        perform public.prepare_registration_distribution(scope,source_id,null,'whatsapp','0241234567',true,gen_random_uuid(),false);
        raise exception 'Ambiguous phone accepted';
    exception when invalid_parameter_value then null;
    end;
    begin
        perform public.prepare_registration_distribution(gen_random_uuid(),source_id,null,'whatsapp','+233241234567',true,gen_random_uuid(),false);
        raise exception 'Cross-tenant distribution accepted';
    exception when insufficient_privilege then null;
    end;
    if exists(select from public.list_registration_distributions(gen_random_uuid(),source_id)) then
        raise exception 'Cross-tenant history exposed';
    end if;
    select * into strict approved_link from public.issue_club_registration_with_eligibility(scope,source.team_id,source.season_id,
        source.declaration_id,now()+interval '2 hours','individual@example.invalid',false,'adult',null,null,null);
    individual_id:=approved_link.link_id;
    begin
        perform public.prepare_registration_distribution(scope,individual_id,approved_link.secret,'email','different@example.invalid',true,gen_random_uuid(),false);
        raise exception 'Individual email constraint bypassed';
    exception when invalid_parameter_value then null;
    end;
    prepared:=public.prepare_registration_distribution(scope,individual_id,approved_link.secret,'sms','+2348021234567',true,gen_random_uuid(),false);
    if (prepared->>'linkId')::uuid<>individual_id or prepared->>'individual'<>'true' then
        raise exception 'Individual link binding changed';
    end if;
    insert into public.communication_settings(organisation_id,email_enabled) values(scope,true)
        on conflict(organisation_id) do update set email_enabled=true;
    pending_before:=public.count_pending_club_registrations(scope,source.team_id,source.season_id);
    insert into public.club_registration_submissions(link_id,request_id,applicant_email,player_first_name,player_last_name,
       date_of_birth,guardian_name,guardian_mobile,relationship_type,signature_name,email_consent,whatsapp_consent,publicity_permission,public_intake_details)
    values(child,gen_random_uuid(),'new-contact@example.invalid','Synthetic','Distribution',null,
       'Synthetic Distribution','+233241234567','self','Synthetic Distribution',false,false,false,'{}'::jsonb)
    returning id into enrollment;
    if not exists(select from public.registration_review_email_outbox where submission_id=enrollment and recipient_id=actor)
        or not exists(select from public.claim_registration_review_emails(enrollment) where recipient_id=actor)
        or exists(select from public.claim_registration_review_emails(enrollment)) then
        raise exception 'Staff alert did not queue or was claimable twice';
    end if;
    perform public.finish_registration_review_email(enrollment,actor);
    if public.registration_review_requires_dob(scope,enrollment) is distinct from false
       or public.registration_review_requires_dob(gen_random_uuid(),enrollment) is not null
       or public.count_pending_club_registrations(scope,source.team_id,source.season_id)<>pending_before+1 then
        raise exception 'Adult application readiness or staff scope does not match';
    end if;
    begin
        perform public.approve_staff_reviewed_registration(scope,enrollment,null,'new',null,false);
        raise exception 'Adult application approved without staff confirmation';
    exception when insufficient_privilege then null;
    end;
    member:=public.approve_staff_reviewed_registration(scope,enrollment,null,'new',null,true);
    if not exists(select from public.club_squad_members sm join public.club_players p on p.id=sm.player_id
        where sm.id=member and sm.organisation_id=scope and sm.team_id=source.team_id and sm.season_id=source.season_id
          and p.organisation_id=scope and p.squad_age_classification='adult'
          and not exists(select from public.club_calendar_guardians g where g.player_id=p.id))
        or public.count_pending_club_registrations(scope,source.team_id,source.season_id)<>pending_before
        or public.approve_staff_reviewed_registration(scope,enrollment,null,'new',null,true) is distinct from member then
        raise exception 'Adult approval did not create one correct Squad membership';
    end if;
    for age_case in select * from (values ('youth',null::integer,null::date),('adult',35,null::date),
        ('adult',35,(current_date-interval '30 years')::date)) c(mode,min_age,birth_date)
    loop
        select link_id into test_link from public.issue_club_registration_with_eligibility(scope,source.team_id,source.season_id,
            source.declaration_id,now()+interval '2 hours',null,false,age_case.mode,age_case.min_age,null,
            case when age_case.min_age is not null then current_date end);
        insert into public.club_registration_submissions(link_id,request_id,applicant_email,player_first_name,player_last_name,
            date_of_birth,guardian_name,guardian_mobile,relationship_type,signature_name,email_consent,whatsapp_consent,publicity_permission,public_intake_details)
        values(test_link,gen_random_uuid(),'age-check@example.invalid','Synthetic','Eligibility',age_case.birth_date,
            'Synthetic Eligibility','+233241234567',case when age_case.mode='youth' then 'father' else 'self' end,
            'Synthetic Eligibility',false,false,false,'{}'::jsonb) returning id into test_submission;
        if public.registration_review_requires_dob(scope,test_submission) is distinct from true then
            raise exception 'Required date of birth flag missing';
        end if;
        begin
            perform public.approve_staff_reviewed_registration(scope,test_submission,null,'new',null,true);
            raise exception 'A restricted-age application incorrectly passed approval';
        exception when invalid_parameter_value then null;
        end;
    end loop;
    update public.club_registration_submissions set date_of_birth=(current_date-interval '40 years')::date
    where id=test_submission;
    positive_veterans:=public.approve_staff_reviewed_registration(scope,test_submission,null,'new',null,true);
    if positive_veterans is null then raise exception 'An eligible veterans application was not enrolled'; end if;
    perform public.revoke_club_registration_link(scope,source_id);
    if public.get_registration_context_with_category(child_secret) is not null
       or not exists(select from public.club_registration_links where id=child and revoked_at is not null)
       or not exists(select from public.club_registration_submissions where id=enrollment and link_id=child)
       or not exists(select from public.list_registration_distributions(scope,source_id) where recipient='new-contact@example.invalid') then
        raise exception 'Revocation failed to preserve history or terminate access';
    end if;
    if not exists(select from public.list_registration_link_management(scope) where id=source_id and revoked_at is not null) then
        raise exception 'Revoked link disappeared from audit history';
    end if;
end;
$$;
