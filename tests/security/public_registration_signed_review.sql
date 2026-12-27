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
    sibling uuid;
    sibling_member uuid;
    guardian_contact uuid;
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
    update public.club_registration_links set revoked_at=now()
    where organisation_id=scope.organisation_id and team_id=scope.team_id and season_id=scope.season_id
      and invite_email is null and corrects_submission_id is null and revoked_at is null;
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
    select guardian_contact_id into strict guardian_contact from public.club_registration_manual_reviews where submission_id=receipt;
    perform set_config('request.jwt.claim.sub','',true);
    perform set_config('request.jwt.claims','{"role":"anon"}',true);
    set local role anon;
    sibling:=public.submit_public_registration_with_signature_image('prefer_not_to_say',issued.secret,gen_random_uuid(),scope.declaration_id,
        'Sibling',surname,(current_date-interval '13 years')::date,'Synthetic Applicant',mailbox,
        '+447400123459','parent','Synthetic Applicant',true,true,false,false,'email',null,details,proof);
    reset role;
    perform set_config('request.jwt.claim.sub',staff::text,true);
    perform set_config('request.jwt.claims',jsonb_build_object('sub',staff,'role','authenticated')::text,true);
    begin
        perform public.approve_staff_reviewed_registration(scope.organisation_id,sibling,guardian_contact,'update',null,true);
        raise exception 'Shared guardian could be updated without a review reason';
    exception when invalid_parameter_value then null;
    end;
    sibling_member:=public.approve_staff_reviewed_registration(scope.organisation_id,sibling,guardian_contact,
        'retain','Synthetic staff independently confirmed this is the same guardian',true);
    if (select count(*) from public.communication_contacts where organisation_id=scope.organisation_id
        and lower(email)=mailbox)<>1
       or not exists(select from public.club_squad_members s join public.club_calendar_guardians g on g.player_id=s.player_id
          where s.id=sibling_member and s.player_id<>player and g.contact_id=guardian_contact
            and g.squad_relationship_type='parent' and g.revoked_at is null)
       or not exists(select from public.communication_contacts c where c.id=guardian_contact and lower(c.email)=mailbox
          and c.phone_e164='+447400123459' and c.squad_contact_preference='email' and not c.operational_email_enabled)
    then raise exception 'Sibling approval duplicated or changed shared guardian details'; end if;
end
$test$;
