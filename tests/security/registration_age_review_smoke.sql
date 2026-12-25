-- Run after migration 064 against the disposable synthetic Academy database.
do $test$
declare
    source public.club_registration_links;
    issued record;
    actor uuid;
    actor_email text;
    applicant uuid:=gen_random_uuid();
    verified_guardian uuid;
    sibling uuid;
    auto_link record;
    reusable record;
    review_link record;
    unspecified record;
    discrepant_link record;
    approved uuid;
    waiting uuid;
    submitted uuid;
    review jsonb;
    prepared jsonb;
    reused jsonb;
    policy jsonb;
    details jsonb := '{
      "emergencyPrimary":{"name":"Synthetic Contact","relationship":"Friend","phone":"+447400123456"},
      "medical":{"choice":"none"},"media":{"website":false,"social":false,"highlights":false,"livestream":false,"promotion":false},
      "playerAddress":{"country":"GB","postcode":"SW1A 1AA","line1":"1 Example Street","town":"London"}
    }';
begin
    select l.* into strict source from public.club_registration_links l
    join public.organisations o on o.id=l.organisation_id and o.name='Synthetic Academy FC'
    where l.registration_mode='adult' and l.invite_email is null limit 1;
    update public.club_registration_pilot set organisation_id=source.organisation_id,enabled=true;
    select user_id into strict actor from public.organisation_memberships
      where organisation_id=source.organisation_id and active and role='super_admin' limit 1;
    perform set_config('request.jwt.claim.sub',actor::text,true);
    perform set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);

    perform public.set_registration_team_age_policy(source.organisation_id,source.team_id,35,null,current_date);
    policy:=public.registration_link_setup(source.organisation_id,source.team_id);
    if policy->>'minimumAge' is distinct from '35' or policy->>'maximumAge' is not null then
        raise exception 'Minimum-only age policy was not preserved';
    end if;
    perform public.set_registration_team_age_policy(source.organisation_id,source.team_id,null,45,current_date);
    policy:=public.registration_link_setup(source.organisation_id,source.team_id);
    if policy->>'maximumAge' is distinct from '45' or policy->>'minimumAge' is not null then
        raise exception 'Maximum-only age policy was not preserved';
    end if;
    perform public.set_registration_team_age_policy(source.organisation_id,source.team_id,35,45,current_date);
    perform public.set_active_registration_declaration(source.organisation_id,source.declaration_id);
    policy:=public.registration_link_setup(source.organisation_id,source.team_id);
    if (policy->>'minimumAge')::integer is distinct from 35 or policy->>'mode' is distinct from 'adult'
       or public.registration_link_setup(gen_random_uuid(),source.team_id) is not null then
        raise exception 'Team policy was not inherited or leaked across clubs';
    end if;
    select * into strict issued from public.issue_configured_registration_link(
        source.organisation_id,source.team_id,source.season_id,now()+interval '2 hours','adult',null);
    submitted:=public.submit_public_club_registration(issued.secret,gen_random_uuid(),source.declaration_id,
        'Synthetic','Age Review',(current_date-interval '30 years')::date,'Synthetic Age Review',
        'age-review@example.invalid','+447400123456','self','Synthetic Age Review',true,false,false,false,'email',null,details);
    review:=public.registration_review_age_policy(source.organisation_id,submitted);
    if review->>'minimumAge' is distinct from '35'
       or exists(select from public.club_registration_submissions where id=submitted and member_id is not null) then
        raise exception 'Age-discrepant application was enrolled or review data was absent';
    end if;
    begin
        perform public.approve_staff_reviewed_registration(source.organisation_id,submitted,null,'new',null,true);
        raise exception 'Age-discrepant application was approved';
    exception when invalid_parameter_value then null;
    end;
    prepared:=public.prepare_registration_distribution(source.organisation_id,issued.link_id,null,'email',
        'invite@example.invalid',true,gen_random_uuid(),false);
    reused:=public.prepare_registration_distribution(source.organisation_id,issued.link_id,prepared->>'secret','whatsapp',
        '+233241234567',true,gen_random_uuid(),false);
    if reused->>'linkId' is distinct from prepared->>'linkId'
       or (select count(*) from public.list_registration_distribution_history(source.organisation_id,issued.link_id))<>2
       or exists(select from public.list_registration_distribution_history(gen_random_uuid(),issued.link_id)) then
        raise exception 'Invitation reuse or scoped history failed';
    end if;

    actor_email:='verified-guardian@example.invalid';
    insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data)
    values(applicant,actor_email,now(),'{"full_name":"Synthetic Verified Guardian"}'::jsonb);
    insert into public.club_players(organisation_id,first_name,last_name,squad_age_classification)
    values(source.organisation_id,'Synthetic','Verified Sibling','minor') returning id into sibling;
    insert into public.club_squad_members(organisation_id,season_id,team_id,player_id,registration_status,sign_on_fee_status)
    values(source.organisation_id,source.season_id,source.team_id,sibling,'registered','not_due');
    insert into public.communication_contacts(organisation_id,team_id,subject_type,display_name,email,phone_e164,
        operational_email_enabled,operational_whatsapp_enabled,operational_sms_enabled,squad_contact_preference)
    values(source.organisation_id,source.team_id,'guardian','Synthetic Verified Guardian',actor_email,'+447400123458',false,false,false,'none')
    returning id into verified_guardian;
    insert into public.club_calendar_guardians(contact_id,player_id,verified_by,email,whatsapp_phone,squad_relationship_type)
    values(verified_guardian,sibling,actor,actor_email,'+447400123458','parent');

    perform public.set_registration_team_age_policy(source.organisation_id,source.team_id,15,16,current_date);
    perform public.club_registration_approval_default(source.organisation_id,'review');
    select * into strict review_link from public.issue_configured_registration_link(
        source.organisation_id,source.team_id,source.season_id,now()+interval '2 hours','youth',actor_email,true);
    perform public.club_registration_approval_default(source.organisation_id,'verified_individual');
    select * into strict auto_link from public.issue_configured_registration_link(
        source.organisation_id,source.team_id,source.season_id,now()+interval '2 hours','youth',actor_email,true);
    select * into strict discrepant_link from public.issue_configured_registration_link(
        source.organisation_id,source.team_id,source.season_id,now()+interval '2 hours','youth',actor_email,true);
    select * into strict reusable from public.issue_configured_registration_link(
        source.organisation_id,source.team_id,source.season_id,now()+interval '2 hours','youth',null,true);
    select * into strict unspecified from public.issue_configured_registration_link(
        source.organisation_id,source.team_id,source.season_id,now()+interval '2 hours','youth',actor_email);
    if not exists(select from public.club_registration_links where id=auto_link.link_id and auto_register)
       or exists(select from public.club_registration_links where id in (review_link.link_id,reusable.link_id,unspecified.link_id) and auto_register) then
        raise exception 'Individual invitation policy, explicit opt-in or reusable link guard failed';
    end if;
    perform set_config('request.jwt.claim.sub',applicant::text,true);
    perform set_config('request.jwt.claims',jsonb_build_object('sub',applicant,'role','authenticated')::text,true);
    approved:=public.submit_club_registration(auto_link.secret,gen_random_uuid(),source.declaration_id,'Synthetic','Automatic',
        (current_date-interval '15 years')::date,'Synthetic Verified Guardian','+447400123458','parent','Synthetic Verified Guardian',
        true,false,false,false,'none',null);
    waiting:=public.submit_club_registration(discrepant_link.secret,gen_random_uuid(),source.declaration_id,'Synthetic','Discrepant',
        (current_date-interval '14 years')::date,'Synthetic Verified Guardian','+447400123458','parent','Synthetic Verified Guardian',
        true,false,false,false,'none',null);
    if not exists(select from public.club_registration_submissions r join public.club_squad_members m on m.id=r.member_id
         join public.club_calendar_guardians g on g.player_id=m.player_id and g.contact_id=verified_guardian
         where r.id=approved and m.team_id=source.team_id and m.season_id=source.season_id and m.organisation_id=source.organisation_id)
       or exists(select from public.club_registration_submissions where id=waiting and member_id is not null) then
        raise exception 'Verified individual enrolment or age discrepancy guard failed';
    end if;
    perform set_config('request.jwt.claim.sub',actor::text,true);
    perform set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
    begin
        perform public.approve_club_registration(source.organisation_id,waiting,verified_guardian);
        raise exception 'Age-discrepant individual application was approved';
    exception when invalid_parameter_value then null;
    end;
end
$test$;
