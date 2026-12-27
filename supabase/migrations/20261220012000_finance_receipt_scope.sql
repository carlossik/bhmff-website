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

-- Do not let authorised clients replace or delete content-addressed evidence via Storage.
create policy finance_receipt_immutable_update on storage.objects as restrictive for update to authenticated
    using (bucket_id <> 'club-finance-receipts' or name !~ '^[0-9a-f-]{36}/receipt-[0-9a-f]{64}$')
    with check (bucket_id <> 'club-finance-receipts' or name !~ '^[0-9a-f-]{36}/receipt-[0-9a-f]{64}$');
create policy finance_receipt_immutable_delete on storage.objects as restrictive for delete to authenticated
    using (bucket_id <> 'club-finance-receipts' or name !~ '^[0-9a-f-]{36}/receipt-[0-9a-f]{64}$');

commit;
