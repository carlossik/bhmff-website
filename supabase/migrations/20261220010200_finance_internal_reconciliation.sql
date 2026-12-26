begin;

-- The allocation and payment reconciliation triggers run as their owner.
-- Waivers previously required granting the underlying definer RPC to callers.
revoke execute on function public.club_finance_recalculate_charge(uuid),
    public.club_finance_is_platform_admin() from public, anon, authenticated;
alter function public.club_finance_recalculate_charge(uuid) set search_path = '';

create function public.reconcile_club_waiver() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
    if auth.uid() is not null and public.club_finance_has_full_access(new.organisation_id) is not true then
        raise insufficient_privilege;
    end if;
    perform public.club_finance_recalculate_charge(new.id);
    return new;
end;
$$;
revoke all on function public.reconcile_club_waiver() from public, anon, authenticated, service_role;
create trigger reconcile_club_waiver after update of waived_amount on public.club_player_charges
    for each row when (new.waived_amount is distinct from old.waived_amount)
    execute function public.reconcile_club_waiver();

-- Preserve the invoker, row lock, actor and full access checks from the Finance engine.
create or replace function public.club_finance_waive_charge(
    p_charge_id uuid,
    p_amount numeric,
    p_reason text
)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
    charge_row public.club_player_charges%rowtype;
    outstanding numeric(12,2);
begin
    select *
    into charge_row
    from public.club_player_charges
    where id = p_charge_id
    for update;

    if not found then
        raise exception 'Charge does not exist.';
    end if;

    perform public.club_finance_assert_full_access(charge_row.organisation_id);

    outstanding := greatest(
        charge_row.amount_due - charge_row.amount_paid - charge_row.waived_amount,
        0
    );

    if p_amount is null or p_amount <= 0 or p_amount > outstanding then
        raise exception 'Waiver amount must be positive and no greater than the outstanding balance.';
    end if;

    if nullif(trim(p_reason), '') is null then
        raise exception 'A waiver reason is required.';
    end if;

    update public.club_player_charges
    set waived_amount = waived_amount + p_amount,
        waived_reason = trim(p_reason),
        waived_at = now(),
        waived_by = auth.uid(),
        updated_at = now()
    where id = p_charge_id;


end;
$$;

revoke execute on function public.club_finance_waive_charge(uuid,numeric,text) from public, anon;
grant execute on function public.club_finance_waive_charge(uuid,numeric,text) to authenticated;
-- Manual recording already supplies a per-attempt reference for transport recovery.
-- Preserve legacy unkeyed payments and allow distinct payments with the same customer memo.
create unique index club_manual_payment_request_once
    on public.club_finance_payments(organisation_id, gateway_ref)
    where gateway_provider='tournamenthq_manual' and nullif(btrim(gateway_ref),'') is not null;

-- Lock both parents before reading totals. A second allocation must see the first commit.
create or replace function public.club_finance_validate_allocation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
    payment_org uuid;
    payment_amount numeric(12,2);
    charge_org uuid;
    charge_amount numeric(12,2);
    charge_legacy_paid numeric(12,2);
    charge_waived numeric(12,2);
    allocated_total numeric(12,2);
    charge_allocated_total numeric(12,2);
begin
    select organisation_id, amount
    into payment_org, payment_amount
    from public.club_finance_payments
    where id = new.payment_id and organisation_id = new.organisation_id for update;

    select organisation_id, amount_due, legacy_paid_amount, waived_amount
    into charge_org, charge_amount, charge_legacy_paid, charge_waived
    from public.club_player_charges
    where id = new.charge_id and organisation_id = new.organisation_id for update;

    if payment_org is null or charge_org is null then
        raise exception 'Payment or charge does not exist.';
    end if;

    if new.organisation_id <> payment_org
       or new.organisation_id <> charge_org then
        raise exception 'Payment allocation organisation mismatch.';
    end if;

    select coalesce(sum(amount), 0)
    into allocated_total
    from public.club_finance_payment_allocations
    where payment_id = new.payment_id
      and id <> coalesce(new.id, '00000000-0000-0000-0000-000000000000'::uuid);

    if allocated_total + new.amount > payment_amount then
        raise exception 'Allocated amount exceeds the payment amount.';
    end if;

    select coalesce(sum(amount), 0)
    into charge_allocated_total
    from public.club_finance_payment_allocations
    where charge_id = new.charge_id
      and id <> coalesce(new.id, '00000000-0000-0000-0000-000000000000'::uuid);

    if charge_allocated_total + new.amount > greatest(
        charge_amount - charge_legacy_paid - charge_waived,
        0
    ) then
        raise exception 'Allocated amount exceeds the outstanding charge balance.';
    end if;

    return new;
end;
$$;
notify pgrst,'reload schema';
commit;
