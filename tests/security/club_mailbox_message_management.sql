-- Run inside a rollback-only transaction after installing the mailbox migration.
do $check$
declare
    tenant uuid;
    other uuid;
    actor uuid;
    message_id uuid;
    recipient_id uuid;
    first_item uuid;
    second_item uuid;
    foreign_item uuid;
    first_key text;
    second_key text;
    foreign_key text;
begin
    select o.id,m.user_id into strict tenant,actor from public.organisations o
    join public.organisation_memberships m on m.organisation_id=o.id and m.active and m.role='super_admin'
    join public.profiles p on p.id=m.user_id and p.active
    where o.organisation_type='club' and o.status='active' order by o.id limit 1;
    select id into strict other from public.organisations where organisation_type='club' and id<>tenant limit 1;
    insert into public.communication_messages(organisation_id,body_template,source_type)
        values(tenant,'Synthetic mailbox evidence','manual_message') returning id into message_id;
    insert into public.communication_recipients(organisation_id,recipient_name,message_id,email)
        values(tenant,'Synthetic mailbox',message_id,'mailbox@example.invalid') returning id into recipient_id;
    insert into public.communication_deliveries(organisation_id,message_id,recipient_id,channel,provider,status)
        values(tenant,message_id,recipient_id,'email','resend','delivered') returning id into first_item;
    insert into public.communication_deliveries(organisation_id,message_id,recipient_id,channel,provider,status)
        values(tenant,message_id,recipient_id,'email','resend','delivered') returning id into second_item;
    insert into public.communication_messages(organisation_id,body_template,source_type)
        values(other,'Synthetic second club evidence','manual_message') returning id into message_id;
    insert into public.communication_recipients(organisation_id,recipient_name,message_id,email)
        values(other,'Synthetic second mailbox',message_id,'other@example.invalid') returning id into recipient_id;
    insert into public.communication_deliveries(organisation_id,message_id,recipient_id,channel,provider,status)
        values(other,message_id,recipient_id,'email','resend','delivered') returning id into foreign_item;
    first_key:='delivery:'||first_item; second_key:='delivery:'||second_item; foreign_key:='delivery:'||foreign_item;
    perform set_config('request.jwt.claim.sub',actor::text,true);
    perform set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
    begin
        perform public.change_club_mailbox_folder(tenant,'email',array[first_key,foreign_key],'trash');
        raise exception 'Mixed-tenant bulk operation was allowed';
    exception when insufficient_privilege then null;
    end;
    if exists(select from public.list_club_mailbox_folders(tenant,'email',array[first_key,foreign_key])) then
        raise exception 'Denied operation left a partial result';
    end if;
    if public.change_club_mailbox_folder(tenant,'email',array[first_key],'archive')<>1 then
        raise exception 'Archive failed';
    end if;
    if (select folder from public.list_club_mailbox_folders(tenant,'email',array[first_key])) is distinct from 'archive'
        or public.change_club_mailbox_folder(tenant,'email',array[first_key],'restore')<>1 then
        raise exception 'Archived message could not be restored';
    end if;
    if public.change_club_mailbox_folder(tenant,'email',array[first_key,second_key],'trash')<>2 then
        raise exception 'Bulk Trash failed';
    end if;
    begin
        perform public.change_club_mailbox_folder(tenant,'email',array[]::text[],'empty_trash');
        raise exception 'Empty Trash allowed without confirmation';
    exception when invalid_parameter_value then null;
    end;
    if public.change_club_mailbox_folder(tenant,'email',array[first_key],'restore')<>1
        or public.change_club_mailbox_folder(tenant,'email',array[]::text[],'empty_trash',true)<>1 then
        raise exception 'Trash restore or confirmed removal failed';
    end if;
    if (select folder from public.list_club_mailbox_folders(tenant,'email',array[second_key])) is distinct from 'removed'
        or (select count(*) from public.club_mailbox_folder_events e where e.item_key in (first_key,second_key) and actor_id=actor)<>6
        or (select count(*) from public.communication_deliveries where id in (first_item,second_item,foreign_item) and status='delivered')<>3
        or has_function_privilege('anon','public.change_club_mailbox_folder(uuid,text,text[],text,boolean)','EXECUTE')
        or has_table_privilege('authenticated','public.club_mailbox_folder_events','INSERT') then
        raise exception 'Retained delivery evidence, attributable audit or scope failed';
    end if;
end
$check$;
