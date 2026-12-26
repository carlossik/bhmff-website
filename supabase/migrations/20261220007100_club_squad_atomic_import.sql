begin;

create schema if not exists squad_import_private;
revoke all on schema squad_import_private from public,anon,authenticated,service_role;

create table squad_import_private.batches (
    organisation_id uuid not null,
    season_id uuid not null,
    actor_id uuid not null,
    request_id uuid not null,
    payload_digest bytea not null,
    row_count integer not null check (row_count between 1 and 500),
    imported_at timestamptz not null default now(),
    primary key (organisation_id,actor_id,request_id)
);
alter table squad_import_private.batches enable row level security;

create function squad_import_private.prepare(p_org uuid,p_season uuid,p_rows jsonb)
returns table(row_number integer, details jsonb, guardians jsonb, issues text[])
language plpgsql stable security definer set search_path='' as $$
declare
    entry jsonb;
    position integer := 1;
    target uuid;
    team_age text;
    adult boolean;
    birth date;
    birth_age integer;
    policy record;
    guardian_ids uuid[];
    guardian_entries jsonb;
    guardian_entry jsonb;
    matched_contacts uuid[];
    guardian_ref text;
    mail text;
    mobile text;
    relation text;
    full_key text;
    seen text[] := '{}';
    identifier_key text;
    identifier_scheme jsonb;
