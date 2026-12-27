begin;

-- Qualify the outer object key. The old subquery bound name to organisations.name.
-- Keep the private bucket and the existing active Finance membership requirement.
alter policy club_finance_receipts_select on storage.objects
using (
    bucket_id = 'club-finance-receipts'
    and exists (
        select 1 from public.organisations o
        where o.id::text = (storage.foldername(storage.objects.name))[1]
          and public.club_finance_has_full_access(o.id)
    )
);

alter policy club_finance_receipts_insert on storage.objects
with check (
    bucket_id = 'club-finance-receipts'
    and exists (
        select 1 from public.organisations o
        where o.id::text = (storage.foldername(storage.objects.name))[1]
          and public.club_finance_has_full_access(o.id)
    )
);

alter policy club_finance_receipts_update on storage.objects
using (
    bucket_id = 'club-finance-receipts'
    and exists (
        select 1 from public.organisations o
        where o.id::text = (storage.foldername(storage.objects.name))[1]
          and public.club_finance_has_full_access(o.id)
    )
)
with check (
    bucket_id = 'club-finance-receipts'
    and exists (
        select 1 from public.organisations o
        where o.id::text = (storage.foldername(storage.objects.name))[1]
          and public.club_finance_has_full_access(o.id)
    )
);

alter policy club_finance_receipts_delete on storage.objects
using (
    bucket_id = 'club-finance-receipts'
    and exists (
        select 1 from public.organisations o
        where o.id::text = (storage.foldername(storage.objects.name))[1]
          and public.club_finance_has_full_access(o.id)
    )
);

-- Only new content-addressed receipts. Legacy document references stay untouched.
create unique index club_finance_expenses_receipt_once
    on public.club_finance_expenses (organisation_id, receipt_url)
    where receipt_url ~ '^[0-9a-f-]{36}/receipt-[0-9a-f]{64}$';

-- A valid-looking key is not proof that the bytes passed Edge validation.
-- The caller role is checked by an invoker trigger, never a client-set flag.
revoke truncate, trigger on public.club_finance_expenses from public, anon, authenticated;

create function public.guard_finance_expense_receipt()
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
            raise exception 'Attached receipt evidence cannot be changed' using errcode='23514';
        end if;
        if new.receipt_url is not distinct from old.receipt_url then
            return new;
        end if;
    end if;
    if new.receipt_url is null then return new; end if;

    if current_user <> 'service_role' or auth.uid() is null
       or public.club_finance_has_full_access(new.organisation_id) is not true then
        raise exception 'Use the validated receipt workflow' using errcode='42501';
    end if;
    if new.receipt_url !~ ('^' || new.organisation_id::text || '/receipt-[0-9a-f]{64}$')
       or not exists (select 1 from storage.objects o
          where o.bucket_id='club-finance-receipts' and o.name=new.receipt_url) then
        raise exception 'Receipt unavailable' using errcode='23514';
    end if;
    return new;
end;
$$;
revoke all on function public.guard_finance_expense_receipt() from public, anon, authenticated, service_role;
create trigger guard_finance_expense_receipt before insert or update or delete
    on public.club_finance_expenses for each row execute function public.guard_finance_expense_receipt();

-- Only the expenses handler, after validating the user's JWT, file signature,
-- size and club-scoped digest, supplies the actor and the validated key.
-- A null payload is attach-only. Never upsert or fall back to a new expense.
create function public.commit_validated_finance_receipt(
    p_actor uuid, p_org uuid, p_expense uuid, p_path text, p_create jsonb
) returns uuid language plpgsql security invoker set search_path = '' as $$
declare
    saved_id uuid;
    original_sub text := current_setting('request.jwt.claim.sub',true);
    item public.club_finance_expenses%rowtype;
begin
    if current_user <> 'service_role' or p_actor is null or p_org is null
       or p_expense is null or p_path is null then
        raise insufficient_privilege;
    end if;
    -- Transaction-local identity for existing membership checks and audit triggers.
    perform set_config('request.jwt.claim.sub',p_actor::text,true);
    if auth.uid() is distinct from p_actor or public.club_finance_has_full_access(p_org) is not true then
        raise insufficient_privilege;
    end if;
    if p_create is null then
        update public.club_finance_expenses set receipt_url=p_path
          where id=p_expense and organisation_id=p_org and receipt_url is null
          returning id into saved_id;
        if saved_id is null then
            raise exception 'Expense unavailable or already attached' using errcode='23514';
        end if;
    else
        item := jsonb_populate_record(null::public.club_finance_expenses,p_create);
        insert into public.club_finance_expenses (
            id,organisation_id,season_id,team_id,fixture_id,official_payment_id,account_id,
            category_id,supplier_name,description,amount,tax_amount,expense_date,status,
            payment_method,payment_reference,receipt_url,recurring,currency,notes,created_by
        ) values (
            p_expense,p_org,item.season_id,item.team_id,item.fixture_id,item.official_payment_id,item.account_id,
            item.category_id,item.supplier_name,item.description,item.amount,item.tax_amount,item.expense_date,item.status,
            item.payment_method,item.payment_reference,p_path,item.recurring,item.currency,item.notes,p_actor
        ) returning id into saved_id;
    end if;
    perform set_config('request.jwt.claim.sub',coalesce(original_sub,''),true);
    return saved_id;
end;
$$;
revoke all on function public.commit_validated_finance_receipt(uuid,uuid,uuid,text,jsonb)
    from public, anon, authenticated;
grant execute on function public.commit_validated_finance_receipt(uuid,uuid,uuid,text,jsonb) to service_role;

-- Record authorised preview requests, not a claim that the browser displayed the file.
create function public.finance_receipt_access(p_org uuid, p_expense uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare object_key text;
begin
    if auth.uid() is null or public.club_finance_has_full_access(p_org) is not true then
        raise exception 'Receipt unavailable' using errcode='42501';
    end if;
    select receipt_url into object_key from public.club_finance_expenses
        where id=p_expense and organisation_id=p_org
        and split_part(receipt_url,'/',1)=p_org::text;
    if object_key is null then raise exception 'Receipt unavailable' using errcode='42501'; end if;
    insert into public.club_finance_audit_log(organisation_id,user_id,action,entity_type,entity_id)
        values(p_org,auth.uid(),'receipt_preview_requested','club_finance_expenses',p_expense);
    return object_key;
end;
$$;
revoke all on function public.finance_receipt_access(uuid,uuid) from public,anon,service_role;
grant execute on function public.finance_receipt_access(uuid,uuid) to authenticated;

-- Protect the entire receipt bucket, including older keys and disputed files.
-- No client replacement, moves into the bucket, or deletion, even after a void.
create policy finance_receipt_immutable_update on storage.objects as restrictive for update to authenticated
    using (bucket_id <> 'club-finance-receipts')
    with check (bucket_id <> 'club-finance-receipts');
create policy finance_receipt_immutable_delete on storage.objects as restrictive for delete to authenticated
    using (bucket_id <> 'club-finance-receipts');

commit;
