begin;

-- A detached object stays in the private bucket. Neither ordinary retrieval nor
-- subsequent attachment may resurrect it. Retention/deletion is a separate decision.
create table public.finance_retired_receipts (
    object_key text primary key,
    expense_id uuid not null references public.club_finance_expenses(id) on delete restrict,
    organisation_id uuid not null,
    actor uuid not null,
    retired_at timestamptz not null default now(),
    correction_tx bigint not null default txid_current()
);
alter table public.finance_retired_receipts enable row level security;
revoke all on public.finance_retired_receipts from public,anon,authenticated,service_role;
grant select,insert on public.finance_retired_receipts to service_role;

create function public.finance_receipt_visible(p_key text)
returns boolean language sql stable security definer set search_path='' as $$
    -- This helper is also callable as an RPC. Give the same answer for
    -- retired and unknown keys outside the caller's Finance scope.
    select case when public.club_finance_has_full_access(
        case when split_part(p_key,'/',1) ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
            then split_part(p_key,'/',1)::uuid end
    ) is true then
        not exists(select from public.finance_retired_receipts where object_key=p_key)
    else false end
$$;
revoke all on function public.finance_receipt_visible(text) from public,anon;
grant execute on function public.finance_receipt_visible(text) to authenticated;
create policy finance_hide_retired_receipts on storage.objects as restrictive for select to authenticated
    using (bucket_id <> 'club-finance-receipts' or public.finance_receipt_visible(name));

-- Keep 120's invoker checks. Only a transaction retiring this exact association
-- under the service role may change it. Replacements still pass all insert checks.
create or replace function public.guard_finance_expense_receipt()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
    if tg_op = 'DELETE' then
        if old.receipt_url is not null then
            raise exception 'Retain attached expenses. Use the audited status workflow.' using errcode='23514';
        end if;
        return old;
    end if;
    if tg_op = 'UPDATE' then
        if old.receipt_url is not null and (
            new.receipt_url is distinct from old.receipt_url
            or new.organisation_id is distinct from old.organisation_id
            or new.id is distinct from old.id
        ) then
            if current_user <> 'service_role' or new.id is distinct from old.id
               or new.organisation_id is distinct from old.organisation_id then
                raise exception 'Attached receipt evidence cannot be changed' using errcode='23514';
            end if;
            if not exists(select from public.finance_retired_receipts r
                where r.object_key=old.receipt_url and r.expense_id=old.id and r.organisation_id=old.organisation_id
                  and r.actor=auth.uid() and r.correction_tx=txid_current()) then
                raise exception 'Use the audited correction workflow' using errcode='23514';
            end if;
        end if;
        if new.receipt_url is not distinct from old.receipt_url then return new; end if;
    end if;
    if new.receipt_url is null then return new; end if;
    if current_user <> 'service_role' or auth.uid() is null
       or public.club_finance_has_full_access(new.organisation_id) is not true then
        raise exception 'Use the validated receipt workflow' using errcode='42501';
    end if;
    perform pg_advisory_xact_lock(hashtextextended(new.receipt_url,125));
    if new.receipt_url !~ ('^' || new.organisation_id::text || '/receipt-[0-9a-f]{64}$')
       or exists(select from public.finance_retired_receipts where object_key=new.receipt_url)
       or not exists (select 1 from storage.objects o
          where o.bucket_id='club-finance-receipts' and o.name=new.receipt_url) then
        raise exception 'Receipt unavailable' using errcode='23514';
    end if;
    return new;
end;
$$;

create function public.correct_validated_finance_receipt(
    p_actor uuid,p_org uuid,p_expense uuid,p_expected text,p_next text
) returns uuid language plpgsql security invoker set search_path='' as $$
declare
    previous_sub text:=current_setting('request.jwt.claim.sub',true);
    prior_id uuid;
    next_id uuid;
begin
    if current_user <> 'service_role' or p_actor is null or p_org is null or p_expense is null then
        raise insufficient_privilege;
    end if;
    perform set_config('request.jwt.claim.sub',p_actor::text,true);
    if auth.uid() is distinct from p_actor or public.club_finance_has_full_access(p_org) is not true then
        raise insufficient_privilege;
    end if;
    perform from public.club_finance_expenses
        where id=p_expense and organisation_id=p_org and receipt_url=p_expected
          and split_part(receipt_url,'/',1)=p_org::text and status<>'void' for update;
    if not found or p_next=p_expected then raise exception 'Refresh expense' using errcode='23514'; end if;
    perform pg_advisory_xact_lock(hashtextextended(p_expected,125));
    select id into strict prior_id from storage.objects where bucket_id='club-finance-receipts' and name=p_expected;
    if exists(select from public.club_finance_expenses where receipt_url=p_expected and id<>p_expense) then
        raise exception 'Shared legacy document requires review' using errcode='23514';
    end if;
    if p_next is not null then
        select id into strict next_id from storage.objects where bucket_id='club-finance-receipts' and name=p_next;
    end if;
    insert into public.finance_retired_receipts(object_key,expense_id,organisation_id,actor)
        values(p_expected,p_expense,p_org,p_actor);
    update public.club_finance_expenses set receipt_url=p_next
        where id=p_expense and organisation_id=p_org and receipt_url=p_expected;
    if not found then raise exception 'Refresh expense'; end if;
    insert into public.club_finance_audit_log(organisation_id,user_id,action,entity_type,entity_id,before_state,after_state)
        values(p_org,p_actor,case when p_next is null then 'receipt_removed' else 'receipt_replaced' end,
            'club_finance_expenses',p_expense,jsonb_build_object('object_id',prior_id),jsonb_build_object('object_id',next_id));
    perform set_config('request.jwt.claim.sub',coalesce(previous_sub,''),true);
    return p_expense;
end;
$$;
revoke all on function public.correct_validated_finance_receipt(uuid,uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function public.correct_validated_finance_receipt(uuid,uuid,uuid,text,text) to service_role;
commit;
