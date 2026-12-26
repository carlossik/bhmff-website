-- Run within a transaction on the disposable Academy registration database.
do $check$
declare
    scope public.club_registration_links%rowtype;
    actor uuid;
    issued record;
    request_id uuid:=gen_random_uuid();
    recovery_request uuid:=gen_random_uuid();
    address text:='draft-'||request_id::text||'@example.invalid';
    recover_address text:='recovery-'||recovery_request::text||'@example.invalid';
    stale_address text:='changed-'||recovery_request::text||'@example.invalid';
    challenge jsonb;
    receipt uuid;
    recovery_receipt uuid;
    outcome_id uuid;
    address_details jsonb:='{"country":"GB","postcode":"SW1A 1AA","line1":"1 Example Street","town":"London"}';
    details jsonb;
begin
    select l.* into strict scope from public.club_registration_links l
    join public.club_registration_pilot p on p.organisation_id=l.organisation_id and p.enabled
    order by l.created_at desc limit 1;
    select m.user_id into strict actor from public.organisation_memberships m
    join public.profiles p on p.id=m.user_id and p.active
    where m.organisation_id=scope.organisation_id and m.active and m.role='super_admin' limit 1;
    perform set_config('request.jwt.claim.sub',actor::text,true);
    perform set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
    select * into strict issued from public.issue_club_registration_with_eligibility(
        scope.organisation_id,scope.team_id,scope.season_id,scope.declaration_id,now()+interval '1 hour',null,false,'youth',null,null,null);
    perform set_config('request.jwt.claim.sub','',true);
    perform set_config('request.jwt.claims','{"role":"anon"}',true);
    if has_function_privilege('anon','public.issue_registration_mailbox_code(text,uuid,uuid,text)','EXECUTE')
       or has_table_privilege('authenticated','public.club_registration_draft_email_challenges','SELECT') then
        raise exception 'Direct access to mailbox secrets is possible';
    end if;
    challenge:=public.issue_registration_mailbox_code(issued.secret,request_id,null,address);
    if challenge is null then raise exception 'Draft challenge was not issued'; end if;
    if public.confirm_registration_mailbox_code(issued.secret,gen_random_uuid(),null,address,challenge->>'code')
       or public.confirm_registration_mailbox_code(issued.secret,request_id,null,recover_address,challenge->>'code')
       or public.confirm_registration_mailbox_code(repeat('0',64),request_id,null,address,challenge->>'code') then
        raise exception 'A challenge could cross its request, mailbox or link';
    end if;
    update public.club_registration_draft_email_challenges set expires_at=now()-interval '1 minute',issued_at=now()-interval '31 minutes'
        where id=(challenge->>'id')::uuid;
    if public.confirm_registration_mailbox_code(issued.secret,request_id,null,address,challenge->>'code') then
        raise exception 'Expired code accepted';
    end if;
    challenge:=public.issue_registration_mailbox_code(issued.secret,request_id,null,address);
    if challenge is null or not public.confirm_registration_mailbox_code(issued.secret,request_id,null,upper(address),challenge->>'code')
       or public.confirm_registration_mailbox_code(issued.secret,request_id,null,address,challenge->>'code') then
        raise exception 'Draft confirmation or replay protection failed';
    end if;
    details:=jsonb_build_object(
      'emergencyPrimary','{"name":"Emergency Fixture","relationship":"Friend","phone":"+447400123456"}'::jsonb,
      'medical','{"choice":"none"}'::jsonb,
      'media','{"website":false,"social":false,"highlights":false,"livestream":false,"promotion":false}'::jsonb,
      'playerAddress',address_details,'guardianAddress',address_details);
    receipt:=public.submit_public_club_registration(issued.secret,request_id,scope.declaration_id,
        'Synthetic','Verified '||left(request_id::text,8),(current_date-interval '13 years')::date,
        'Synthetic Guardian',address,'+447400123451','parent','Synthetic Guardian',
        true,true,false,false,'email',null,details);
    if not public.registration_receipt_mailbox_verified(issued.secret,request_id,receipt,address)
       or public.registration_receipt_mailbox_verified(issued.secret,recovery_request,receipt,address)
       or not exists(select from public.club_registration_submissions r where r.id=receipt and r.guardian_user_id is null
          and r.public_authority_reviewed_at is null and r.member_id is null) then
        raise exception 'Verification did not transfer to the application or conferred identity or authority';
    end if;
    select id into strict outcome_id from public.club_registration_outcome_events where submission_id=receipt and outcome='submitted';
    if not exists(select 1 from public.registration_outcome_destinations(outcome_id,'email') where destination=address) then
        raise exception 'Verified permitted destination is missing';
    end if;
    challenge:=public.issue_registration_mailbox_code(issued.secret,recovery_request,null,stale_address);
    if challenge is null or not public.confirm_registration_mailbox_code(issued.secret,recovery_request,null,stale_address,challenge->>'code') then
        raise exception 'Original draft address failed to verify';
    end if;
    recovery_receipt:=public.submit_public_club_registration(issued.secret,recovery_request,scope.declaration_id,
        'Synthetic','Recovery '||left(recovery_request::text,8),(current_date-interval '13 years')::date,
        'Synthetic Guardian',recover_address,'+447400123452','parent','Synthetic Guardian',
        true,true,false,false,'email',null,details);
    select id into strict outcome_id from public.club_registration_outcome_events where submission_id=recovery_receipt and outcome='submitted';
    if public.registration_receipt_mailbox_verified(issued.secret,recovery_request,recovery_receipt,recover_address)
       or exists(select 1 from public.registration_outcome_destinations(outcome_id,'email'))
       or public.issue_registration_mailbox_code(issued.secret,null,recovery_receipt,address) is not null then
        raise exception 'Unverified or incorrect mailbox was eligible';
    end if;
    challenge:=public.issue_registration_mailbox_code(issued.secret,null,recovery_receipt,recover_address);
    if challenge is null then raise exception 'Recovery challenge was not issued'; end if;
    if public.confirm_registration_mailbox_code(issued.secret,null,receipt,recover_address,challenge->>'code') then
        raise exception 'Recovery challenge was accepted for another receipt';
    end if;
    if not public.confirm_registration_mailbox_code(issued.secret,null,recovery_receipt,recover_address,challenge->>'code') then
        raise exception 'Recovery failed to confirm the original receipt';
    end if;
    if public.confirm_registration_mailbox_code(issued.secret,null,recovery_receipt,recover_address,challenge->>'code') then
        raise exception 'Recovery challenge could be replayed';
    end if;
    if not public.registration_receipt_mailbox_verified(issued.secret,recovery_request,recovery_receipt,recover_address) then
        raise exception 'Recovery did not persist on the receipt';
    end if;
end
$check$;
