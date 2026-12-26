begin;

-- A claim is evidence submitted by staff, never a receipt or gateway transaction.
create table public.club_manual_claims (
    id uuid primary key default gen_random_uuid(),
    organisation_id uuid not null references public.organisations(id) on delete cascade,
    charge_id uuid not null references public.club_player_charges(id),
    team_id uuid not null,
    season_id uuid not null,
    player_id uuid not null,
    submitted_by uuid not null,
    submitted_at timestamptz not null default now(),
    method text not null check (method in ('cash','bank_transfer')),
    reference text not null check (length(btrim(reference)) between 1 and 100),
    amount numeric(12,2) not null check (amount > 0),
    currency text not null,
    received_on date not null,
    status text not null default 'pending' check (status in ('pending','approved','rejected')),
    reviewed_by uuid check (reviewed_by <> submitted_by),
    reviewed_at timestamptz,
    decision_note text,
    payment_id uuid unique references public.club_finance_payments(id),
    check ((status = 'approved') = (payment_id is not null)),
    check ((status = 'pending') = (reviewed_by is null))
);
create unique index club_manual_claim_pending on public.club_manual_claims(charge_id) where status='pending';
create unique index club_manual_claim_ref on public.club_manual_claims(organisation_id,lower(reference))
    where status <> 'rejected';
alter table public.club_manual_claims enable row level security;
revoke all on public.club_manual_claims from public,anon,authenticated,service_role;
grant select on public.club_manual_claims to authenticated;
create policy claim_read on public.club_manual_claims for select to authenticated
    using (public.club_finance_has_team_access(organisation_id,team_id));
create trigger claim_audit after insert or update on public.club_manual_claims
    for each row execute function public.club_finance_audit_trigger('manual_claim');

create function public.submit_manual_claim(p_org uuid,p_charge uuid,p_method text,p_reference text,
    p_amount numeric,p_currency text,p_received date) returns uuid
language plpgsql security definer set search_path='' as $$
declare
    c public.club_player_charges%rowtype;
    claim uuid;
begin
    select * into c from public.club_player_charges
    where id=p_charge and organisation_id=p_org and public.club_finance_has_team_access(p_org,team_id)
    for update;
    if not found or auth.uid() is null then raise insufficient_privilege; end if;
    if p_received > current_date or p_amount <= 0 or p_amount > c.amount_due-c.amount_paid-c.waived_amount
        or p_currency is distinct from c.currency or not exists (
            select from public.organisations where id=p_org and coalesce(nullif(currency,''),'GBP')=c.currency
        ) then raise exception 'Check the date, currency and outstanding balance'; end if;
    perform public.club_finance_validate_amount(c.currency,p_amount);
    insert into public.club_manual_claims(organisation_id,charge_id,team_id,season_id,player_id,
        submitted_by,method,reference,amount,currency,received_on)
    values(p_org,c.id,c.team_id,c.season_id,c.player_id,auth.uid(),p_method,btrim(p_reference),p_amount,c.currency,p_received)
    returning id into claim;
    return claim;
end $$;

create function public.review_manual_claim(p_org uuid,p_claim uuid,p_approve boolean,p_note text)
returns uuid language plpgsql security definer set search_path='' as $$
declare
    r public.club_manual_claims%rowtype;
    c public.club_player_charges%rowtype;
    payment uuid;
begin
    if auth.uid() is null or public.club_finance_has_full_access(p_org) is not true then raise insufficient_privilege; end if;
    select * into r from public.club_manual_claims where id=p_claim and organisation_id=p_org for update;
    if not found or r.submitted_by=auth.uid() then raise insufficient_privilege; end if;
    if r.status <> 'pending' or p_approve is null or length(coalesce(btrim(p_note),'')) not between 1 and 240
        then raise exception 'A pending claim and review note are required'; end if;
    if p_approve then
        select * into c from public.club_player_charges where id=r.charge_id and organisation_id=p_org for update;
        if not found or (c.team_id,c.season_id,c.player_id,c.currency) is distinct from
            (r.team_id,r.season_id,r.player_id,r.currency) or r.amount > c.amount_due-c.amount_paid-c.waived_amount
            then raise exception 'The charge changed. Reconcile before approval'; end if;
        perform 1 from public.organisations where id=p_org and coalesce(nullif(currency,''),'GBP')=r.currency for share;
        if not found then raise exception 'Club currency changed'; end if;
        if exists (select from public.club_finance_payments where organisation_id=p_org
            and lower(btrim(payment_reference))=lower(r.reference) and status not in ('failed','cancelled'))
            then raise exception 'Reference already recorded'; end if;
        payment := public.club_finance_record_payment(p_org,c.season_id,c.team_id,c.payer_id,c.player_id,
            null,r.amount,r.currency,r.received_on,r.method,'recorded',null,null,r.reference,
            'Approved manual claim '||r.id,jsonb_build_array(jsonb_build_object('chargeId',c.id,'amount',r.amount)));
        if payment is null then raise exception 'Payment could not be recorded'; end if;
    end if;
    update public.club_manual_claims set status=case when p_approve then 'approved' else 'rejected' end,
        payment_id=payment,reviewed_by=auth.uid(),reviewed_at=now(),decision_note=btrim(p_note)
        where id=r.id;
    return payment;
end $$;
revoke all on function public.submit_manual_claim(uuid,uuid,text,text,numeric,text,date),
    public.review_manual_claim(uuid,uuid,boolean,text) from public,anon,service_role;
grant execute on function public.submit_manual_claim(uuid,uuid,text,text,numeric,text,date),
    public.review_manual_claim(uuid,uuid,boolean,text) to authenticated;
notify pgrst,'reload schema';
commit;
