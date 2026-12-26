begin;
do $$
declare
    member public.club_squad_members%rowtype;
    staff uuid;
    guardian uuid;
    address text;
    contact uuid;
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
    perform set_config('request.jwt.claim.sub',guardian::text,true);
    j:=public.private_finance_request(issue);
    if j->>'host' is distinct from 'bank.example' or (j->>'amount')::numeric<>35 then raise exception 'Missing guardian view'; end if;
    reset role;
    if (select amount_paid from public.club_player_charges where id=charge)<>0 then raise exception 'Credit on read'; end if;
    update public.club_player_charges set amount_paid=5,payment_status='part_paid' where id=charge;
    j:=public.private_finance_request(issue);
    if j->>'manual' is distinct from 'true' or (j->>'amount')::numeric<>30 then raise exception 'Unsafe partial'; end if;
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
    if public.private_finance_request(issue)->>'manual' is distinct from 'true' then raise exception 'Adult amount mismatch'; end if;
    update public.club_players set squad_email_consent=false where id=member.player_id;
    if public.private_finance_request(issue) is not null then raise exception 'Adult consent withdrawal'; end if;
end $$;
rollback;
select 'FIN-005/006 passed';