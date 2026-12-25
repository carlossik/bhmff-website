-- Run after migration 064 against the disposable synthetic Academy database.
do $test$
declare
    source public.club_registration_links;
    issued record;
    actor uuid;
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
end
$test$;
