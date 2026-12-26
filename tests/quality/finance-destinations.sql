-- Synthetic disposable database only. Roll back every fixture and decision.
begin;
do $$
declare
    session1 uuid:=gen_random_uuid();
    session2 uuid:=gen_random_uuid();
    org uuid;
    staff uuid;
    reviewer uuid;
    other_org uuid;
    route uuid;
    v uuid;
    j jsonb;
begin
    select a.organisation_id,a.user_id,m.user_id into strict org,staff,reviewer
    from public.club_finance_access a join public.organisation_memberships m using(organisation_id)
    join public.organisations o on o.id=a.organisation_id
    join public.organisation_memberships f on f.user_id=a.user_id and f.organisation_id=o.id
    join public.profiles p on p.id=f.user_id join public.profiles q on q.id=m.user_id
    where a.role in ('treasurer','finance_admin') and a.active and f.active and m.active and m.role='super_admin'
    and p.active and q.active and o.status='active' and o.organisation_type='club' and m.user_id<>a.user_id limit 1;
    select id into strict other_org from public.organisations where id<>org limit 1;
    insert into public.finance_verified_routes(organisation_id,provider,endpoint,currency,evidence_id,verified_by,valid_until)
    values(org,'Synthetic bank','https://bank.example/merchant','GBP','test-only',reviewer,now()+interval '1 day') returning id into route;
    begin
        insert into public.finance_verified_routes(organisation_id,provider,endpoint,currency,evidence_id,verified_by,valid_until)
        values(org,'Invalid','https://bank.example@evil.example/path','GBP','test-only',reviewer,now()+interval '1 day');
        raise exception 'Unsafe destination';
    exception when check_violation then null; end;
    insert into auth.sessions(id,user_id,created_at) values(session1,staff,now()),(session2,reviewer,now());
    set local role authenticated;
    perform set_config('request.jwt.claim.sub',staff::text,true);
    begin perform public.finance_links(other_org); raise exception 'Cross-tenant leak';
    exception when insufficient_privilege then null; end;
    begin perform endpoint from public.finance_verified_routes; raise exception 'Direct URL leak';
    exception when insufficient_privilege then null; end;
    begin perform public.finance_links(org,'propose',jsonb_build_object('route',route,'label','Stale'));
    raise exception 'No sign in'; exception when insufficient_privilege then null; end;
    perform set_config('request.jwt.claims',jsonb_build_object('session_id',session1,'sub',staff)::text,true);
    j:= public.finance_links(org,'propose',jsonb_build_object('route',route,'label','Default','url','https://evil.example/x'));
    if j::text like '%/merchant%' or j::text like '%evil%' then raise exception 'Substitution or leak'; end if;
    v:=(j->'links'->0->>'id')::uuid;
    begin perform public.finance_links(org,'approved',jsonb_build_object('id',v,'reason','self'));
    raise exception 'Self approval'; exception when raise_exception then if sqlerrm<>'Independent review required' then raise; end if; end;
    perform public.finance_links(org,'propose',jsonb_build_object('route',route,'label','Other'));
    perform set_config('request.jwt.claim.sub',reviewer::text,true);
    perform set_config('request.jwt.claims',jsonb_build_object('session_id',session2,'sub',reviewer)::text,true);
    j:=public.finance_links(org,'approved',jsonb_build_object('id',v,'reason','Verified'));
    begin perform public.finance_links(org,'approved',jsonb_build_object('id',j->'links'->0->>'id','reason','Conflict'));
    raise exception 'Duplicate default'; exception when raise_exception then if sqlerrm not like 'Suspend the current%' then raise; end if; end;
    j:=public.finance_links(org,'suspended',jsonb_build_object('id',v,'reason','Withdrawn'));
    if not exists(select 1 from jsonb_array_elements(j->'links') l where l->>'id'=v::text and l->>'state'='suspended' and jsonb_array_length(l->'history')=2) then raise exception 'History missing'; end if;
end $$;
rollback;
select 'FIN-003/004 passed';