begin;
-- Explicit grants inherited at function creation can survive REVOKE FROM PUBLIC.
revoke execute on function public.can_read_admin_notification(uuid,text,uuid) from anon,public;
do $$
begin
    if has_function_privilege('anon','public.can_read_admin_notification(uuid,text,uuid)','EXECUTE')
       or not has_function_privilege('authenticated','public.can_read_admin_notification(uuid,text,uuid)','EXECUTE')
    then raise exception 'Unexpected notification helper grants'; end if;
end $$;
commit;