begin
    if auth.uid() is null or not public.has_customer_communications_membership(p_org,true) then
        raise insufficient_privilege using message='Club import permission is required.';
    end if;
    if jsonb_typeof(p_rows) is distinct from 'array' or octet_length(p_rows::text)>1048576 then
        raise exception 'Invalid import batch.' using errcode='22023';
    end if;
    if jsonb_array_length(p_rows) not between 1 and 500 then
        raise exception 'Import requires between 1 and 500 records.' using errcode='22023';
    end if;
    for entry in select value from jsonb_array_elements(p_rows) loop
        position:=position+1;
        row_number:=position;
        details:=entry;
        guardians:='[]'::jsonb;
        issues:='{}'::text[];
        if jsonb_typeof(entry) is distinct from 'object' or coalesce(entry->>'team_id','') !~* '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$' then
            issues:=array['Choose an authorised team.'];
            return next;
            continue;
        end if;
        target:=(entry->>'team_id')::uuid;
        select lower(btrim(t.age_group)) into team_age from public.teams t
        join public.club_team_seasons s on s.team_id=t.id and s.organisation_id=t.organisation_id
        where t.id=target and t.organisation_id=p_org and s.season_id=p_season and s.status<>'archived';
        if not found or not public.calendar_can_manage(p_org,target) then
            issues:=array['Choose an authorised team in the selected season.'];
            return next;
            continue;
        end if;
        adult:=entry->>'age'='adult';
        if coalesce(entry->>'age','') not in ('minor','adult') or
            (adult and team_age ~ '^(u|under[ -]*)[0-9]+' and substring(team_age from '[0-9]+')::numeric<=18) or
            (not adult and team_age in ('adult','adults','senior','seniors','vets','veterans','open age','open-age')) then
            issues:=array_append(issues,'Check age classification for this team.');
        end if;
        birth:=null;
        if nullif(entry->>'date_of_birth','') is not null then
            begin
                if entry->>'date_of_birth' !~ '^\d{4}-\d{2}-\d{2}$' then
                    raise invalid_datetime_format;
                end if;
                birth:=(entry->>'date_of_birth')::date;
            exception when invalid_datetime_format or datetime_field_overflow then
                issues:=array_append(issues,'Enter a valid date of birth.');
            end;
        end if;
        select * into policy from public.club_registration_team_age_policies where team_id=target;
        if birth is null and (not adult or team_age in ('vets','veterans') or policy.reference_date is not null) then
            issues:=array_append(issues,'Date of birth is required for this team.');
        elsif birth is not null then
            birth_age:=extract(year from age(current_date,birth));
            if birth>current_date or birth_age>110 or adult is distinct from (birth_age>=18) then
                issues:=array_append(issues,'Date of birth conflicts with the age classification.');
            elsif policy.reference_date is not null and (birth>policy.reference_date
                or extract(year from age(policy.reference_date,birth))<policy.minimum_age
                or extract(year from age(policy.reference_date,birth))>policy.maximum_age) then
                issues:=array_append(issues,'Date of birth is outside the team eligibility range.');
            end if;
        end if;
        if length(btrim(coalesce(entry->>'first_name',''))) not between 1 and 100 or
            length(btrim(coalesce(entry->>'last_name','')))>100 then
            issues:=array_append(issues,'Check the player name.');
        end if;
        mail:=nullif(lower(btrim(entry->>'email')),'');
        if mail is not null and (length(mail)>254 or mail !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$') then
            issues:=array_append(issues,'Enter a valid player email.');
        end if;
        if nullif(entry->>'phone','') is not null and entry->>'phone' !~ '^\+[1-9][0-9]{7,14}$' then
            issues:=array_append(issues,'Enter an international player telephone number.');
        end if;
        if nullif(entry->>'squad_number','') is not null and entry->>'squad_number' !~ '^[0-9]{1,3}$' then
            issues:=array_append(issues,'Enter a squad number between 0 and 999.');
        end if;
        full_key:='name:'||lower(btrim(coalesce(entry->>'first_name','')))||':'||lower(btrim(coalesce(entry->>'last_name','')));
        if full_key=any(seen) or ('email:'||mail)=any(seen)
            or exists(select from public.club_players player where player.organisation_id=p_org and
                (lower(btrim(player.first_name))=lower(btrim(entry->>'first_name')) and
                 lower(btrim(coalesce(player.last_name,'')))=lower(btrim(coalesce(entry->>'last_name','')))
                 or (mail is not null and lower(btrim(player.email))=mail))) then
            issues:=array_append(issues,'Possible existing player or duplicate. Review in Squad Management.');
        end if;
        seen:=array_append(seen,full_key);
        if mail is not null then seen:=array_append(seen,'email:'||mail); end if;

        identifier_scheme:=public.team_player_identifier_scheme(p_org,target);
        if nullif(btrim(entry->>'external_identifier'),'') is not null then
            identifier_key:=nullif(identifier_scheme->>'code','')||':'||upper(btrim(entry->>'external_identifier'));
            if identifier_key is null then
                issues:=array_append(issues,'This team has no external identifier scheme.');
            elsif btrim(entry->>'external_identifier') !~ '^[A-Za-z0-9][A-Za-z0-9 ._/-]{0,63}$' then
                issues:=array_append(issues,'Check the identifier format.');
            elsif exists (select from public.player_external_identifiers identifier
                where identifier.organisation_id=p_org and identifier.scheme=identifier_scheme->>'code'
                and lower(identifier.value)=lower(btrim(entry->>'external_identifier'))) then
                issues:=array_append(issues,'This identifier already belongs to a club player. Review the match.');
            elsif identifier_key=any(seen) then
                issues:=array_append(issues,'This identifier appears twice in the batch.');
            else
                seen:=array_append(seen,identifier_key);
            end if;
        end if;

        guardian_entries:='[]'::jsonb;
        matched_contacts:='{}'::uuid[];
        if nullif(entry->>'additional_guardians','') is not null then
            begin
                guardian_entries:=(entry->>'additional_guardians')::jsonb;
                if jsonb_typeof(guardian_entries) is distinct from 'array' then raise invalid_parameter_value; end if;
            exception when invalid_text_representation or invalid_parameter_value then
                issues:=array_append(issues,'Review the additional guardian references.');
                guardian_entries:='[]'::jsonb;
            end;
        end if;
        if nullif(entry->>'guardian_contact_id','') is not null or nullif(entry->>'guardian_email','') is not null or nullif(entry->>'guardian_phone','') is not null
            or nullif(entry->>'guardian_relationship','') is not null then
            guardian_entries:=guardian_entries||jsonb_build_array(jsonb_build_object('id',entry->>'guardian_contact_id','email',entry->>'guardian_email',
                'phone',entry->>'guardian_phone','relationship',entry->>'guardian_relationship'));
        end if;
        if not adult and jsonb_array_length(guardian_entries) not between 1 and 5 then
            issues:=array_append(issues,'Provide between one and five existing youth guardian references.');
        elsif adult and jsonb_array_length(guardian_entries)>0 then
            issues:=array_append(issues,'Remove guardian details from an adult registration record.');
        elsif not adult then
            for guardian_entry in select value from jsonb_array_elements(guardian_entries) loop
                guardian_ref:=nullif(guardian_entry->>'id','');
                mail:=nullif(lower(btrim(guardian_entry->>'email')),'');
                mobile:=nullif(btrim(guardian_entry->>'phone'),'');
                relation:=lower(btrim(coalesce(guardian_entry->>'relationship','')));
                select array_agg(c.id) into guardian_ids
                from public.communication_contacts c
                where c.organisation_id=p_org and c.team_id=target and c.active and c.subject_type='guardian'
                  and (guardian_ref is not null or mail is not null or mobile is not null)
                  and (guardian_ref is null or c.id::text=guardian_ref)
                  and (mail is null or lower(btrim(c.email))=mail)
                  and (mobile is null or mobile in (c.phone_e164,c.whatsapp_e164))
                  and c.phone_e164 ~ '^\+[1-9][0-9]{7,14}$'
                  and exists (select from public.club_calendar_guardians g where g.contact_id=c.id
                    and g.revoked_at is null and g.email is not distinct from c.email
                    and g.whatsapp_phone is not distinct from coalesce(c.whatsapp_e164,c.phone_e164));
                if coalesce(cardinality(guardian_ids),0)<>1 or guardian_ids[1]=any(matched_contacts)
                    or relation not in ('mother','father','parent','legal guardian','other') then
                    issues:=array_append(issues,'Resolve the existing guardian and relationship in Guardian Management before importing.');
                else
                    matched_contacts:=array_append(matched_contacts,guardian_ids[1]);
                    guardians:=guardians||jsonb_build_array(jsonb_build_object('contact_id',guardian_ids[1],'relationship',relation,'authorised',true));
                end if;
            end loop;
        end if;
        return next;
    end loop;
end;
$$;

create function public.preview_smart_squad_import(p_org uuid,p_season uuid,p_rows jsonb)
returns jsonb language sql stable security definer set search_path='' as $$
    select jsonb_agg(jsonb_build_object('number',r.row_number,'issues',r.issues,
        'match',case when jsonb_array_length(r.guardians)>0 then 'Existing guardian matched' end,
        'followUp',case when r.details->>'preference'='phone' then 'Confirm telephone preference during registration.' end)
        order by r.row_number)
    from squad_import_private.prepare(p_org,p_season,p_rows) r;
$$;

create function public.commit_smart_squad_import(p_org uuid,p_season uuid,p_request uuid,p_rows jsonb,p_confirm_guardians boolean)
returns integer language plpgsql security definer set search_path='' as $$
declare
    prior squad_import_private.batches%rowtype;
    digest bytea;
    prepared record;
    item jsonb;
    inserted integer := 0;
begin
    if p_request is null or p_confirm_guardians is distinct from true or auth.uid() is null
        or not public.has_customer_communications_membership(p_org,true) then
        raise insufficient_privilege using message='Club import permission and confirmation are required.';
    end if;
    perform pg_advisory_xact_lock(hashtextextended('smart-squad-import:'||p_org,0));
    digest:=sha256(convert_to(p_rows::text,'UTF8'));
    select * into prior from squad_import_private.batches
        where organisation_id=p_org and actor_id=auth.uid() and request_id=p_request;
    if found then
        if prior.season_id is distinct from p_season or prior.payload_digest is distinct from digest then
            raise exception 'Import request already used with different records.' using errcode='22023';
        end if;
        return prior.row_count;
    end if;
    for prepared in select * from squad_import_private.prepare(p_org,p_season,p_rows) loop
        if cardinality(prepared.issues)>0 then
            raise exception 'CSV record % requires review.',prepared.row_number using errcode='22023';
        end if;
        item:=prepared.details;
        perform public.save_squad_registration_with_external_identifier(
            p_org,p_season,(item->>'team_id')::uuid,null,
            jsonb_build_object('first_name',item->>'first_name','last_name',item->>'last_name',
                'email',lower(nullif(item->>'email','')),'phone',nullif(item->>'phone',''),
                'squad_number',nullif(item->>'squad_number',''),'position',nullif(item->>'position',''),
                'registration_status','pending','sign_on_fee_status','not_due','sign_on_fee_amount',0,
                'public_name_enabled',false,'active',true,
                'squad_contact_preference',case when item->>'preference' in ('email','whatsapp') then item->>'preference' else 'none' end,
                'squad_email_consent',false,'squad_whatsapp_consent',false),
            item->>'age',prepared.guardians,null,item->>'external_identifier');
        inserted:=inserted+1;
    end loop;
    insert into squad_import_private.batches(organisation_id,season_id,actor_id,request_id,payload_digest,row_count)
        values(p_org,p_season,auth.uid(),p_request,digest,inserted);
    return inserted;
end;
$$;

revoke all on function public.preview_smart_squad_import(uuid,uuid,jsonb),
    public.commit_smart_squad_import(uuid,uuid,uuid,jsonb,boolean) from public,anon,authenticated,service_role;
grant execute on function public.preview_smart_squad_import(uuid,uuid,jsonb),
    public.commit_smart_squad_import(uuid,uuid,uuid,jsonb,boolean) to authenticated;

commit;
