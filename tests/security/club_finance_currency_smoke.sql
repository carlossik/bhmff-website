-- Run inside the tenant fixture transaction after club_finance_tenant_access.sql.
select set_config('request.jwt.claim.sub','fa000000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"sub":"fa000000-0000-4000-8000-000000000001","role":"authenticated"}',true);

do $$
declare
  club_a uuid := 'fa000000-0000-4000-8000-000000000101';
  team_a uuid := 'fa000000-0000-4000-8000-000000000201';
  season uuid := 'fa000000-0000-4000-8000-000000000301';
  player uuid := 'fa000000-0000-4000-8000-000000000302';
  charge uuid := 'fa000000-0000-4000-8000-000000000401';
  allocations jsonb;
  payment uuid;
begin
  allocations:=jsonb_build_array(jsonb_build_object('chargeId',charge,'amount',2.50));
  payment:=public.club_finance_record_payment(club_a,season,team_a,null,player,null,2.50,'GBP',current_date,
    'cash','recorded',null,null,'Synthetic GBP payment',null,allocations);
  if not exists(select from public.club_finance_payments where id=payment and amount=2.50 and currency='GBP') then
    raise exception 'Existing manual payment pathway did not preserve amount or currency';
  end if;
  begin
    perform public.club_finance_record_payment(club_a,season,team_a,null,player,null,2.50,'GHS',current_date,
      'cash','recorded',null,null,'Synthetic mismatch',null,allocations);
    raise exception 'Cross-currency allocation was accepted';
  exception when invalid_parameter_value then
    if sqlerrm not like '%same currency%' then raise; end if;
  end;
  begin
    perform public.club_finance_record_payment(club_a,season,team_a,null,player,null,2.501,'GBP',current_date,
      'cash','recorded',null,null,'Synthetic precision',null,null);
    raise exception 'Overprecision reached the ledger';
  exception when invalid_parameter_value then null;
  end;
  perform public.club_finance_record_payment(club_a,season,team_a,null,player,null,2.50,'GHS',current_date,
    'cash','recorded',null,null,'Synthetic separate payment',null,null);
  begin
    perform public.club_finance_dashboard_summary(club_a,season,team_a);
    raise exception 'Mixed currency dashboard returned a combined balance';
  exception when invalid_parameter_value then
    if sqlerrm not like '%Combined balances%' then raise; end if;
  end;
  if not exists(select from public.club_player_charges where id=charge and currency='GBP' and amount_due=10) then
    raise exception 'Historical amount or currency changed';
  end if;
end;
$$;

do $$
declare
    club_a uuid := 'fa000000-0000-4000-8000-000000000101';
    outsider uuid := 'fa000000-0000-4000-8000-000000000005';
    provisioner uuid := 'fa000000-0000-4000-8000-000000000006';
    created public.organisations;
    club_currency text;
begin
    perform set_config('request.jwt.claim.sub',outsider::text,true);
    perform set_config('request.jwt.claims',jsonb_build_object('sub',outsider,'role','authenticated')::text,true);
    begin
        update public.organisations set currency='NGN' where id=club_a;
        if found then raise exception 'Cross-club currency change succeeded'; end if;
    exception when insufficient_privilege then null;
    end;

    perform set_config('request.jwt.claim.sub',provisioner::text,true);
    perform set_config('request.jwt.claims', jsonb_build_object(
        'sub',provisioner,'role','authenticated','email','finance-scope-6@example.invalid')::text,true);
    foreach club_currency in array array['GBP','GHS','NGN'] loop
        select * into created from public.create_onboarding_organisation(
          jsonb_build_object('name','Synthetic currency '||club_currency,'slug','synthetic-currency-'||lower(club_currency),
              'organisation_type','club','currency',club_currency),
          gen_random_uuid());
        if created.currency is distinct from club_currency or not exists(
            select from public.organisation_memberships
            where organisation_id=created.id and user_id=provisioner and active and role='super_admin'
        ) then raise exception 'Onboarding currency or authorised owner membership was lost'; end if;
    end loop;
end;
$$;


reset role;
do $$
declare club uuid := 'fa000000-0000-4000-8000-000000000101';
begin
    update public.organisations set currency='GBP' where id=club;
    begin
        update public.organisations set currency='NGN' where id=club;
        raise exception 'Operating currency changed after recorded activity';
    exception when invalid_parameter_value then
        if sqlerrm not like 'Operating currency cannot be changed%' then raise; end if;
    end;
    if not exists(select from public.organisations where id=club and currency='GBP')
       or not exists(select from public.club_finance_payments where organisation_id=club and currency='GBP' and amount=2.50)
       or not exists(select from public.club_finance_payments where organisation_id=club and currency='GHS' and amount=2.50) then
        raise exception 'Currency denial changed recorded history';
    end if;
end;
$$;
