-- Run with migration 117 on the synthetic Academy database, inside a rollback transaction.
do $test$
declare
    scope public.club_registration_links%rowtype;
    staff uuid;
    issued record;
    receipt uuid;
    replay uuid;
    member uuid;
    player uuid;
    request_id uuid:=gen_random_uuid();
    surname text:='Public signature '||left(request_id::text,8);
    mailbox text:='signature-'||left(request_id::text,8)||'@example.invalid';
    proof jsonb:='{"method":"draw","png":"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jlycAAAAASUVORK5CYII="}';
    details jsonb:='{
        "emergencyPrimary":{"name":"Emergency Only","relationship":"Friend","phone":"+447400123456","email":"emergency@example.invalid"},
        "medical":{"choice":"none"},
        "media":{"website":false,"social":false,"highlights":false,"livestream":false,"promotion":false},
        "playerAddress":{"country":"GB","postcode":"SW1A 1AA","line1":"1 Example Street","town":"London"},
        "guardianAddress":{"country":"GB","postcode":"SW1A 1AA","line1":"1 Example Street","town":"London"}
    }';
begin
    select l.* into strict scope from public.club_registration_links l
    join public.club_registration_pilot p on p.organisation_id=l.organisation_id and p.enabled
    join public.organisations o on o.id=p.organisation_id and o.name ilike 'Synthetic %'
    where l.registration_mode='youth' limit 1;
    select m.user_id into strict staff from public.organisation_memberships m
    join public.profiles p on p.id=m.user_id and p.active
    where m.organisation_id=scope.organisation_id and m.active and m.role='super_admin' limit 1;
    perform set_config('request.jwt.claim.sub',staff::text,true);
    perform set_config('request.jwt.claims',jsonb_build_object('sub',staff,'role','authenticated')::text,true);
    select * into strict issued from public.issue_club_registration_with_eligibility(scope.organisation_id,scope.team_id,
        scope.season_id,scope.declaration_id,now()+interval '1 hour',null,false,'youth',null,null,null);
    perform set_config('request.jwt.claim.sub','',true);
    perform set_config('request.jwt.claims','{"role":"anon"}',true);
    set local role anon;
    receipt:=public.submit_public_registration_with_signature_image('prefer_not_to_say',issued.secret,request_id,scope.declaration_id,
        'Synthetic',surname,(current_date-interval '13 years')::date,'Synthetic Applicant',mailbox,
        '+447400123459','parent','Synthetic Applicant',true,true,false,false,'email',null,details,proof);
    replay:=public.submit_public_registration_with_signature_image('prefer_not_to_say',issued.secret,request_id,scope.declaration_id,
        'Synthetic',surname,(current_date-interval '13 years')::date,'Synthetic Applicant',mailbox,
        '+447400123459','parent','Synthetic Applicant',true,true,false,false,'email',null,details,proof);
    reset role;
    if receipt is distinct from replay or
       (select count(*) from public.club_registration_outcome_events where submission_id=receipt and outcome='submitted')<>1 or
       (select count(*) from public.admin_notifications where recipient_id=staff and target_id=receipt and kind='registrations.submitted')<>1 or
       not exists(select from public.club_registration_signature_images where submission_id=receipt and method='draw') or
       exists(select from public.club_registration_outcome_deliveries d join public.club_registration_outcome_events e on e.id=d.event_id where e.submission_id=receipt)
    then raise exception 'Expected one held acknowledgement, one staff notice and preserved signature'; end if;

    perform set_config('request.jwt.claim.sub',staff::text,true);
    perform set_config('request.jwt.claims',jsonb_build_object('sub',staff,'role','authenticated')::text,true);
    begin
        perform public.approve_club_registration(scope.organisation_id,receipt,null);
        raise exception 'Signed public application bypassed authority review';
    exception when insufficient_privilege then null;
    end;
    begin
        perform public.approve_staff_reviewed_registration(gen_random_uuid(),receipt,null,'new',null,true);
        raise exception 'Another tenant could approve the signed application';
    exception when insufficient_privilege then null;
    end;

    member:=public.approve_staff_reviewed_registration(scope.organisation_id,receipt,null,'new',null,true);
    select player_id into strict player from public.club_squad_members where id=member and organisation_id=scope.organisation_id;
    if not exists(select from public.club_registration_submissions where id=receipt and member_id=member
        and public_email_verified_at is null and public_authority_reviewed_by=staff)
       or not exists(select from public.club_calendar_guardians g join public.communication_contacts c on c.id=g.contact_id
          where g.player_id=player and g.staff_reviewed_registration and not c.operational_email_enabled)
       or not exists(select from public.club_registration_signature_images where submission_id=receipt and method='draw')
    then raise exception 'Staff approval did not preserve unverified status, guardian safeguards or signature'; end if;
end
$test$;
