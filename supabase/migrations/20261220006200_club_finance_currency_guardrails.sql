begin;

-- ISO 4217 catalogue and scales from the same Intl data used by the app.
create function public.club_currency_scale(p_currency text)
returns integer language sql immutable set search_path='' as $$
    select case
        when p_currency in ('AFN','ALL','BIF','CLP','COP','DJF','GNF','HUF','IDR','IQD','IRR','ISK','JPY','KMF','KPW','KRW','LAK','LBP','MGA','MMK','PKR','PYG','RWF','SLL','SOS','SYP','UGX','VND','VUV','XAF','XOF','XPF','YER') then 0
        when p_currency in ('AED','AMD','ANG','AOA','ARS','AUD','AWG','AZN','BAM','BBD','BDT','BGN','BMD','BND','BOB','BRL','BSD','BTN','BWP','BYN','BZD','CAD','CDF','CHF','CNY','CRC','CUC','CUP','CVE','CZK','DKK','DOP','DZD','EGP','ERN','ETB','EUR','FJD','FKP','GBP','GEL','GHS','GIP','GMD','GTQ','GYD','HKD','HNL','HRK','HTG','ILS','INR','JMD','KES','KGS','KHR','KYD','KZT','LKR','LRD','LSL','MAD','MDL','MKD','MNT','MOP','MRU','MUR','MVR','MWK','MXN','MYR','MZN','NAD','NGN','NIO','NOK','NPR','NZD','PAB','PEN','PGK','PHP','PLN','QAR','RON','RSD','RUB','SAR','SBD','SCR','SDG','SEK','SGD','SHP','SLE','SRD','SSP','STN','SVC','SZL','THB','TJS','TMT','TOP','TRY','TTD','TWD','TZS','UAH','USD','UYU','UZS','VES','WST','XCD','XCG','XDR','XSU','ZAR','ZMW','ZWG','ZWL') then 2
        when p_currency in ('BHD','JOD','KWD','LYD','OMR','TND') then 3
    end
$$;

create function public.club_finance_validate_amount(p_currency text,p_amount numeric)
returns void language plpgsql immutable set search_path='' as $$
declare scale integer := public.club_currency_scale(p_currency);
begin
    if scale is null then raise exception 'Select a supported ISO 4217 currency.' using errcode='22023'; end if;
    if p_amount is null or p_amount::text in ('NaN','Infinity','-Infinity')
       or p_amount <> round(p_amount,least(scale,2)) then
        raise exception 'The amount exceeds the currency or ledger decimal precision.' using errcode='22023';
    end if;
end;
$$;

-- Keep the existing atomic onboarding RPC, identity checks and grants.
do $migration$
declare
    definition text := replace(pg_get_functiondef('public.create_onboarding_organisation(jsonb,uuid)'::regprocedure),chr(13),'');
    old_columns constant text := E'        slug,\n        primary_colour,';
    old_values constant text := E'        v_slug,\n        coalesce(';
