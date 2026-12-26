-- Synthetic 080 stack after rec-staff-auth --claims --private-requests.
-- The read-only transaction rejects writes even if a definer RPC attempts them.
begin read only;
do $$
declare
    item public.finance_request_issues%rowtype;
    actor uuid;
    snapshot jsonb;
    n int;
    messages bigint;
    payments bigint;
    financial bigint;
    total bigint;
begin
    if current_setting('track_counts') <> 'on' then raise exception 'Counters disabled'; end if;
    select i.* into strict item from public.finance_request_issues i
        join public.club_player_charges c on c.id=i.charge_id
        where c.payment_status in ('not_due','due','part_paid') order by i.issued_at desc limit 1;
    select m.user_id into strict actor from public.organisation_memberships m join public.profiles p on p.id=m.user_id
        where m.organisation_id=item.organisation_id and m.active and p.active and m.role='super_admin' limit 1;
    perform set_config('request.jwt.claim.sub',actor::text,true);
    set local role authenticated;
    for n in 1..3 loop
        snapshot:=public.finance_request_preview(item.organisation_id,item.charge_id);
        if snapshot->>'reference' is distinct from item.reference then raise exception 'No valid preview'; end if;
    end loop;
    reset role;
    with changes as (
        select relname,n_tup_ins+n_tup_upd+n_tup_del as writes
        from pg_stat_xact_user_tables where schemaname='public'
    )
    select sum(writes) filter(where relname in ('communication_messages','communication_deliveries')),
           sum(writes) filter(where relname='club_finance_payments'),
           sum(writes) filter(where relname ~ '^(finance_|club_finance_|club_manual_claims|club_player_charges)'),
           sum(writes)
        into messages,payments,financial,total from changes;
    if total is distinct from 0 or messages is distinct from 0 or payments is distinct from 0 or financial is distinct from 0
    then raise exception 'Unexpected preview writes or missing counters'; end if;
end $$;
rollback;
select 'FIN-008 authenticated read-only RPC x3: messages 0, payments 0, financial writes 0, all public writes 0';
