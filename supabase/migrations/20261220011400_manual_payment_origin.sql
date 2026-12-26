begin;
-- Existing rows retain their provenance. A future provider writer requires a
-- separately reviewed, verified settlement path, never a client-supplied label.
create function public.protect_manual_payment_origin() returns trigger
language plpgsql set search_path='' as $$
begin
    if tg_op='UPDATE' then
        if (old.gateway_provider,old.gateway_ref) is distinct from (new.gateway_provider,new.gateway_ref) then
            raise exception 'Payment origin is immutable' using errcode='22023';
        end if;
        return new;
    end if;
    -- Independent claim approval in 090 supplies no gateway fields.
    if new.gateway_provider is null and new.gateway_ref is null then return new; end if;
    if new.gateway_provider is distinct from 'tournamenthq_manual'
        or nullif(btrim(new.gateway_ref),'') is null or new.gateway_ref<>btrim(new.gateway_ref)
    then raise exception 'Manual payments require a manual origin and retry reference' using errcode='22023'; end if;
    return new;
end $$;
revoke all on function public.protect_manual_payment_origin() from public,anon,authenticated,service_role;
create trigger protect_manual_payment_origin before insert or update of gateway_provider,gateway_ref
on public.club_finance_payments for each row execute function public.protect_manual_payment_origin();
commit;
