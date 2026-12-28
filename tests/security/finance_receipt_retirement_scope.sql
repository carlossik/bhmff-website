begin;
insert into auth.users(id,email) values
 ('fa125000-0000-4000-8000-000000000001','receipt-owner@example.invalid'),
 ('fa125000-0000-4000-8000-000000000002','receipt-outsider@example.invalid'),
 ('fa125000-0000-4000-8000-000000000006','receipt-platform-only@example.invalid');
insert into public.profiles(id,email,role,active)
select id,email,'super_admin',true from auth.users where id in
 ('fa125000-0000-4000-8000-000000000001','fa125000-0000-4000-8000-000000000002','fa125000-0000-4000-8000-000000000006')
on conflict(id) do update set active=true;
insert into public.platform_admins(user_id,active) values ('fa125000-0000-4000-8000-000000000006',true);
insert into public.organisations(id,name,slug,status,organisation_type,subscription_status,enabled_modules) values
 ('fa125000-0000-4000-8000-000000000003','Synthetic receipt club','synthetic-receipt-125','active','club','active',array['Club Finance']),
 ('fa125000-0000-4000-8000-000000000004','Synthetic other club','synthetic-other-125','active','club','active',array['Club Finance']);
insert into public.organisation_memberships(organisation_id,user_id,role,active) values
 ('fa125000-0000-4000-8000-000000000003','fa125000-0000-4000-8000-000000000001','super_admin',true),
 ('fa125000-0000-4000-8000-000000000004','fa125000-0000-4000-8000-000000000002','super_admin',true);
insert into public.club_finance_expenses(id,organisation_id,description,amount) values
 ('fa125000-0000-4000-8000-000000000005','fa125000-0000-4000-8000-000000000003','Synthetic expense',1.23);
insert into storage.buckets(id,name,public) values ('club-finance-receipts','club-finance-receipts',false)
on conflict(id) do nothing;
insert into storage.objects(bucket_id,name) values
 ('club-finance-receipts','fa125000-0000-4000-8000-000000000003/receipt-'||repeat('a',64)),
 ('club-finance-receipts','fa125000-0000-4000-8000-000000000003/receipt-'||repeat('b',64));
insert into public.finance_retired_receipts(object_key,expense_id,organisation_id,actor) values
 ('fa125000-0000-4000-8000-000000000003/receipt-'||repeat('a',64),'fa125000-0000-4000-8000-000000000005',
  'fa125000-0000-4000-8000-000000000003','fa125000-0000-4000-8000-000000000001');

set local role authenticated;
do $$
declare
    prefix text := 'fa125000-0000-4000-8000-000000000003/receipt-';
    retired text := prefix||repeat('a',64);
    current_key text := prefix||repeat('b',64);
    unknown text := prefix||repeat('c',64);
begin
    perform set_config('request.jwt.claim.sub','fa125000-0000-4000-8000-000000000002',true);
    if public.finance_receipt_visible(retired) or public.finance_receipt_visible(current_key)
       or public.finance_receipt_visible(unknown) or public.finance_receipt_visible('bad-prefix/key')
       or exists(select from storage.objects where bucket_id='club-finance-receipts' and name in (retired,current_key)) then
        raise exception 'Foreign club can distinguish receipt metadata';
    end if;
    perform set_config('request.jwt.claim.sub','fa125000-0000-4000-8000-000000000006',true);
    if public.finance_receipt_visible(retired) or public.finance_receipt_visible(current_key)
       or public.finance_receipt_visible(unknown) then raise exception 'Platform-only actor can read retirement status'; end if;
    perform set_config('request.jwt.claim.sub','fa125000-0000-4000-8000-000000000001',true);
    if public.finance_receipt_visible(retired) or not public.finance_receipt_visible(current_key)
       or exists(select from storage.objects where bucket_id='club-finance-receipts' and name=retired)
       or not exists(select from storage.objects where bucket_id='club-finance-receipts' and name=current_key) then
        raise exception 'Own-club receipt retirement policy failed';
    end if;
end;
$$;
reset role;
update public.organisation_memberships set active=false
where organisation_id='fa125000-0000-4000-8000-000000000003' and user_id='fa125000-0000-4000-8000-000000000001';
set local role authenticated;
do $$
declare prefix text := 'fa125000-0000-4000-8000-000000000003/receipt-';
begin
    if public.finance_receipt_visible(prefix||repeat('a',64))
       or public.finance_receipt_visible(prefix||repeat('b',64))
       or public.finance_receipt_visible(prefix||repeat('c',64)) then
        raise exception 'Revoked membership retains receipt visibility';
    end if;
end;
$$;
rollback;
