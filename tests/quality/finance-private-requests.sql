begin;
do $$
declare
    member public.club_squad_members%rowtype;
    staff uuid;
    guardian uuid;
    address text;
    contact uuid;
    method jsonb;
    category text;
    test_charge uuid;
    old_handle uuid;
    ref text;
    sid uuid:=gen_random_uuid();
    org uuid;
    charge uuid:=gen_random_uuid();
    issue uuid;
    route uuid;
    version uuid;
    j jsonb;
begin
    select m.* into strict member from public.club_squad_members m join public.club_players p on p.id=m.player_id
        join public.club_finance_access a on a.organisation_id=m.organisation_id and a.active and a.role='treasurer'
        join public.organisation_memberships f on f.organisation_id=a.organisation_id and f.user_id=a.user_id and f.active
        join public.organisations o on o.id=m.organisation_id and o.status='active' and o.currency='GBP'
        where m.active and p.active and m.team_id is not null and p.squad_age_classification is null limit 1;
    org:=member.organisation_id;
    select user_id into strict staff from public.club_finance_access where organisation_id=org and active and role='treasurer' limit 1;
    select id,email into strict guardian,address from auth.users where id<>staff and email_confirmed_at is not null
        and email is not null and deleted_at is null and banned_until is null limit 1;
    insert into public.communication_contacts(organisation_id,display_name,subject_type,email,operational_email_enabled,active)
    values(org,'Synthetic guardian','guardian',address,true,true) returning id into contact;
    insert into public.club_calendar_guardians(contact_id,player_id,email,verified_by,verified_at)
    values(contact,member.player_id,address,staff,now());
    insert into public.finance_verified_routes(organisation_id,provider,endpoint,currency,fixed_amount,evidence_id,verified_by,valid_until)
    values(org,'Test bank','https://bank.example/fixture','GBP',35,'test',staff,now()+interval '1 day') returning id into route;
    insert into public.finance_link_versions(organisation_id,route_id,label,expires_at,created_by)
    values(org,route,'Default',now()+interval '1 day',staff) returning id into version;
    insert into public.finance_link_events(organisation_id,version_id,decision,actor,reason)
    values(org,version,'approved',guardian,'fixture');
    perform set_config('request.jwt.claim.sub',staff::text,true);
    set local role authenticated;
    insert into public.club_player_charges(id,organisation_id,player_id,squad_member_id,season_id,team_id,amount_due,amount_paid,
        currency,charge_type,description,due_date,payment_status,metadata,created_by)
    values(charge,org,member.player_id,member.id,member.season_id,member.team_id,35,0,'GBP','custom','Synthetic',current_date,
        'due',jsonb_build_object('payment_request_id',charge),staff);
    j:=public.finance_request_preview(org,charge);
    issue:=(j->>'issue')::uuid;
    if issue is null or j->>'eligible' is distinct from '1' then raise exception 'Audience mismatch'; end if;
    if public.private_finance_request(issue) is not null then raise exception 'Forwarded link'; end if;
    perform public.finance_manual_methods(org,'save','{"kind":"cash","details":{"instructions":"Use reference"}}');
    if public.finance_issue_methods(issue)<>'[]'::jsonb or jsonb_array_length(public.finance_issue_methods(issue,org))<>1
        then raise exception 'Staff preview or unrelated payer scope incorrect'; end if;
    perform set_config('request.jwt.claim.sub',guardian::text,true);
    if public.finance_issue_methods(issue)->0->>'kind' is distinct from 'cash' then raise exception 'Missing private instructions'; end if;

    j:=public.private_finance_request(issue);
    if j->>'host' is distinct from 'bank.example' or (j->>'amount')::numeric<>35 then raise exception 'Missing guardian view'; end if;
    reset role;
    if (select amount_paid from public.club_player_charges where id=charge)<>0 then raise exception 'Credit on read'; end if;
    if current_setting('test.link_only',true)='on' then
        insert into public.club_finance_charge_types(organisation_id,code,name,canonical_type)
            select org,'fixture_'||c,c,c from unnest(array['monthly_fee','sign_on','matchday_sub']) c;
        set local role authenticated;
        perform set_config('request.jwt.claim.sub',staff::text,true);
        foreach category in array array['monthly_fee','sign_on','matchday_sub','custom'] loop
            test_charge:=gen_random_uuid();
            insert into public.club_player_charges(id,organisation_id,player_id,squad_member_id,season_id,team_id,amount_due,amount_paid,
                currency,charge_type,description,due_date,payment_status,metadata,created_by)
            values(test_charge,org,member.player_id,member.id,member.season_id,member.team_id,35,0,'GBP','custom',category,current_date,
                'due',jsonb_build_object('payment_request_id',test_charge,'collection_category',category),staff);
            j:=public.finance_request_preview(org,test_charge);
            if j->>'eligible' is distinct from '1' or j->>'title' is distinct from category or (j->>'amount')::numeric is distinct from 35
              or j->>'due' is distinct from current_date::text or coalesce(j->>'reference','') !~ '^THQ-[0-9A-F]{16}$'
              or j->>'pending' is distinct from 'false' or j->>'club' is null then raise exception 'Preview mismatch %',category; end if;
            perform set_config('request.jwt.claim.sub',guardian::text,true);
            if public.private_finance_request((j->>'issue')::uuid)->>'reference' is distinct from j->>'reference' then raise exception 'Wrong recipient preview'; end if;
            perform set_config('request.jwt.claim.sub',staff::text,true);
        end loop;
        perform public.finance_manual_methods(org,'save','{"kind":"link","enabled":false,"details":{"label":"Fees","provider":"Fixture","url":"https://pay.example/fees"}}');
        select x into strict method from jsonb_array_elements(public.finance_manual_methods(org)) x where x->>'kind'='link';
        for n in 1..4 loop
            perform set_config('request.jwt.claim.sub',guardian::text,true);
            if jsonb_array_length(public.finance_issue_methods(issue)) is distinct from (2-n%2) or
                (public.private_finance_request(issue)->>'amount')::numeric is distinct from 35 then raise exception 'Incorrect private scope %',n; end if;
            perform set_config('request.jwt.claim.sub',staff::text,true);
            if n<4 then
                select x into strict method from jsonb_array_elements(public.finance_manual_methods(org,'save',
                    method||jsonb_build_object('enabled',n%2=1))) x where x->>'kind'='link';
            end if;
        end loop;
        reset role;
        update public.club_calendar_guardians set revoked_at=now() where contact_id=contact;
        perform set_config('request.jwt.claim.sub',guardian::text,true);
        set local role authenticated;
        if public.finance_issue_methods(issue)<>'[]'::jsonb or public.private_finance_request(issue) is not null then raise exception 'Revoked access'; end if;
        reset role;
        if (select amount_paid from public.club_player_charges where id=charge)<>0 then raise exception 'Ledger changed'; end if;
        raise notice 'Verified four custom request categories, guardian visibility on enable/disable/re-enable, revocation and unchanged balance';
        return;
    end if;
    update public.club_player_charges set amount_paid=5,payment_status='part_paid' where id=charge;
    j:=public.private_finance_request(issue);
    if j->>'manual' is distinct from 'true' or (j->>'amount')::numeric<>30 then raise exception 'Unsafe partial'; end if;
    old_handle:=issue;
    ref:=j->>'reference';
    insert into auth.sessions(id,user_id,created_at) values(sid,staff,now());
    perform set_config('request.jwt.claims',jsonb_build_object('session_id',sid,'sub',staff)::text,true);
    perform set_config('request.jwt.claim.sub',staff::text,true);
    begin
        perform public.reissue_finance_request(org,charge,issue,version,30,'Fixed mismatch');
        raise exception 'Wrong fixed amount accepted';
    exception when raise_exception then if sqlerrm<>'Stale or ineligible payment request' then raise; end if; end;
    insert into public.finance_link_events(organisation_id,version_id,decision,actor,reason)
        values(org,version,'suspended',staff,'Changed account');
    insert into public.finance_verified_routes(organisation_id,provider,endpoint,currency,evidence_id,verified_by,valid_until)
        values(org,'New bank','https://replacement.example/fixture','GBP','test',staff,now()+interval '1 day') returning id into route;
    insert into public.finance_link_versions(organisation_id,route_id,label,expires_at,created_by)
        values(org,route,'Replacement',now()+interval '1 day',staff) returning id into version;
    insert into public.finance_link_events(organisation_id,version_id,decision,actor,reason)
        values(org,version,'approved',guardian,'fixture');
    set local role authenticated;
    begin
        perform public.reissue_finance_request(org,charge,issue,gen_random_uuid(),30,'Wrong destination');
        raise exception 'Substitution accepted';
    exception when raise_exception then if sqlerrm<>'Stale or ineligible payment request' then raise; end if; end;
    begin
        perform public.reissue_finance_request(org,charge,issue,version,35,'Old balance');
        raise exception 'Stale amount accepted';
    exception when raise_exception then if sqlerrm<>'Stale or ineligible payment request' then raise; end if; end;
    begin
        reset role;
        insert into public.club_manual_claims(organisation_id,charge_id,team_id,season_id,player_id,submitted_by,method,reference,amount,currency,received_on)
        values(org,charge,member.team_id,member.season_id,member.player_id,staff,'cash',gen_random_uuid()::text,10,'GBP',current_date);
        set local role authenticated;
        perform public.reissue_finance_request(org,charge,issue,version,30,'Claim pending');
        raise exception 'Ignored pending claim';
    exception when raise_exception then if sqlerrm<>'Stale or ineligible payment request' then raise; end if; end;
    begin
        perform public.reissue_finance_request(gen_random_uuid(),charge,issue,version,30,'Cross tenant');
        raise exception 'Other club accepted';
    exception when insufficient_privilege then null; end;
    begin
        perform 1 from public.finance_request_rotations;
        raise exception 'History table leaked';
    exception when insufficient_privilege then null; end;
    j:=public.reissue_finance_request(org,charge,issue,version,30,'Confirmed account change');
    issue:=(j->>'issue')::uuid;
    if issue is null or old_handle=issue or j->>'reference' is distinct from ref or
        j#>>'{history,0,actor}' is distinct from staff::text or j#>>'{history,0,reason}' is distinct from 'Confirmed account change'
        then raise exception 'Missing audit history'; end if;
    begin
        perform public.reissue_finance_request(org,charge,old_handle,version,30,'Retry');
        raise exception 'Replayed request accepted';
    exception when raise_exception then if sqlerrm<>'Stale or ineligible payment request' then raise; end if; end;
    perform set_config('request.jwt.claim.sub',guardian::text,true);
    if public.private_finance_request(old_handle) is not null or
        public.private_finance_request(issue)->>'host' is distinct from 'replacement.example' then raise exception 'Rotation failed'; end if;
    reset role;
    if (select amount_paid from public.club_player_charges where id=charge)<>5 then raise exception 'Balance changed'; end if;
    update public.club_calendar_guardians set revoked_at=now() where contact_id=contact;
    if public.private_finance_request(issue) is not null then raise exception 'Revoked guardian'; end if;
    update public.club_players set squad_age_classification='adult',email=address,squad_email_consent=true where id=member.player_id;
    if public.private_finance_request(issue) is not null then raise exception 'Identity substitution'; end if;
    perform set_config('request.jwt.claim.sub',staff::text,true);
    charge:=gen_random_uuid();
    insert into public.club_player_charges(id,organisation_id,player_id,squad_member_id,season_id,team_id,amount_due,amount_paid,
        currency,charge_type,description,due_date,payment_status,metadata,created_by)
    values(charge,org,member.player_id,member.id,member.season_id,member.team_id,30,0,'GBP','custom','Adult',current_date,
        'due',jsonb_build_object('payment_request_id',charge),staff);
    issue:=(public.finance_request_preview(org,charge)->>'issue')::uuid;
    perform set_config('request.jwt.claim.sub',guardian::text,true);
    if public.private_finance_request(issue)->>'host' is distinct from 'replacement.example' then raise exception 'Adult route mismatch'; end if;
    update public.club_players set squad_email_consent=false where id=member.player_id;
    if public.private_finance_request(issue) is not null or public.finance_issue_methods(issue)<>'[]'::jsonb then raise exception 'Adult consent withdrawal'; end if;
end $$;
rollback;
select case when current_setting('test.link_only',true)='on' then 'Payment links passed' else 'FIN-005/006/010 passed' end;