begin
    if strpos(definition,old_columns)=0 or strpos(definition,old_values)=0 then
        raise exception 'Onboarding currency insertion point changed.';
    end if;
    definition := replace(definition,old_columns,E'        slug,\n        currency,\n        primary_colour,');
    definition := replace(definition,old_values,E'        v_slug,\n        coalesce(nullif(upper(btrim(p_organisation ->> ''currency'')),''''),''GBP''),\n        coalesce(');
    execute definition;
end
$migration$;

create function public.guard_club_operating_currency()
returns trigger language plpgsql security definer set search_path='' as $$
begin
    if tg_op='UPDATE' and new.currency is not distinct from old.currency then return new; end if;
    if new.organisation_type='club' and new.currency is not null and public.club_currency_scale(new.currency) is null then
        raise exception 'Select a supported ISO 4217 currency.' using errcode='22023';
    end if;

    -- Legacy blank settings have always represented GBP. Compare the effective
    -- currency and check underlying records regardless of the editor's RLS scope.
    if tg_op='UPDATE' and (old.organisation_type='club' or new.organisation_type='club')
       and coalesce(nullif(old.currency,''),'GBP') is distinct from coalesce(nullif(new.currency,''),'GBP')
       and (
           exists(select from public.club_player_charges where organisation_id=old.id)
           or exists(select from public.club_finance_payments where organisation_id=old.id)
           or exists(select from public.club_finance_income where organisation_id=old.id)
           or exists(select from public.club_finance_expenses where organisation_id=old.id)
           or exists(select from public.club_finance_accounts where organisation_id=old.id and opening_balance<>0)
           or exists(select from public.club_squad_members where organisation_id=old.id and sign_on_fee_amount<>0)
       ) then
        raise exception 'Operating currency cannot be changed after financial activity has been recorded. Use an authorised accounting migration.' using errcode='22023';
    end if;
    return new;
end;
$$;
revoke all on function public.guard_club_operating_currency() from public,anon,authenticated,service_role;
create trigger guard_club_operating_currency before insert or update of currency
on public.organisations for each row execute function public.guard_club_operating_currency();

create function public.club_finance_assert_operating_currency_scope(p_org uuid,p_season uuid,p_team uuid)
returns void language plpgsql stable security invoker set search_path='' as $$
declare operating_currency text;
begin
    select coalesce(nullif(o.currency,''),'GBP') into operating_currency from public.organisations o where o.id=p_org;
    if exists (
        select from (
            select c.season_id,c.team_id,c.currency from public.club_player_charges c where c.organisation_id=p_org
            union all select p.season_id,p.team_id,p.currency from public.club_finance_payments p where p.organisation_id=p_org
            union all select i.season_id,i.team_id,i.currency from public.club_finance_income i where i.organisation_id=p_org
            union all select e.season_id,e.team_id,e.currency from public.club_finance_expenses e where e.organisation_id=p_org
            union all select null::uuid,null::uuid,a.currency from public.club_finance_accounts a where a.organisation_id=p_org
        ) amounts
        where (p_season is null or amounts.season_id=p_season or amounts.season_id is null)
          and (p_team is null or amounts.team_id=p_team or amounts.team_id is null)
          and amounts.currency is distinct from operating_currency
    ) then
        raise exception 'This scope contains amounts outside the operating currency. Combined balances are unavailable.' using errcode='22023';
    end if;
end;
$$;
revoke all on function public.club_finance_assert_operating_currency_scope(uuid,uuid,uuid) from public,anon;
grant execute on function public.club_finance_assert_operating_currency_scope(uuid,uuid,uuid) to authenticated,service_role;

do $migration$
declare
    summary text := pg_get_functiondef('public.club_finance_dashboard_summary(uuid,uuid,uuid)'::regprocedure);
    trend text := pg_get_functiondef('public.club_finance_monthly_trend(uuid,uuid,uuid,integer)'::regprocedure);
    guard constant text := 'perform public.club_finance_assert_operating_currency_scope(p_organisation_id,p_season_id,p_team_id);';
begin
    if strpos(summary,'with charge_scope as (')=0 or strpos(trend,'return query')=0 then
        raise exception 'Finance aggregation insertion point changed.';
    end if;
    execute replace(summary,'with charge_scope as (',guard || E'\n    with charge_scope as (');
    execute replace(trend,'return query',guard || E'\n    return query');
end
$migration$;

create function public.guard_club_payment_allocation_currency()
returns trigger language plpgsql set search_path='' as $$
declare payment_currency text; charge_currency text;
begin
    select p.currency into payment_currency from public.club_finance_payments p where p.id=new.payment_id and p.organisation_id=new.organisation_id;
    select c.currency into charge_currency from public.club_player_charges c where c.id=new.charge_id and c.organisation_id=new.organisation_id;
    if payment_currency is null or charge_currency is distinct from payment_currency then
        raise exception 'A payment can only be matched to a charge in the same currency.' using errcode='22023';
    end if;
    perform public.club_finance_validate_amount(payment_currency,new.amount);
    perform public.club_finance_validate_amount(payment_currency,new.refunded_amount);
    return new;
end;
$$;
create trigger guard_club_payment_allocation_currency before insert or update of payment_id, charge_id, amount, refunded_amount
on public.club_finance_payment_allocations for each row execute function public.guard_club_payment_allocation_currency();

-- Guard the original numeric parameters before numeric(�,2) can round.
do $migration$
declare
    record_payment text := pg_get_functiondef('public.club_finance_record_payment(uuid,uuid,uuid,uuid,uuid,uuid,numeric,text,date,text,text,text,text,text,text,jsonb)'::regprocedure);
    refund text := pg_get_functiondef('public.club_finance_refund_allocation(uuid,numeric,text)'::regprocedure);
    allocation_marker constant text := $$allocation_amount := nullif(allocation ->> 'amount', '')::numeric;$$;
    refund_marker constant text := 'if allocation_row.refunded_amount + p_refund_amount > allocation_row.amount then';
    operating constant text := $$coalesce(nullif(upper(btrim(p_currency)),''),(select currency from public.organisations where id=p_organisation_id),'GBP')$$;
begin
    if strpos(record_payment,allocation_marker)=0 or strpos(refund,refund_marker)=0 then
        raise exception 'Payment precision insertion point changed.';
    end if;
    record_payment := replace(record_payment,'if p_account_id is not null and not exists (',
        'p_currency := ' || operating || E';\n    perform public.club_finance_validate_amount(p_currency,p_amount);\n    if p_account_id is not null and not exists (');
    record_payment := replace(record_payment,allocation_marker,
        $$perform public.club_finance_validate_amount(p_currency,nullif(allocation ->> 'amount', '')::numeric);$$ || E'\n            ' || allocation_marker);
    execute record_payment;
    execute replace(refund,refund_marker,
        'perform public.club_finance_validate_amount((select currency from public.club_finance_payments where id=allocation_row.payment_id),p_refund_amount); ' || refund_marker);
end
$migration$;

commit;
