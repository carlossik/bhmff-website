-- Run against the disposable Academy fixture within a rollback transaction.
do $case$
declare
    scope public.club_registration_links%rowtype;
    staff uuid;
    team uuid;
    season uuid;
    issued record;
    underage uuid;
    eligible uuid;
    cutoff date := '2026-12-27';
    details jsonb := '{
        "emergencyPrimary":{"name":"Synthetic Contact","relationship":"spouse","phone":"+447400123456"},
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
    insert into public.teams(organisation_id,name,age_group) values(scope.organisation_id,'Synthetic age policy','Veterans') returning id into team;
    insert into public.club_seasons(organisation_id,name,season_label,end_date)
        values(scope.organisation_id,'Synthetic age season',gen_random_uuid()::text,current_date+120) returning id into season;
    insert into public.club_team_seasons(organisation_id,team_id,season_id) values(scope.organisation_id,team,season);
    perform set_config('request.jwt.claim.sub',staff::text,true);
    perform set_config('request.jwt.claims',jsonb_build_object('sub',staff,'role','authenticated')::text,true);
    select * into strict issued from public.issue_club_registration_with_eligibility(scope.organisation_id,team,
        season,scope.declaration_id,now()+interval '7 days',null,false,'adult',null,null,null);
    perform public.set_registration_team_age_policy(scope.organisation_id,team,35,null,cutoff);
    if public.registration_link_setup(scope.organisation_id,team)->>'minimumAge' is distinct from '35'
       or public.get_registration_context_with_category(issued.secret)->>'minimumAge' is distinct from '35'
       or public.get_registration_context_with_category(issued.secret)->>'ageCutoff' is distinct from '2026-12-27'
    then raise exception 'Saved age policy did not reach the existing URL'; end if;

    perform set_config('request.jwt.claim.sub','',true);
    perform set_config('request.jwt.claims','{"role":"anon"}',true);
    set local role anon;
    underage:=public.submit_public_registration_with_participant_sex('prefer_not_to_say',issued.secret,gen_random_uuid(),scope.declaration_id,
        'Synthetic','One day short','1991-12-28','Synthetic Applicant','underage-fixture@example.invalid','+447400123458',
        'self','Synthetic Applicant',true,false,false,false,'email',null,details);
    eligible:=public.submit_public_registration_with_participant_sex('prefer_not_to_say',issued.secret,gen_random_uuid(),scope.declaration_id,
        'Synthetic','Exactly eligible','1991-12-27','Synthetic Applicant','eligible-fixture@example.invalid','+447400123459',
        'self','Synthetic Applicant',true,false,false,false,'email',null,details);
    reset role;

    perform set_config('request.jwt.claim.sub',staff::text,true);
    perform set_config('request.jwt.claims',jsonb_build_object('sub',staff,'role','authenticated')::text,true);
    perform public.set_registration_team_age_policy(scope.organisation_id,team,36,null,cutoff);
    if public.get_registration_context_with_category(issued.secret)->>'minimumAge' is distinct from '36'
       or public.registration_review_age_policy(scope.organisation_id,eligible)->>'minimumAge' is distinct from '35'
       or public.registration_review_age_policy(gen_random_uuid(),eligible) is not null
    then raise exception 'Policy snapshot did not survive a future rule change or tenant boundary'; end if;
    begin
        perform public.approve_staff_reviewed_registration(scope.organisation_id,underage,null,'new',null,true);
        raise exception 'Underage application was approved';
    exception when invalid_parameter_value then
        if sqlerrm <> 'The player is outside the age range for this team.' then raise; end if;
    end;
    if exists(select from public.club_registration_submissions where id=underage and member_id is not null) then
        raise exception 'Denied approval left a membership';
    end if;
    if not exists(select from public.club_registration_submissions where id=eligible
        and public_intake_details#>>'{emergencyPrimary,relationship}'='spouse' and relationship_type='self') then
        raise exception 'Adult emergency relationship did not remain separate from authority';
    end if;
    if public.approve_staff_reviewed_registration(scope.organisation_id,eligible,null,'new',null,true) is null then
        raise exception 'Exactly eligible application could not be approved';
    end if;
end
$case$;
