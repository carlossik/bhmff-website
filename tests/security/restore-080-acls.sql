do $$ begin
    if current_setting('thq.synthetic_stack',true) is distinct from '080' then
        raise exception 'Use only the rollback-only disposable acceptance runner';
    end if;
end $$;
-- Disposable 080 restores include blanket default grants. Reproduce the
-- inspected owner ACLs only inside the transaction rolled back by each test.
revoke all on public.admin_notifications from public,anon,authenticated;
grant select,update(read_at) on public.admin_notifications to authenticated;
revoke execute on function public.has_customer_communications_membership(uuid,boolean) from public,anon;
revoke all on public.players,public.coaches from public,anon,authenticated;
grant select,insert,update,delete on public.players,public.coaches to authenticated;
revoke all on public.participant_representative_assignments from authenticated;
grant select on public.participant_representative_assignments to authenticated;
insert into public.communication_templates(organisation_id,code,name,category,message_class,
    subject_template,body_template,variables,provider_template_refs,system_defined,active)
select null,'fixture_shared_notice','Synthetic notice','finance','service','Fixture','Fixture',
    '[]'::jsonb,'{}'::jsonb,true,true
where not exists(select 1 from public.communication_templates where organisation_id is null and system_defined);
revoke execute on function public.support_centre(text,uuid,uuid,text,text,text) from public,anon;
