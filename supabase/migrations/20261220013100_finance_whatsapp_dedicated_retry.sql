begin;

alter table public.managed_whatsapp_operations
    add column dedicated_delivery_id uuid unique references public.communication_deliveries(id) on delete set null;

-- Bind before the provider call. Only the reserved operation's own queued Finance
-- delivery may be recorded, and a second binding never succeeds.
create function public.link_dedicated_finance_whatsapp_delivery(p_org uuid,p_operation uuid,p_delivery uuid)
returns boolean language plpgsql security definer set search_path='' as $$
begin
    update public.managed_whatsapp_operations op set dedicated_delivery_id=p_delivery
    from public.communication_deliveries d
    join public.communication_recipients r on r.id=d.recipient_id and r.organisation_id=d.organisation_id
        and r.message_id=d.message_id
    join public.communication_messages m on m.id=d.message_id and m.organisation_id=d.organisation_id
    where op.organisation_id=p_org and op.operation_id=p_operation and op.dedicated_delivery_id is null
        and d.id=p_delivery and d.organisation_id=p_org and d.channel='whatsapp' and d.provider='meta'
        and d.status='queued' and r.contact_id=op.contact_id
        and m.source_type='club_finance_whatsapp_reminder'
        and m.source_id=p_operation;
    return found;
end;
$$;
revoke all on function public.link_dedicated_finance_whatsapp_delivery(uuid,uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.link_dedicated_finance_whatsapp_delivery(uuid,uuid,uuid) to service_role;

create or replace function public.reserve_managed_whatsapp_operation(
    p_org uuid,p_actor uuid,p_operation uuid,p_contact uuid,p_fingerprint text
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
    prior public.managed_whatsapp_operations;
    delivery record;
begin
    if not exists(select from public.communication_contacts c
        join public.organisations o on o.id=c.organisation_id and o.status='active'
        join public.organisation_memberships m on m.organisation_id=o.id and m.user_id=p_actor and m.active
            and m.role in ('super_admin','competition_manager')
        join public.profiles actor on actor.id=m.user_id and actor.active
        where c.id=p_contact and c.organisation_id=p_org and c.active and c.operational_whatsapp_enabled)
    then return jsonb_build_object('state','denied'); end if;
    insert into public.managed_whatsapp_operations(organisation_id,operation_id,contact_id,fingerprint)
    values(p_org,p_operation,p_contact,p_fingerprint) on conflict do nothing;
    if found then return jsonb_build_object('state','reserved'); end if;

    select * into strict prior from public.managed_whatsapp_operations
    where organisation_id=p_org and operation_id=p_operation;
    if prior.contact_id is distinct from p_contact or prior.fingerprint is distinct from p_fingerprint then
        return jsonb_build_object('state','conflict');
    end if;
    if prior.dedicated_delivery_id is not null then
        select message_id,status into delivery from public.communication_deliveries
        where id=prior.dedicated_delivery_id and organisation_id=p_org;
        return jsonb_build_object('state','replay','messageId',delivery.message_id,'deliveryStatus',delivery.status);
    end if;
    select d.message_id,d.status into delivery
    from public.managed_whatsapp_dispatch_claims c
    join public.communication_deliveries d on d.id=c.delivery_id and d.organisation_id=c.organisation_id
    where c.organisation_id=p_org and c.operation_id=p_operation and c.contact_id=p_contact;
    return jsonb_build_object('state','replay','messageId',delivery.message_id,'deliveryStatus',delivery.status);
end;
$$;
commit;
