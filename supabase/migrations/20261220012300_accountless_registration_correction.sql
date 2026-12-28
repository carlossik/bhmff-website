begin;

alter table public.club_registration_private_corrections
    add column fields text[],
    add column staff_note text,
    add column issued_by uuid references auth.users(id),
    add column destination text,
    add column application_revision xid,
    add column code_hash bytea,
    add column code_expires timestamptz,
    add column last_code_at timestamptz,
    add column code_count integer not null default 0,
    add column attempts integer not null default 0,
    add column session_hash bytea,
    add column session_expires timestamptz,
    add column correction_evidence jsonb,
    add column read_window_started timestamptz,
    add column reads_in_window integer not null default 0;

-- Verification can be tightened server-side without changing the URLs or
-- applicant UI. The controlled Academy pilot uses possession of the private link.
create table public.club_registration_correction_security (
    organisation_id uuid primary key references public.organisations(id),
    require_email_otp boolean not null default true
);
alter table public.club_registration_correction_security enable row level security;
revoke all on public.club_registration_correction_security from public,anon,authenticated,service_role;
insert into public.club_registration_correction_security(organisation_id,require_email_otp)
select id,false from public.organisations where id='c9dfebb2-b512-4f51-a635-68c1038f8a88';

create function public.registration_correction_requires_otp(p_link uuid)
returns boolean language sql stable security definer set search_path='' as $$
    select coalesce((select policy.require_email_otp
        from public.club_registration_links l
        join public.club_registration_correction_security policy on policy.organisation_id=l.organisation_id
        where l.id=p_link),true)
$$;
revoke all on function public.registration_correction_requires_otp(uuid) from public,anon,authenticated,service_role;

create function public.issue_accountless_registration_correction(
    p_org uuid,p_submission uuid,p_reason text,p_staff_note text,p_fields text[],p_expiry_hours integer default 72
)
returns table(link_id uuid,secret text)
language plpgsql security definer set search_path='' as $$
declare issued record;
begin
    if coalesce(cardinality(p_fields),0) not between 1 and 4
        or array_position(p_fields,null) is not null
        or not p_fields <@ array['firstName','surname','dateOfBirth','emergencyPhone']
        or cardinality(p_fields)<>(select count(distinct field) from unnest(p_fields) field)
        or p_expiry_hours is null or p_expiry_hours not in (24,72,168)
        or length(coalesce(p_staff_note,''))>2000
        or coalesce(length(btrim(p_reason)),0) not between 1 and 500 then
        raise exception 'Select supported correction fields and enter an applicant-facing reason.' using errcode='22023';
    end if;
    select * into strict issued from public.issue_club_registration_correction(p_org,p_submission);
    insert into public.club_registration_private_corrections
        (link_id,submission_id,applicant_reason,fields,staff_note,issued_by,destination,application_revision)
    select issued.link_id,r.id,btrim(p_reason),p_fields,nullif(btrim(p_staff_note),''),auth.uid(),l.invite_email,r.xmin
    from public.club_registration_submissions r join public.club_registration_links l on l.id=issued.link_id
    where r.id=p_submission and r.approved_at is null
      and (not 'emergencyPhone'=any(p_fields) or jsonb_typeof(r.public_intake_details->'emergencyPrimary')='object');
    if not found then raise exception 'The selected fields do not apply to this application.' using errcode='22023'; end if;
    update public.club_registration_links set expires_at=now()+make_interval(hours=>p_expiry_hours)
    where id=issued.link_id;
    return query select issued.link_id,issued.secret;
end;
$$;

