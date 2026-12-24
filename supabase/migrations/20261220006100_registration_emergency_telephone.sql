begin;

-- Canonical storage guard. Numbering-plan validation uses libphonenumber in the
-- form; the database accepts international numbers of 6 to 15 digits.
create function public.international_telephone_pattern()
returns text language sql immutable set search_path='' as $$
    select '^\+[1-9][0-9]{5,14}$'::text
$$;

-- Update only the deployed phone checks on these named RPCs. Keep their grants,
-- security mode, scope checks and signatures intact.
do $migration$
declare
    target text;
    definition text;
    old_pattern constant text := $pattern$'^\+[1-9][0-9]{7,14}$'$pattern$;
begin
    foreach target in array array[
        'public.calendar_event_participants(uuid,uuid[])',
        'public.correct_staff_reviewed_registration(uuid,uuid,jsonb,text,text)',
        'public.get_squad_guardian_summaries(uuid,uuid,uuid)',
        'public.get_squad_profile_guardians(uuid,uuid)',
        'public.list_platform_customer_leads()',
        'public.resolve_platform_composer_recipient(text,text,boolean,uuid,text)',
        'public.save_squad_player_registration(uuid,uuid,uuid,uuid,jsonb,text,jsonb)',
        'public.submit_club_registration(text,uuid,uuid,text,text,date,text,text,text,text,boolean,boolean,boolean,boolean,text,text)',
        'public.submit_public_club_registration(text,uuid,uuid,text,text,date,text,text,text,text,text,boolean,boolean,boolean,boolean,text,text,jsonb)',
        'public.update_squad_guardian_contact(uuid,uuid,uuid,text,text,text,text,text,boolean,boolean,boolean)'
    ] loop
        definition := pg_get_functiondef(target::regprocedure);
        if strpos(definition,old_pattern)=0 then
            raise exception 'Expected telephone validation was not found on %',target;
        end if;
        execute replace(definition,old_pattern,'public.international_telephone_pattern()');
    end loop;
end
$migration$;

alter table public.competition_communication_contacts
    drop constraint competition_communication_contacts_phone_e164_check,
    add constraint competition_communication_contacts_phone_e164_check
        check (phone_e164 ~ public.international_telephone_pattern()) not valid;
alter table public.competition_external_contacts
    drop constraint competition_external_contacts_phone_e164_check,
    add constraint competition_external_contacts_phone_e164_check
        check (phone_e164 ~ public.international_telephone_pattern()) not valid;
alter table public.platform_customer_contacts
    drop constraint platform_customer_contacts_phone_check,
    add constraint platform_customer_contacts_phone_check
        check (phone ~ public.international_telephone_pattern()) not valid;

-- The intake RPC already enforces the canonical format for guardian telephone
-- and WhatsApp fields. Apply the same storage contract to new emergency numbers.
create function public.canonicalise_registration_emergency_telephone()
returns trigger language plpgsql set search_path='' as $$
declare
    contact_key text;
    current_phone text;
    previous_phone text;
    canonical text;
begin
    foreach contact_key in array array['emergencyPrimary','emergencySecondary'] loop
        current_phone := new.public_intake_details->contact_key->>'phone';
        previous_phone := case when tg_op='UPDATE' then old.public_intake_details->contact_key->>'phone' end;
        if current_phone is null or current_phone is not distinct from previous_phone then continue; end if;
        canonical := regexp_replace(btrim(current_phone),'[[:space:]().-]','','g');
        if left(canonical,2)='00' then canonical := '+' || substr(canonical,3); end if;
        if canonical !~ public.international_telephone_pattern() then
            raise exception 'Include a valid international calling code for each emergency telephone number.' using errcode='22023';
        end if;
        new.public_intake_details := jsonb_set(new.public_intake_details,array[contact_key,'phone'],to_jsonb(canonical));
    end loop;
    return new;
end;
$$;
revoke all on function public.canonicalise_registration_emergency_telephone() from public,anon,authenticated,service_role;
create trigger canonicalise_registration_emergency_telephone
before insert or update of public_intake_details on public.club_registration_submissions
for each row execute function public.canonicalise_registration_emergency_telephone();

commit;
