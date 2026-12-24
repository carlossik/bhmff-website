begin;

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
        if canonical !~ '^\+[1-9][0-9]{1,14}$' then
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