-- Centralise tenant, original destination and expiry checks. The caller still
-- needs the verified session to access any application fields.
create function public.accountless_correction_id(p_secret text)
returns uuid language sql stable security definer set search_path='' as $$
    select l.id
    from public.club_registration_private_corrections c
    join public.club_registration_links l on l.id=c.link_id and l.corrects_submission_id=c.submission_id
    join public.club_registration_submissions r on r.id=c.submission_id
    join public.club_registration_links original on original.id=r.link_id
        and (original.organisation_id,original.team_id,original.season_id)=(l.organisation_id,l.team_id,l.season_id)
    where c.fields is not null and p_secret ~ '^[a-f0-9]{64}$'
      and l.token_hash=extensions.digest(p_secret,'sha256') and l.revoked_at is null and l.expires_at>now()
      and c.destination=l.invite_email
      and c.destination=lower(btrim(case when r.guardian_user_id is null then r.applicant_email else r.verified_email end))
      and public.club_registration_pilot_enabled(l.organisation_id)
      and public.club_registration_scope_active(l.organisation_id,l.team_id,l.season_id)
      and (c.submitted_at is not null or (l.used_at is null and r.review_state='correction_requested'
          and r.approved_at is null and r.member_id is null and r.xmin=c.application_revision))
$$;

create function public.accountless_correction_contact(p_secret text)
returns text language sql stable security definer set search_path='' as $$
    select left(c.destination,1) || '•••@' || split_part(c.destination,'@',2)
    from public.club_registration_private_corrections c
    where c.link_id=public.accountless_correction_id(p_secret) and c.submitted_at is null
      and public.registration_correction_requires_otp(c.link_id)
$$;

