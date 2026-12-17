begin;

revoke execute on function public.has_customer_communications_membership(uuid, boolean) from anon, public;
grant execute on function public.has_customer_communications_membership(uuid, boolean) to authenticated;

do $verify$
declare helper regprocedure := 'public.has_customer_communications_membership(uuid,boolean)'::regprocedure;
begin
    if has_function_privilege('anon', helper, 'EXECUTE')
       or not has_function_privilege('authenticated', helper, 'EXECUTE')
       or not has_function_privilege('service_role', helper, 'EXECUTE')
       or not exists (
          select 1 from pg_proc p where p.oid = helper
          and has_function_privilege(p.proowner, p.oid, 'EXECUTE')
       ) then
        raise exception 'Unexpected customer communications helper privileges';
    end if;
end $verify$;

commit;
