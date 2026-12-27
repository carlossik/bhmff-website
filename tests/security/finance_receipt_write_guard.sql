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
    actor uuid := auth.uid();
    create_data jsonb := jsonb_build_object('description','New expense with receipt','amount',1,
        'tax_amount',0,'expense_date',current_date,'status','recorded','recurring',false,'currency','GBP');
begin
    foreach invalid_key in array array[foreign_key, own_club || '/receipt-' || repeat('d',64), own_club || '/legacy.pdf'] loop
        begin
            insert into public.club_finance_expenses(organisation_id,description,amount,receipt_url)
            values (own_club,'Invalid receipt',1,invalid_key);
            raise exception 'Invalid receipt unexpectedly accepted';
        exception when insufficient_privilege then null;
        end;
    end loop;

    insert into public.club_finance_expenses(organisation_id,description,amount)
    values (own_club,'Attach once',1) returning id into expense;
    begin
        update public.club_finance_expenses set receipt_url=foreign_key where id=expense;
        raise exception 'Cross-tenant attachment unexpectedly accepted';
    exception when insufficient_privilege then null;
    end;
    begin
        update public.club_finance_expenses set receipt_url=own_key where id=expense;
        raise exception 'Direct same-club attachment unexpectedly accepted';
    exception when insufficient_privilege then null;
    end;
    begin
        perform public.commit_validated_finance_receipt(actor,own_club,expense,own_key,null);
        raise exception 'Client unexpectedly invoked service RPC';
    exception when insufficient_privilege then null;
    end;
    -- Model the authenticated Edge caller only for the trusted commit operation.
    set local role service_role;
    foreach invalid_key in array array[foreign_key, own_club || '/receipt-' || repeat('d',64), own_club || '/legacy.pdf'] loop
        begin
            perform public.commit_validated_finance_receipt(actor,own_club,expense,invalid_key,null);
            raise exception 'Invalid key accepted by commit RPC';
        exception when check_violation then null;
        end;
    end loop;
    perform public.commit_validated_finance_receipt(actor,own_club,expense,own_key,null);
    set local role authenticated;
    if not exists (select 1 from public.club_finance_expenses where id=expense and receipt_url=own_key)
        then raise exception 'Authorised attachment did not write'; end if;

    foreach invalid_key in array array[alternative, null::text] loop
        begin
            update public.club_finance_expenses set receipt_url=invalid_key where id=expense;
            raise exception 'Replacement or removal unexpectedly accepted';
        exception when check_violation then null;
        end;
    end loop;
    set local role service_role;
    begin
        perform public.commit_validated_finance_receipt(actor,own_club,gen_random_uuid(),own_key,create_data);
        raise exception 'Duplicate attachment unexpectedly accepted';
    exception when unique_violation then null;
    end;
    set local role authenticated;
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
    set local role service_role;
    expense := public.commit_validated_finance_receipt(actor,own_club,gen_random_uuid(),alternative,create_data);
    set local role authenticated;
    if not exists (select 1 from public.club_finance_expenses
        where id=expense and receipt_url=alternative and created_by=actor) then
        raise exception 'Authorised creation did not retain actor and receipt';
    end if;
end;
$$;
rollback;
