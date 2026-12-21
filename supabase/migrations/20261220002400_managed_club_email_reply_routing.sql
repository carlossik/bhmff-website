begin;

alter table public.club_email_threads
    add column outbound_delivery_id uuid references public.communication_deliveries(id) on delete set null,
    add constraint club_email_threads_outbound_delivery_key unique(outbound_delivery_id);

create function public.prepare_managed_club_reply_address(
    p_org uuid, p_delivery uuid, p_correspondent text, p_domain text
) returns text language plpgsql security definer set search_path='' as $$
declare
    reply_key_found uuid;
    mailbox_domain text;
    correspondent_email text := lower(btrim(p_correspondent));
begin
    if correspondent_email is null or length(correspondent_email)>320
        or correspondent_email !~ '^[^[:space:]@,<>]+@[^[:space:]@,<>]+[.][^[:space:]@,<>]+$' then
        return null;
    end if;
    select m.receiving_domain into mailbox_domain
    from public.club_email_mailboxes m
    join public.organisations o on o.id=m.organisation_id and o.organisation_type='club' and o.status='active'
    join public.communication_deliveries d on d.organisation_id=m.organisation_id and d.id=p_delivery
        and d.channel='email' and d.status='queued'
    where m.organisation_id=p_org and m.enabled and m.receiving_domain=p_domain;
    if mailbox_domain is null then return null; end if;

    insert into public.club_email_threads(organisation_id,correspondent,outbound_delivery_id)
    values(p_org,correspondent_email,p_delivery)
    on conflict(outbound_delivery_id) do nothing
    returning reply_key into reply_key_found;
    if reply_key_found is null then
        select t.reply_key into reply_key_found from public.club_email_threads t
        where t.organisation_id=p_org and t.correspondent=correspondent_email and t.outbound_delivery_id=p_delivery;
    end if;
    return 'reply-' || reply_key_found::text || '@' || mailbox_domain;
end;
$$;

revoke all on function public.prepare_managed_club_reply_address(uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function public.prepare_managed_club_reply_address(uuid,uuid,text,text) to service_role;

commit;