begin;

create table public.club_registration_signature_images (
    submission_id uuid primary key references public.club_registration_submissions(id),
    declaration_id uuid not null references public.club_registration_declarations(id),
    declaration_version text not null,
    declaration_text text not null,
    method text not null check(method in ('draw','upload')),
    signature_name text not null,
    signatory_user_id uuid,
    signatory_role text not null,
    accepted_at timestamptz not null,
    image_png bytea not null check(octet_length(image_png) between 45 and 262144)
);
alter table public.club_registration_signature_images enable row level security;
revoke all on public.club_registration_signature_images from public,anon,authenticated,service_role;

create function public.capture_registration_signature_image(p_receipt uuid,p_secret text,p_image jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare application record; raw bytea;
begin
    if jsonb_typeof(p_image) is distinct from 'object' or coalesce(p_image->>'method','') not in ('draw','upload')
       or length(coalesce(p_image->>'png','')) not between 60 and 349528
       or p_image->>'png' !~ '^[A-Za-z0-9+/]+={0,2}$' then
        raise exception 'Sign with a valid drawing or image, or choose Type.' using errcode='22023';
    end if;
    raw:=decode(p_image->>'png','base64');
    if octet_length(raw) not between 45 and 262144
       or substring(raw from 1 for 16)<>decode('89504e470d0a1a0a0000000d49484452','hex')
       or substring(raw from octet_length(raw)-11 for 12)<>decode('0000000049454e44ae426082','hex') then
        raise exception 'The signature must be a valid PNG image.' using errcode='22023';
    end if;
    if get_byte(raw,16)<>0 or get_byte(raw,17)<>0 or get_byte(raw,20)<>0 or get_byte(raw,21)<>0
       or 256*get_byte(raw,18)+get_byte(raw,19) not between 1 and 600
       or 256*get_byte(raw,22)+get_byte(raw,23) not between 1 and 240 then
        raise exception 'The signature image dimensions are outside the supported range.' using errcode='22023';
    end if;
    select r.xmin as row_xmin,r.signature_name,r.guardian_user_id,r.relationship_type,r.submitted_at,
        d.id as declaration_id,d.version,d.declaration_text into strict application
    from public.club_registration_submissions r join public.club_registration_links l on l.id=r.link_id
    join public.club_registration_declarations d on d.id=l.declaration_id and d.organisation_id=l.organisation_id
    where r.id=p_receipt and l.token_hash=extensions.digest(p_secret,'sha256');
    if application.row_xmin=pg_current_xact_id()::xid then
        insert into public.club_registration_signature_images
        values(p_receipt,application.declaration_id,application.version,application.declaration_text,p_image->>'method',
            application.signature_name,application.guardian_user_id,application.relationship_type,application.submitted_at,raw)
        on conflict (submission_id) do nothing;
    end if;
    if not exists(select from public.club_registration_signature_images image where image.submission_id=p_receipt
        and image.method=p_image->>'method' and image.image_png=raw) then
        raise exception 'This application already has a different signed declaration.' using errcode='22023';
    end if;
end;
$$;

create function public.submit_public_registration_with_signature_image(
    p_sex text,p_secret text,p_request uuid,p_declaration uuid,p_first text,p_last text,p_dob date,
    p_guardian text,p_applicant_email text,p_mobile text,p_relationship text,p_signature text,p_authority boolean,
    p_email_consent boolean,p_whatsapp_consent boolean,p_publicity boolean,p_preferred_channel text,p_alternative_whatsapp text,p_details jsonb,p_signature_image jsonb,p_identifier text default null
) returns uuid language plpgsql security definer set search_path='' as $$
declare receipt uuid;
begin
    receipt:=public.submit_public_registration_with_external_identifier(p_sex,p_secret,p_request,p_declaration,p_first,p_last,p_dob,p_guardian,p_applicant_email,p_mobile,p_relationship,p_signature,p_authority,p_email_consent,p_whatsapp_consent,p_publicity,p_preferred_channel,p_alternative_whatsapp,p_details,p_identifier);
    perform public.capture_registration_signature_image(receipt,p_secret,p_signature_image);
    return receipt;
end;
$$;

create function public.submit_individual_registration_with_signature_image(
    p_sex text,p_secret text,p_request uuid,p_declaration uuid,p_first text,p_last text,p_dob date,
    p_guardian text,p_applicant_email text,p_mobile text,p_relationship text,p_signature text,p_authority boolean,
    p_email_consent boolean,p_whatsapp_consent boolean,p_publicity boolean,p_preferred_channel text,p_alternative_whatsapp text,p_signature_image jsonb,p_identifier text default null
) returns uuid language plpgsql security definer set search_path='' as $$
declare receipt uuid;
begin
    receipt:=public.submit_individual_registration_with_external_identifier(
        p_sex,p_applicant_email,p_secret,p_request,p_declaration,p_first,p_last,p_dob,p_guardian,p_mobile,p_relationship,
        p_signature,p_authority,p_email_consent,p_whatsapp_consent,p_publicity,p_preferred_channel,p_alternative_whatsapp,p_identifier);
    perform public.capture_registration_signature_image(receipt,p_secret,p_signature_image);
    return receipt;
end;
$$;

revoke all on function public.capture_registration_signature_image(uuid,text,jsonb),
    public.submit_public_registration_with_signature_image(text,text,uuid,uuid,text,text,date,text,text,text,text,text,boolean,boolean,boolean,boolean,text,text,jsonb,jsonb,text),
    public.submit_individual_registration_with_signature_image(text,text,uuid,uuid,text,text,date,text,text,text,text,text,boolean,boolean,boolean,boolean,text,text,jsonb,text)
    from public,anon,authenticated,service_role;
grant execute on function public.submit_public_registration_with_signature_image(text,text,uuid,uuid,text,text,date,text,text,text,text,text,boolean,boolean,boolean,boolean,text,text,jsonb,jsonb,text) to anon,authenticated;
grant execute on function public.submit_individual_registration_with_signature_image(text,text,uuid,uuid,text,text,date,text,text,text,text,text,boolean,boolean,boolean,boolean,text,text,jsonb,text) to authenticated;

create function public.read_registration_signature_image(p_org uuid,p_submission uuid)
returns jsonb language sql stable security definer set search_path='' as $$
    select jsonb_build_object('method',i.method,'png',encode(i.image_png,'base64'),
        'signedAt',i.accepted_at,'version',i.declaration_version,'name',i.signature_name)
    from public.club_registration_signature_images i
    join public.club_registration_submissions r on r.id=i.submission_id
    join public.club_registration_links l on l.id=r.link_id and l.organisation_id=p_org
    where i.submission_id=p_submission and public.club_registration_pilot_enabled(p_org)
        and public.calendar_can_manage(p_org,l.team_id)
        and exists(select from public.organisation_memberships m join public.profiles p on p.id=m.user_id and p.active
            where m.organisation_id=p_org and m.user_id=auth.uid() and m.active and m.role='super_admin');
$$;
revoke all on function public.read_registration_signature_image(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.read_registration_signature_image(uuid,uuid) to authenticated;

create function public.require_verified_signature_image_signatory()
returns trigger language plpgsql security definer set search_path='' as $$
begin
    if new.member_id is not null and old.member_id is null and new.guardian_user_id is null
        and new.public_email_verified_at is null
        and exists(select from public.club_registration_signature_images i where i.submission_id=new.id)
    then raise exception 'Verify the signatory’s contact before approving this signed application.' using errcode='22023';
    end if;
    return new;
end;
$$;
revoke all on function public.require_verified_signature_image_signatory() from public,anon,authenticated,service_role;
create trigger require_verified_signature_image_signatory before update of member_id on public.club_registration_submissions
    for each row execute function public.require_verified_signature_image_signatory();

commit;
