begin;
insert into auth.users (id, email) values
 ('8300aa00-0000-4000-8000-000000000001','notice-admin@example.invalid'),
 ('8300aa00-0000-4000-8000-000000000002','notice-tenant@example.invalid');
insert into public.profiles(id,email,active,role) values
 ('8300aa00-0000-4000-8000-000000000001','notice-admin@example.invalid',true,'super_admin'),
 ('8300aa00-0000-4000-8000-000000000002','notice-tenant@example.invalid',true,'super_admin')
on conflict(id) do update set active=true;
insert into public.platform_admins (user_id,active) values ('8300aa00-0000-4000-8000-000000000001',true);
insert into public.platform_inbound_email(provider_id,sender,recipients,subject,received_at)
values ('8300aa00-0000-4000-8000-000000000003','notice@example.invalid',array['test@example.invalid'],'Synthetic',now());
set local role authenticated;
select set_config('request.jwt.claim.sub','8300aa00-0000-4000-8000-000000000002',true);
do $$ begin
    if exists(select 1 from public.admin_notifications where target_id='8300aa00-0000-4000-8000-000000000003') then
        raise exception 'Tenant saw platform notification';
    end if;
    if has_column_privilege(current_user,'public.admin_notifications','target_id','UPDATE') then
        raise exception 'Recipient could change notification target';
    end if;
end $$;
select set_config('request.jwt.claim.sub','8300aa00-0000-4000-8000-000000000001',true);
do $$ begin
    if (select count(*) from public.admin_notifications where target_id='8300aa00-0000-4000-8000-000000000003' and read_at is null) <> 1 then
        raise exception 'Missing notification or invalid initial read state';
    end if;
    update public.admin_notifications set read_at=now() where target_id='8300aa00-0000-4000-8000-000000000003';
end $$;
reset role;
do $$ begin
    if not exists (select 1 from public.platform_inbound_email_read where user_id='8300aa00-0000-4000-8000-000000000001' and email_id='8300aa00-0000-4000-8000-000000000003') then
        raise exception 'Read state not persisted to the inbox';
    end if;
end $$;

update public.profiles set active=false where id='8300aa00-0000-4000-8000-000000000001';
set local role authenticated;
select set_config('request.jwt.claim.sub','8300aa00-0000-4000-8000-000000000001',true);
do $$
begin
    if exists(select 1 from public.admin_notifications where target_id='8300aa00-0000-4000-8000-000000000003')
       or has_function_privilege('anon','public.can_read_admin_notification(uuid,text,uuid)','EXECUTE') then
        raise exception 'Disabled profile or anonymous helper grant';
    end if;
end;
$$;
reset role;
update public.profiles set active=true where id='8300aa00-0000-4000-8000-000000000001';

insert into public.organisations(id,name,slug,status,organisation_type) values
 ('8300aa00-0000-4000-8000-000000000004','Fixture Club A','notice-club-a','active','club'),
 ('8300aa00-0000-4000-8000-000000000005','Fixture Club B','notice-club-b','active','club');
insert into public.organisation_memberships(organisation_id,user_id,role,active) values
 ('8300aa00-0000-4000-8000-000000000004','8300aa00-0000-4000-8000-000000000001','super_admin',true),
 ('8300aa00-0000-4000-8000-000000000005','8300aa00-0000-4000-8000-000000000002','super_admin',true);
insert into public.organisation_whatsapp_replies(phone_number_id,provider_message_id,organisation_id,sender_phone,body)
values ('synthetic-number','synthetic-club-reply','8300aa00-0000-4000-8000-000000000004','+447700900123','Fixture');
insert into public.organisation_whatsapp_replies(phone_number_id,provider_message_id,organisation_id,sender_phone,body)
values ('synthetic-number','synthetic-club-reply','8300aa00-0000-4000-8000-000000000004','+447700900123','Replay')
on conflict do nothing;
set local role authenticated;
select set_config('request.jwt.claim.sub','8300aa00-0000-4000-8000-000000000002',true);
do $$ begin
    if exists(select 1 from public.admin_notifications where source_key='synthetic-club-reply') then
        raise exception 'Other club saw the notification';
    end if;
end $$;
select set_config('request.jwt.claim.sub','8300aa00-0000-4000-8000-000000000001',true);
do $$ begin
    if (select count(*) from public.admin_notifications where scope='club' and source_key='synthetic-club-reply') <> 1 then
        raise exception 'Club fan-out or replay handling failed';
    end if;
end $$;

reset role;
do $$
declare
 staff uuid := '8300aa00-0000-4000-8000-000000000001';
 customer uuid := '8300aa00-0000-4000-8000-000000000002';
 org uuid := '8300aa00-0000-4000-8000-000000000005';
 fixture uuid;
begin
 if has_function_privilege('anon','public.support_centre(text,uuid,uuid,text,text,text)','EXECUTE') then
    raise exception 'Anonymous support RPC grant';
 end if;
 perform set_config('request.jwt.claim.sub',staff::text,true);
 fixture := (public.support_centre('request',org,null,'Synthetic diagnostics','Delivery investigation','normal')->>'id')::uuid;
 begin
   perform public.support_centre('approve',org,fixture);
   raise exception 'Unauthorised approval';
 exception when insufficient_privilege then null;
 end;
 perform set_config('request.jwt.claim.sub',customer::text,true);
 perform public.support_centre('approve',org,fixture);
 perform set_config('request.jwt.claim.sub',staff::text,true);
 perform public.support_centre('activate',null,fixture);
 update public.support_cases set expires_at=now()-interval '1 second' where id=fixture;
 begin
   perform public.support_centre('diagnostics',null,fixture);
   raise exception 'Expired scoped access';
 exception when insufficient_privilege then null;
 end;
 perform public.support_centre('list');
 perform public.support_centre('list');
 if (select count(*) from public.support_activity where case_id=fixture and action='expired')<>1
    or (select count(*) from public.admin_notifications where target_id=fixture and source_key=fixture::text || ':expired')<>2 then
    raise exception 'Expected deduplicated expiry activity and notifications';
 end if;
end;
$$;

rollback;
