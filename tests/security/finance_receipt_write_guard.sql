begin;
insert into auth.users(id,email) values ('fa120000-0000-4000-8000-000000000001','receipt-admin@example.invalid');
insert into public.profiles(id,email,role,active)
values ('fa120000-0000-4000-8000-000000000001','receipt-admin@example.invalid','super_admin',true)
on conflict(id) do update set active=true;
insert into public.organisations(id,name,slug,status,organisation_type,subscription_status,enabled_modules) values
 ('fa120000-0000-4000-8000-000000000002','Receipt Club A','receipt-club-a','active','club','active',array['Finance']),
 ('fa120000-0000-4000-8000-000000000003','Receipt Club B','receipt-club-b','active','club','active',array['Finance']);
insert into public.organisation_memberships(organisation_id,user_id,role,active)
values ('fa120000-0000-4000-8000-000000000002','fa120000-0000-4000-8000-000000000001','super_admin',true);
insert into storage.buckets(id,name,public) values ('club-finance-receipts','club-finance-receipts',false)
on conflict (id) do nothing;
insert into storage.objects(bucket_id,name) values
 ('club-finance-receipts','fa120000-0000-4000-8000-000000000002/receipt-' || repeat('a',64)),
 ('club-finance-receipts','fa120000-0000-4000-8000-000000000002/receipt-' || repeat('b',64)),
 ('club-finance-receipts','fa120000-0000-4000-8000-000000000003/receipt-' || repeat('c',64));

set local role authenticated;
select set_config('request.jwt.claim.sub','fa120000-0000-4000-8000-000000000001',true);
do $$
declare
    own_club uuid := 'fa120000-0000-4000-8000-000000000002';
    other_club uuid := 'fa120000-0000-4000-8000-000000000003';
    own_key text := own_club || '/receipt-' || repeat('a',64);
    alternative text := own_club || '/receipt-' || repeat('b',64);
    foreign_key text := other_club || '/receipt-' || repeat('c',64);
    invalid_key text;
    expense uuid;
begin
    foreach invalid_key in array array[foreign_key, own_club || '/receipt-' || repeat('d',64), own_club || '/legacy.pdf'] loop
        begin
            insert into public.club_finance_expenses(organisation_id,description,amount,receipt_url)
            values (own_club,'Invalid receipt',1,invalid_key);
            raise exception 'Invalid receipt unexpectedly accepted';
        exception when check_violation then null;
        end;
    end loop;

    insert into public.club_finance_expenses(organisation_id,description,amount)
    values (own_club,'Attach once',1) returning id into expense;
    begin
        update public.club_finance_expenses set receipt_url=foreign_key where id=expense;
        raise exception 'Cross-tenant attachment unexpectedly accepted';
    exception when check_violation then null;
    end;
    update public.club_finance_expenses set receipt_url=own_key where id=expense;
    if not found then raise exception 'Authorised attachment did not write'; end if;

    foreach invalid_key in array array[alternative, null::text] loop
        begin
            update public.club_finance_expenses set receipt_url=invalid_key where id=expense;
            raise exception 'Replacement or removal unexpectedly accepted';
        exception when check_violation then null;
        end;
    end loop;
    begin
        insert into public.club_finance_expenses(organisation_id,description,amount,receipt_url)
        values (own_club,'Duplicate',1,own_key);
        raise exception 'Duplicate attachment unexpectedly accepted';
    exception when unique_violation then null;
    end;
    begin
        insert into public.club_finance_expenses(organisation_id,description,amount,receipt_url)
        values (other_club,'Foreign expense',1,foreign_key);
        raise exception 'Foreign expense unexpectedly accepted';
    exception when insufficient_privilege then null;
    end;
    update public.club_finance_expenses set description='Ordinary edit' where id=expense;
    if not exists (select 1 from public.club_finance_expenses
        where id=expense and description='Ordinary edit' and receipt_url=own_key) then
        raise exception 'Ordinary edit did not preserve receipt';
    end if;
    insert into public.club_finance_expenses(organisation_id,description,amount,receipt_url)
    values (own_club,'New expense with receipt',1,alternative);
end;
$$;
rollback;
