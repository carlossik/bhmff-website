-- Run only against a disposable baseline with 126 and 127 applied.
begin;
do $$
begin
    if exists(select from public.organisations) then
        raise exception 'Expected an empty disposable database';
    end if;
end $$;
insert into auth.users(id,email) values ('00000000-0000-4000-8000-000000000099','managed-wa@example.invalid');
insert into public.profiles(id,active) values ('00000000-0000-4000-8000-000000000099',true)
    on conflict(id) do update set active=true;

do $$
declare
    a uuid := '00000000-0000-4000-8000-000000000099';
    o uuid;
    c uuid;
    t uuid;
    msg uuid;
    r uuid;
    d uuid;
    other_o uuid;
    other_c uuid;
    other_t uuid;
    other_d uuid;
    recipient text := '+447700900001';
    operation uuid := gen_random_uuid();
    finance_operation uuid := gen_random_uuid();
    finance_message uuid;
    finance_recipient uuid;
    finance_delivery uuid;
    exact_pair boolean := exists(select from pg_constraint where conname='organisation_whatsapp_connections_thq_managed_phone_check');
    waba text := case when exact_pair then '1069738962552805' else '10' end;
    phone text := case when exact_pair then '1554386651091775' else '20' end;
begin
    for i in 1..2 loop
        o := gen_random_uuid();
        insert into public.organisations(id,name,slug,organisation_type,status,enabled_modules)
            values(o,'Synthetic club '||i,o::text,'club','active',array['Communications']);
        insert into public.organisation_memberships(organisation_id,user_id,role,active) values(o,a,'super_admin',true);
        insert into public.managed_whatsapp_inbound_bindings(organisation_id,waba_id,phone_number_id,outbound_active)
            values(o,waba,phone,true);
        insert into public.communication_contacts(organisation_id,subject_type,display_name,whatsapp_e164,operational_whatsapp_enabled)
            values(o,'official','Synthetic official',recipient,true) returning id into c;
        insert into public.whatsapp_workspace_templates(
            organisation_id,waba_id,name,locale,draft,local_state,provider_id,provider_state,provider_category,synced_at
        ) values(o,waba,'fixture_update','en_GB','{}','submitted',(100+i)::text,'APPROVED','UTILITY',now()) returning id into t;
        insert into public.managed_whatsapp_template_authorisations
            (organisation_id,waba_id,phone_number_id,template_id,template_revision,approved_by)
            values(o,waba,phone,t,1,a);
        insert into public.managed_whatsapp_recipient_permissions
            (organisation_id,waba_id,phone_number_id,contact_id,recipient,consent_at,evidence_reference,recorded_by)
            values(o,waba,phone,c,recipient,now()-interval '1 day',gen_random_uuid(),a);
        insert into public.communication_messages(organisation_id,body_template)
            values(o,'Synthetic message') returning id into msg;
        insert into public.communication_recipients(message_id,organisation_id,contact_id,recipient_name,whatsapp_e164)
            values(msg,o,c,'Synthetic official',recipient) returning id into r;
        insert into public.communication_deliveries(
            organisation_id,message_id,recipient_id,channel,provider,whatsapp_phone_number_id,whatsapp_waba_id,
            whatsapp_template_name,whatsapp_template_language
        ) values(o,msg,r,'whatsapp','meta',phone,waba,'fixture_update','en_GB') returning id into d;
        if i=1 then other_o:=o; other_c:=c; other_t:=t; other_d:=d; end if;
    end loop;
    if public.claim_managed_whatsapp_dispatch(o,a,operation,d,c,waba,phone,recipient,t,1,'en_US')
       or public.claim_managed_whatsapp_dispatch(o,a,operation,d,c,waba,phone,recipient,other_t,1,'en_GB')
       or public.claim_managed_whatsapp_dispatch(o,a,operation,d,c,waba,phone,recipient,t,2,'en_GB') then
        raise exception 'Cross-club, language or revision bypass';
    end if;
    if not public.record_managed_whatsapp_stop(waba,phone,'synthetic-stop',recipient,now()-interval '1 hour')
       or public.record_managed_whatsapp_stop(waba,phone,'synthetic-stop',recipient,now())
       or public.claim_managed_whatsapp_dispatch(o,a,operation,d,c,waba,phone,recipient,t,1,'en_GB')
       or public.claim_managed_whatsapp_dispatch(other_o,a,operation,other_d,other_c,waba,phone,recipient,other_t,1,'en_GB') then
        raise exception 'Unquoted STOP or replay failed to suppress both clubs';
    end if;
    update public.managed_whatsapp_recipient_permissions set consent_at=now(),evidence_reference=gen_random_uuid()
      where organisation_id=o and contact_id=c;
    if public.claim_managed_whatsapp_dispatch(other_o,a,operation,other_d,other_c,waba,phone,recipient,other_t,1,'en_GB')
       or not public.claim_managed_whatsapp_dispatch(o,a,operation,d,c,waba,phone,recipient,t,1,'en_GB')
       or public.claim_managed_whatsapp_dispatch(o,a,operation,d,c,waba,phone,recipient,t,1,'en_GB')
       or public.claim_managed_whatsapp_dispatch(o,a,gen_random_uuid(),d,c,waba,phone,recipient,t,1,'en_GB') then
        raise exception 'Re-consent or duplicate protection failed';
    end if;
    if (select count(*) from public.managed_whatsapp_dispatch_claims)<>1
       or (select count(*) from public.managed_whatsapp_stop_events)<>1
       or has_table_privilege('authenticated','public.managed_whatsapp_stop_events','select')
       or has_function_privilege('authenticated','public.claim_managed_whatsapp_dispatch(uuid,uuid,uuid,uuid,uuid,text,text,text,uuid,integer,text)','execute') then
        raise exception 'Unexpected audit or permission outcome';
    end if;
    if exact_pair then
        begin
            insert into public.managed_whatsapp_inbound_bindings(organisation_id,waba_id,phone_number_id)
                values(o,waba,'1338033572733418');
            raise exception 'Legacy Platform sender accepted as a managed assignment';
        exception when check_violation then null;
        end;
        begin
            insert into public.managed_whatsapp_inbound_bindings(organisation_id,waba_id,phone_number_id)
                values(o,'10',phone);
            raise exception 'New sender accepted with mismatched WABA';
        exception when check_violation then null;
        end;
        update public.communication_deliveries set provider_message_id='wamid.thq72' where id=d;
        if public.route_workspace_whatsapp_reply(waba,phone,'wamid.thq72.reply','wamid.thq72',recipient,'Synthetic reply',now(),null,null)
                is distinct from 'routed' then
            raise exception 'Exact managed sender quoted reply was not routed';
        end if;
        if not exists (select from public.organisation_whatsapp_replies where provider_message_id='wamid.thq72.reply'
                and organisation_id=o and phone_number_id=phone and historical_waba_id=waba)
            or exists (select from public.organisation_whatsapp_replies where provider_message_id='wamid.thq72.reply' and organisation_id=other_o)
            or public.route_workspace_whatsapp_reply(waba,phone,'wamid.thq72.reply','wamid.thq72',recipient,'Synthetic reply',now(),null,null)
                is distinct from 'duplicate' then
            raise exception 'Exact managed sender quoted reply did not preserve attribution and tenant isolation';
        end if;
    end if;
    if to_regprocedure('public.reserve_managed_whatsapp_operation(uuid,uuid,uuid,uuid,text)') is not null then
        if public.reserve_managed_whatsapp_operation(o,a,operation,other_c,repeat('a',64))->>'state'<>'denied'
           or public.reserve_managed_whatsapp_operation(o,a,operation,c,repeat('a',64))->>'state'<>'reserved' then
            raise exception 'Operation reservation accepted a foreign contact or denied its owner';
        end if;
        update public.communication_deliveries set status='accepted' where id=d;
        if public.reserve_managed_whatsapp_operation(o,a,operation,c,repeat('a',64)) is distinct from
                jsonb_build_object('state','replay','messageId',msg,'deliveryStatus','accepted')
           or public.reserve_managed_whatsapp_operation(o,a,operation,c,repeat('b',64))->>'state'<>'conflict'
           or (select count(*) from public.managed_whatsapp_operations)<>1 then
            raise exception 'Replay did not return the original state or allowed a changed request';
        end if;
        begin
            execute 'set local role service_role';
            update public.communication_recipients set contact_id=other_c where id=r and organisation_id=o;
            raise exception 'Service role wrote a cross-tenant recipient contact';
        exception when foreign_key_violation then
            reset role;
        end;
        if (select contact_id from public.communication_recipients where id=r) is distinct from c then
            raise exception 'The original contact was not preserved';
        end if;
    end if;

    if to_regprocedure('public.link_dedicated_finance_whatsapp_delivery(uuid,uuid,uuid)') is not null then
        insert into public.communication_messages(organisation_id,body_template,source_type,source_id)
            values(o,'Synthetic Finance reminder','club_finance_whatsapp_reminder',finance_operation)
            returning id into finance_message;
        insert into public.communication_recipients(message_id,organisation_id,contact_id,recipient_name,whatsapp_e164)
            values(finance_message,o,c,'Synthetic official',recipient) returning id into finance_recipient;
        insert into public.communication_deliveries(organisation_id,message_id,recipient_id,channel,provider,status)
            values(o,finance_message,finance_recipient,'whatsapp','meta','queued') returning id into finance_delivery;

        if public.reserve_managed_whatsapp_operation(o,a,finance_operation,c,repeat('d',64))->>'state'<>'reserved'
           or public.link_dedicated_finance_whatsapp_delivery(o,finance_operation,other_d)
           or public.link_dedicated_finance_whatsapp_delivery(o,finance_operation,d)
           or has_function_privilege('authenticated','public.link_dedicated_finance_whatsapp_delivery(uuid,uuid,uuid)','execute')
           or has_function_privilege('anon','public.link_dedicated_finance_whatsapp_delivery(uuid,uuid,uuid)','execute') then
            raise exception 'Dedicated Finance reservation or isolation failed';
        end if;
        if not public.link_dedicated_finance_whatsapp_delivery(o,finance_operation,finance_delivery)
           or public.link_dedicated_finance_whatsapp_delivery(o,finance_operation,finance_delivery)
           or public.reserve_managed_whatsapp_operation(o,a,finance_operation,c,repeat('d',64))->>'deliveryStatus'<>'queued' then
            raise exception 'Dedicated Finance link or pending replay failed';
        end if;
        update public.communication_deliveries set status='accepted' where id=finance_delivery;
        if public.reserve_managed_whatsapp_operation(o,a,finance_operation,c,repeat('d',64)) is distinct from
                jsonb_build_object('state','replay','messageId',finance_message,'deliveryStatus','accepted')
           or public.reserve_managed_whatsapp_operation(o,a,finance_operation,c,repeat('e',64))->>'state'<>'conflict'
           or (select count(*) from public.managed_whatsapp_dispatch_claims)<>1
           or (select count(*) from public.communication_deliveries where message_id=finance_message)<>1 then
            raise exception 'Dedicated Finance replay did not preserve the original outcome and history';
        end if;
    end if;
end $$;
rollback;