create function public.issue_accountless_correction_code(p_secret text,p_pilot_mailbox text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare correction_id uuid := public.accountless_correction_id(p_secret);
    correction public.club_registration_private_corrections;
    random_bytes bytea := extensions.gen_random_bytes(4);
    code text;
begin
    select * into correction from public.club_registration_private_corrections where link_id=correction_id for update;
    if correction_id is null or public.accountless_correction_id(p_secret) is distinct from correction_id
       or not public.registration_correction_requires_otp(correction_id)
       or correction.submitted_at is not null or correction.destination is distinct from p_pilot_mailbox
       or correction.code_count>=5 or correction.attempts>=8
       or correction.last_code_at>now()-interval '60 seconds'
       or exists(select from public.communication_contacts contact
          join public.club_registration_links l on l.id=correction_id and l.organisation_id=contact.organisation_id
          where contact.active and lower(btrim(contact.email))=correction.destination and not contact.operational_email_enabled) then
        return null;
    end if;
    code:=lpad(((get_byte(random_bytes,0)::bigint*16777216+get_byte(random_bytes,1)*65536+
        get_byte(random_bytes,2)*256+get_byte(random_bytes,3))%1000000)::text,6,'0');
    update public.club_registration_private_corrections set
       code_hash=extensions.digest(p_secret||code,'sha256'),code_expires=now()+interval '10 minutes',
       last_code_at=clock_timestamp(),code_count=code_count+1
    where link_id=correction_id;
    return jsonb_build_object('id',gen_random_uuid(),'code',code,'destination',correction.destination);
end;
$$;

create function public.confirm_accountless_correction_code(p_secret text,p_code text)
returns text language plpgsql security definer set search_path='' as $$
declare correction_id uuid := public.accountless_correction_id(p_secret);
    correction public.club_registration_private_corrections;
    session_token text;
begin
    select * into correction from public.club_registration_private_corrections where link_id=correction_id for update;
    if correction_id is null or public.accountless_correction_id(p_secret) is distinct from correction_id
       or not public.registration_correction_requires_otp(correction_id)
       or correction.submitted_at is not null or correction.code_hash is null or correction.code_expires<=now()
       or correction.attempts>=8 or p_code is null or p_code !~ '^[0-9]{6}$' then
        return null;
    end if;
    if extensions.digest(p_secret||p_code,'sha256') is distinct from correction.code_hash then
        update public.club_registration_private_corrections set attempts=attempts+1 where link_id=correction_id;
        return null;
    end if;
    session_token:=encode(extensions.gen_random_bytes(32),'hex');
    update public.club_registration_private_corrections set code_hash=null,code_expires=null,
       session_hash=extensions.digest(session_token,'sha256'),session_expires=now()+interval '30 minutes'
    where link_id=correction_id;
    return session_token;
end;
$$;

create function public.read_accountless_registration_correction(p_secret text,p_session text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
    correction_id uuid := public.accountless_correction_id(p_secret);
    result jsonb;
begin
    -- Only valid, active capabilities can allocate rate-limit state.
    update public.club_registration_private_corrections c
    set reads_in_window=case when c.read_window_started>now()-interval '1 minute'
            then c.reads_in_window+1 else 1 end,
        read_window_started=case when c.read_window_started>now()-interval '1 minute'
            then c.read_window_started else now() end
    where c.link_id=correction_id and c.submitted_at is null
      and (c.read_window_started is null or c.read_window_started<=now()-interval '1 minute' or c.reads_in_window<30)
      and (not public.registration_correction_requires_otp(c.link_id) or (
          p_session ~ '^[a-f0-9]{64}$' and c.session_hash=extensions.digest(p_session,'sha256')
          and c.session_expires>now()));
    if not found then return null; end if;

    select jsonb_build_object('reference',r.id,'reason',c.applicant_reason,'fields',c.fields,
        'values',jsonb_build_object('firstName',r.player_first_name,'surname',r.player_last_name,
            'dateOfBirth',case when public.registration_correction_requires_otp(c.link_id) then r.date_of_birth end,
            'emergencyPhone',case when public.registration_correction_requires_otp(c.link_id)
                then r.public_intake_details #>> '{emergencyPrimary,phone}' end),
        'declaration',d.declaration_text,'declarationVersion',d.version) into result
    from public.club_registration_private_corrections c
    join public.club_registration_submissions r on r.id=c.submission_id
    join public.club_registration_links l on l.id=r.link_id
    join public.club_registration_declarations d on d.id=l.declaration_id and d.organisation_id=l.organisation_id
    where c.link_id=public.accountless_correction_id(p_secret) and c.submitted_at is null
      and (not public.registration_correction_requires_otp(c.link_id) or (
          p_session ~ '^[a-f0-9]{64}$' and c.session_hash=extensions.digest(p_session,'sha256')
          and c.session_expires>now()));
    return result;
end;
$$;

create function public.submit_accountless_registration_correction(
    p_secret text,p_session text,p_changes jsonb,p_name text,p_confirmed boolean,p_image jsonb
)
returns uuid language plpgsql security definer set search_path='' as $$
declare
    registration public.club_registration_submissions;
    correction public.club_registration_private_corrections;
    correction_id uuid := public.accountless_correction_id(p_secret);
    selected_fields text[];
    previous jsonb;
    accepted_changes jsonb;
    declaration record;
    dob date;
    phone text;
    raw bytea;
begin
    select r.* into registration from public.club_registration_submissions r
    join public.club_registration_private_corrections c on c.submission_id=r.id
    where c.link_id=correction_id for update of r;
    perform 1 from public.club_registration_links where id=correction_id for update;
    select * into correction from public.club_registration_private_corrections where link_id=correction_id for update;
    if correction_id is null or public.accountless_correction_id(p_secret) is distinct from correction_id
       or (public.registration_correction_requires_otp(correction_id) and (
           p_session is null or p_session !~ '^[a-f0-9]{64}$'
           or correction.session_hash is distinct from extensions.digest(p_session,'sha256')
           or correction.session_expires is null or correction.session_expires<=now())) then
        raise insufficient_privilege using message='Correction unavailable.';
    end if;
    if correction.submitted_at is not null then return registration.id; end if;
    if p_confirmed is distinct from true or coalesce(length(btrim(p_name)),0) not between 1 and 160
       or jsonb_typeof(p_changes) is distinct from 'object' then
        raise exception 'Confirm and sign the corrected application.' using errcode='22023';
    end if;
    selected_fields:=correction.fields;
    if exists(select from jsonb_each(p_changes) item where not item.key=any(selected_fields)
              or jsonb_typeof(item.value)<>'string')
       or exists(select from unnest(selected_fields) field where not p_changes ? field) then
        raise exception 'Only the requested fields can be corrected.' using errcode='22023';
    end if;
    previous:=jsonb_build_object('firstName',registration.player_first_name,'surname',registration.player_last_name,
        'dateOfBirth',registration.date_of_birth,'emergencyPhone',registration.public_intake_details #>> '{emergencyPrimary,phone}');
    if ('firstName'=any(selected_fields) and length(btrim(p_changes->>'firstName')) not between 1 and 120)
       or ('surname'=any(selected_fields) and length(btrim(p_changes->>'surname')) not between 1 and 120) then
        raise exception 'Enter a valid player name.' using errcode='22023';
    end if;
    select d.id,d.version,d.declaration_text,l.registration_mode into strict declaration
    from public.club_registration_links l join public.club_registration_declarations d on d.id=l.declaration_id
        and d.organisation_id=l.organisation_id where l.id=registration.link_id;
    if 'dateOfBirth'=any(selected_fields) then
        if p_changes->>'dateOfBirth' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
            raise exception 'Enter a valid date of birth.' using errcode='22023';
        end if;
        dob:=(p_changes->>'dateOfBirth')::date;
        if dob>current_date or dob<(current_date-interval '110 years')::date
           or (declaration.registration_mode='adult' and dob>(current_date-interval '18 years')::date) then
            raise exception 'This date of birth requires staff review.' using errcode='22023';
        end if;
    end if;
    if 'emergencyPhone'=any(selected_fields) then
        phone:=public.normalise_squad_guardian_phone(p_changes->>'emergencyPhone');
        if phone is null or phone !~ public.international_telephone_pattern() then
            raise exception 'Enter a valid international emergency contact number.' using errcode='22023';
        end if;
    end if;
    if p_image is not null then
        if jsonb_typeof(p_image) is distinct from 'object' or coalesce(p_image->>'method','') not in ('draw','upload')
           or coalesce(length(p_image->>'png'),0) not between 60 and 349528
           or p_image->>'png' !~ '^[A-Za-z0-9+/]+={0,2}$' then
            raise exception 'Use a valid signature image or type your signature.' using errcode='22023';
        end if;
        raw:=decode(p_image->>'png','base64');
        if octet_length(raw) not between 45 and 262144
           or substring(raw from 1 for 16)<>decode('89504e470d0a1a0a0000000d49484452','hex')
           or substring(raw from octet_length(raw)-11 for 12)<>decode('0000000049454e44ae426082','hex')
           or get_byte(raw,16)<>0 or get_byte(raw,17)<>0 or get_byte(raw,20)<>0 or get_byte(raw,21)<>0
           or 256*get_byte(raw,18)+get_byte(raw,19) not between 1 and 600
           or 256*get_byte(raw,22)+get_byte(raw,23) not between 1 and 240 then
            raise exception 'The signature must be a supported PNG image.' using errcode='22023';
        end if;
    end if;
    update public.club_registration_submissions set
        player_first_name=case when 'firstName'=any(selected_fields) then btrim(p_changes->>'firstName') else player_first_name end,
        player_last_name=case when 'surname'=any(selected_fields) then btrim(p_changes->>'surname') else player_last_name end,
        date_of_birth=coalesce(dob,date_of_birth),
        public_intake_details=case when phone is not null then
            jsonb_set(public_intake_details,'{emergencyPrimary,phone}',to_jsonb(phone)) else public_intake_details end,
        review_state=null,review_reason=null,reviewed_at=null
    where id=registration.id
    returning jsonb_build_object('firstName',player_first_name,'surname',player_last_name,'dateOfBirth',date_of_birth,
        'emergencyPhone',public_intake_details #>> '{emergencyPrimary,phone}') into accepted_changes;
    update public.club_registration_private_corrections set submitted_at=clock_timestamp(),
       submitted_by=auth.uid(),code_hash=null,
       correction_evidence=jsonb_build_object('accessMethod',case when public.registration_correction_requires_otp(correction_id)
           then 'email_otp' else 'private_link' end,'declarationId',declaration.id,
           'declarationVersion',declaration.version,'declaration',declaration.declaration_text,
           'confirmation','I confirm the corrected information is accurate.',
           'signatureName',btrim(p_name),'signatureMethod',coalesce(p_image->>'method','type'),
           'signaturePng',case when raw is not null then encode(raw,'base64') end,
           'before',(select jsonb_object_agg(k,previous->k) from unnest(selected_fields) k),
           'after',(select jsonb_object_agg(k,accepted_changes->k) from unnest(selected_fields) k))
    where link_id=correction_id;
    update public.club_registration_links set used_at=now() where id=correction_id;
    insert into public.club_registration_outcome_events(submission_id,organisation_id,outcome,correction_link_id)
    select registration.id,organisation_id,'resubmitted',id from public.club_registration_links where id=correction_id;
    return registration.id;
end;
$$;

revoke all on function public.accountless_correction_id(text),
    public.issue_accountless_registration_correction(uuid,uuid,text,text,text[],integer),
    public.issue_accountless_correction_code(text,text),public.accountless_correction_contact(text),
    public.confirm_accountless_correction_code(text,text),public.read_accountless_registration_correction(text,text),
    public.submit_accountless_registration_correction(text,text,jsonb,text,boolean,jsonb)
from public,anon,authenticated,service_role;
grant execute on function public.issue_accountless_registration_correction(uuid,uuid,text,text,text[],integer) to authenticated;
grant execute on function public.issue_accountless_correction_code(text,text) to service_role;
grant execute on function public.accountless_correction_contact(text),public.confirm_accountless_correction_code(text,text),
    public.read_accountless_registration_correction(text,text),
    public.submit_accountless_registration_correction(text,text,jsonb,text,boolean,jsonb) to anon,authenticated;

create or replace function public.private_registration_correction_link(p_secret text)
returns uuid language sql stable security definer set search_path='' as $$
    select l.id
    from public.club_registration_links l
    join public.club_registration_private_corrections c on c.link_id=l.id and c.submission_id=l.corrects_submission_id
    join public.club_registration_submissions r on r.id=c.submission_id
    join public.club_registration_links source on source.id=r.link_id
        and (source.organisation_id,source.team_id,source.season_id)=(l.organisation_id,l.team_id,l.season_id)
    join auth.users u on u.id=auth.uid() and u.email_confirmed_at is not null
    where c.fields is null and p_secret ~ '^[a-f0-9]{64}$' and l.token_hash=extensions.digest(p_secret,'sha256')
      and l.revoked_at is null and l.expires_at>now()
      and lower(btrim(u.email))=l.invite_email
      and lower(btrim(case when r.guardian_user_id is null then r.applicant_email else r.verified_email end))=l.invite_email
      and (r.guardian_user_id is null or r.guardian_user_id=u.id)
      and public.club_registration_pilot_enabled(l.organisation_id)
      and public.club_registration_scope_active(l.organisation_id,l.team_id,l.season_id)
$$;

create or replace function public.get_registration_context_with_category(p_secret text)
returns jsonb language sql stable security definer set search_path='' as $$
    select public.get_public_registration_context(p_secret) ||
        public.registration_effective_age_policy(l.id) ||
        jsonb_build_object('privateCorrection',l.corrects_submission_id is not null,
            'correctionOtpRequired',public.registration_correction_requires_otp(l.id),
            'accountlessCorrection',exists(select 1 from public.club_registration_private_corrections c
                where c.link_id=l.id and c.fields is not null),'eligibilityCategory',t.eligibility_category,
            'theme',jsonb_build_object('primary_colour',o.primary_colour,'accent_colour',o.accent_colour,
                'secondary_colour',o.secondary_colour),'dateOfBirthRequired',public.registration_link_requires_dob(l.id))
    from public.club_registration_links l
    join public.teams t on t.id=l.team_id and t.organisation_id=l.organisation_id
    join public.organisations o on o.id=l.organisation_id
    where p_secret ~ '^[a-f0-9]{64}$' and l.token_hash=extensions.digest(p_secret,'sha256')
$$;

commit;
