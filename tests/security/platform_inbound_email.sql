begin;
set local role service_role;
insert into public.platform_inbound_email(provider_id,message_id,reference_ids,sender,recipients,subject,received_at)
values
 ('66c2584a-8a15-4f62-8191-000000000001','<root@example.invalid>','{}','fixture@example.invalid',array['test@iezoruakro.resend.app'],'One',now()),
 ('66c2584a-8a15-4f62-8191-000000000002','<reply@example.invalid>',array['<root@example.invalid>'],'fixture@example.invalid',array['test@iezoruakro.resend.app'],'Two',now())
on conflict (provider_id) do nothing;
insert into public.platform_inbound_email(provider_id,sender,recipients,subject,received_at)
values ('66c2584a-8a15-4f62-8191-000000000002','fixture@example.invalid',array['test@iezoruakro.resend.app'],'Duplicate',now())
on conflict (provider_id) do nothing;
do $check$
begin
    if (select count(distinct thread_key) from public.platform_inbound_email where sender = 'fixture@example.invalid') <> 1
       or (select subject from public.platform_inbound_email where provider_id = '66c2584a-8a15-4f62-8191-000000000002') <> 'Two' then
        raise exception 'Inbound threading or duplicate handling failed';
    end if;
    if has_table_privilege('authenticated','public.platform_inbound_email','select')
       or has_table_privilege('anon','public.platform_inbound_email','select')
       or has_table_privilege('authenticated','public.platform_inbound_email_read','insert')
       or not (select bool_and(relrowsecurity) from pg_class where oid in (
         'public.platform_inbound_email'::regclass, 'public.platform_inbound_email_read'::regclass)) then
        raise exception 'Inbound access isolation failed';
    end if;
end;
$check$;
rollback;
