begin;

create table public.club_guardian_contact_audit (
    id bigint generated always as identity primary key,
    organisation_id uuid not null references public.organisations(id) on delete cascade,
    contact_id uuid references public.communication_contacts(id) on delete set null,
    actor_user_id uuid not null,
    changed_at timestamptz not null default clock_timestamp(),
    changed_fields text[] not null
);
alter table public.club_guardian_contact_audit enable row level security;
revoke all on public.club_guardian_contact_audit from public,anon,authenticated,service_role;

create function public.update_squad_guardian_contact(
    p_org uuid,p_team uuid,p_contact uuid,p_name text,p_email text,p_phone text,p_whatsapp text,
    p_preference text,p_email_consent boolean,p_whatsapp_consent boolean,p_confirm_destinations boolean
) returns void language plpgsql security invoker set search_path='' as $$
declare old_contact public.communication_contacts; changed text[] := array[]::text[];
begin
    if auth.uid() is null or not public.has_customer_communications_membership(p_org,true)
       or not public.calendar_can_manage(p_org,p_team) then
        raise exception 'Club guardian access required.' using errcode='42501';
    end if;
    perform pg_advisory_xact_lock(hashtextextended('squad-guardian:' || p_org::text,0));
    select * into old_contact from public.communication_contacts c
    where c.organisation_id=p_org and c.team_id=p_team and c.id=p_contact and c.subject_type='guardian' and c.active for update;
    if not found then raise exception 'Guardian contact unavailable.' using errcode='42501'; end if;

    p_name := nullif(btrim(p_name),'');
    p_email := nullif(lower(btrim(p_email)),'');
    p_phone := nullif(regexp_replace(btrim(p_phone),'[ ()-]','','g'),'');
    p_whatsapp := nullif(regexp_replace(btrim(p_whatsapp),'[ ()-]','','g'),'');
    if p_name is null or length(p_name)>160 or (p_email is null and p_phone is null and p_whatsapp is null)
       or (p_email is not null and (length(p_email)>254 or p_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'))
       or (p_phone is not null and p_phone !~ '^\+[1-9][0-9]{7,14}$')
       or (p_whatsapp is not null and p_whatsapp !~ '^\+[1-9][0-9]{7,14}$')
       or p_preference is null or p_preference not in ('email','whatsapp','none')
       or (p_preference='email' and p_email is null)
       or (p_preference='whatsapp' and coalesce(p_whatsapp,p_phone) is null) then
        raise exception 'Enter a name and valid contact details. Use international phone format.' using errcode='22023';
    end if;
    if (p_email,p_phone,p_whatsapp) is distinct from (old_contact.email,old_contact.phone_e164,old_contact.whatsapp_e164)
        and p_confirm_destinations is distinct from true then
        raise exception 'Confirm the updated contact details with the guardian before saving.' using errcode='22023';
    end if;
    if exists(select from public.communication_contacts c where c.organisation_id=p_org and c.id<>p_contact and c.subject_type='guardian'
        and ((p_email is not null and lower(btrim(c.email))=p_email)
          or (p_phone is not null and p_phone in(c.phone_e164,c.whatsapp_e164))
          or (p_whatsapp is not null and p_whatsapp in(c.phone_e164,c.whatsapp_e164)))) then
        raise exception 'These details are already assigned to another guardian in this club.' using errcode='23505';
    end if;
    update public.communication_contacts set display_name=p_name,email=p_email,phone_e164=p_phone,whatsapp_e164=p_whatsapp,
        squad_contact_preference=p_preference,
        operational_email_enabled=(p_email is not null and coalesce(p_email_consent,false)),
        operational_whatsapp_enabled=(coalesce(p_whatsapp,p_phone) is not null and coalesce(p_whatsapp_consent,false)),
        marketing_email_enabled=marketing_email_enabled and p_email is not distinct from old_contact.email,
        marketing_whatsapp_enabled=marketing_whatsapp_enabled and coalesce(p_whatsapp,p_phone) is not distinct from coalesce(old_contact.whatsapp_e164,old_contact.phone_e164),
        operational_sms_enabled=operational_sms_enabled and p_phone is not distinct from old_contact.phone_e164,
        marketing_sms_enabled=marketing_sms_enabled and p_phone is not distinct from old_contact.phone_e164,
        updated_at=clock_timestamp()
    where organisation_id=p_org and team_id=p_team and id=p_contact and subject_type='guardian';
end;
$$;
revoke all on function public.update_squad_guardian_contact(uuid,uuid,uuid,text,text,text,text,text,boolean,boolean,boolean) from public,anon,service_role;
grant execute on function public.update_squad_guardian_contact(uuid,uuid,uuid,text,text,text,text,text,boolean,boolean,boolean) to authenticated;

create function public.audit_squad_guardian_contact_update()
returns trigger language plpgsql security definer set search_path='' as $$
declare changed text[];
begin
    if old.subject_type<>'guardian' or new.subject_type<>'guardian' or auth.uid() is null then return new; end if;
    changed := array_remove(array[
        case when old.display_name is distinct from new.display_name then 'name' end,
        case when old.email is distinct from new.email then 'email' end,
        case when old.phone_e164 is distinct from new.phone_e164 then 'mobile' end,
        case when old.whatsapp_e164 is distinct from new.whatsapp_e164 then 'whatsapp' end,
        case when old.squad_contact_preference is distinct from new.squad_contact_preference then 'preference' end,
        case when old.operational_email_enabled is distinct from new.operational_email_enabled then 'email_consent' end,
        case when old.operational_whatsapp_enabled is distinct from new.operational_whatsapp_enabled then 'whatsapp_consent' end
    ],null);
    if cardinality(changed)>0 then
        insert into public.club_guardian_contact_audit(organisation_id,contact_id,actor_user_id,changed_fields)
        values(new.organisation_id,new.id,auth.uid(),changed);
    end if;
    return new;
end;
$$;
revoke all on function public.audit_squad_guardian_contact_update() from public,anon,authenticated,service_role;
create trigger audit_squad_guardian_contact_update after update on public.communication_contacts
for each row execute function public.audit_squad_guardian_contact_update();

commit;
