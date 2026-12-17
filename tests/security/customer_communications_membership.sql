begin;
-- The reconstructed CI baseline lacks the authenticated SELECT grant observed in
-- production. Mirror it only inside this rolled-back test to exercise RLS.
grant select on public.communication_messages, public.communication_templates to authenticated;

do $verify$
declare helper regprocedure := 'public.has_customer_communications_membership(uuid,boolean)'::regprocedure;
begin
    if has_function_privilege('anon', helper, 'EXECUTE')
       or not has_function_privilege('authenticated', helper, 'EXECUTE')
       or not has_function_privilege('service_role', helper, 'EXECUTE') then
        raise exception 'Unexpected membership helper ACL';
    end if;
    if (select count(*) from pg_policies where schemaname = 'public'
        and policyname in ('communication_settings_member_select','communication_contacts_member_select',
        'communication_templates_member_select','communication_settings_manager_write','communication_contacts_manager_write',
        'communication_templates_manager_write','communication_messages_member_select','communication_recipients_member_select',
        'communication_deliveries_member_select')
        and qual like '%has_customer_communications_membership%'
        and (cmd <> 'ALL' or with_check like '%has_customer_communications_membership%')
        and (coalesce(qual,'') || coalesce(with_check,'')) !~ 'platform_admins|is_platform_admin') <> 9 then
        raise exception 'Communications policy integrity check failed';
    end if;
end;
$verify$;

set local role anon;
do $verify$
begin
    perform public.has_customer_communications_membership('c0910000-0000-4000-8000-000000000003', true);
    raise exception 'Anonymous invocation unexpectedly succeeded';
exception when insufficient_privilege then
    null;
end;
$verify$;
reset role;

insert into auth.users (id,email) values
 ('c0910000-0000-4000-8000-000000000001','comm-platform-fixture@example.invalid'),
 ('c0910000-0000-4000-8000-000000000002','comm-customer-fixture@example.invalid');
insert into public.profiles(id,email,active,role) values
 ('c0910000-0000-4000-8000-000000000001','comm-platform-fixture@example.invalid',true,'super_admin'),
 ('c0910000-0000-4000-8000-000000000002','comm-customer-fixture@example.invalid',true,'super_admin')
 on conflict (id) do update set active=true;
insert into public.platform_admins(user_id,active) values ('c0910000-0000-4000-8000-000000000001',true);
insert into public.organisations(id,name,slug,status,organisation_type) values
 ('c0910000-0000-4000-8000-000000000003','Fixture Club','fixture-comm-club','active','club'),
 ('c0910000-0000-4000-8000-000000000004','Fixture Tournament','fixture-comm-tournament','active','competition_organiser');
insert into public.organisation_memberships(organisation_id,user_id,role,active) values
 ('c0910000-0000-4000-8000-000000000003','c0910000-0000-4000-8000-000000000002','super_admin',true);
insert into public.communication_messages(organisation_id,body_template) values
 ('c0910000-0000-4000-8000-000000000003','Synthetic club message'),
 ('c0910000-0000-4000-8000-000000000004','Synthetic tournament message');
set local role authenticated;
select set_config('request.jwt.claim.sub','c0910000-0000-4000-8000-000000000001',true);
do $verify$ begin
    if exists(select 1 from public.communication_messages where organisation_id in
       ('c0910000-0000-4000-8000-000000000003','c0910000-0000-4000-8000-000000000004')) then
        raise exception 'Platform-only user can read a private message';
    end if;
    if not exists(select 1 from public.communication_templates where organisation_id is null and system_defined) then
        raise exception 'Shared system templates are unavailable';
    end if;
    if public.has_customer_communications_membership('c0910000-0000-4000-8000-000000000003',true) then
        raise exception 'Platform status bypassed communications membership';
    end if;
end $verify$;
select set_config('request.jwt.claim.sub','c0910000-0000-4000-8000-000000000002',true);
do $verify$ begin
    if public.has_customer_communications_membership('c0910000-0000-4000-8000-000000000004',false) then
        raise exception 'Helper disclosed another organisation membership';
    end if;
    if (select count(*) from public.communication_messages where organisation_id in
       ('c0910000-0000-4000-8000-000000000003','c0910000-0000-4000-8000-000000000004')) <> 1 then
        raise exception 'Club access is broken or crossed an organisation boundary';
    end if;
end $verify$;
reset role;
update public.organisation_memberships set active=false
where organisation_id='c0910000-0000-4000-8000-000000000003' and user_id='c0910000-0000-4000-8000-000000000002';
set local role authenticated;
do $verify$ begin
    if exists(select 1 from public.communication_messages where organisation_id='c0910000-0000-4000-8000-000000000003') then
        raise exception 'Revoked membership still reads private messages';
    end if;
end $verify$;
rollback;
