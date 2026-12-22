begin;

alter table public.club_registration_submissions
    alter column guardian_user_id drop not null,
    alter column verified_email drop not null,
    add column applicant_email text,
    add column public_intake_details jsonb;
alter table public.club_registration_submissions drop constraint club_registration_submissions_preferred_channel_check;
alter table public.club_registration_submissions add constraint club_registration_submissions_preferred_channel_check
    check (preferred_channel in ('none','email','whatsapp','telephone'));

alter table public.club_registration_submissions
    add constraint registration_identity_provenance
    check ((guardian_user_id is null and verified_email is null)
        or (guardian_user_id is not null and verified_email is not null));

create unique index club_registration_public_request_key
    on public.club_registration_submissions(link_id,request_id) where guardian_user_id is null;

create function public.get_public_registration_context(p_secret text)
returns jsonb language sql stable security definer set search_path='' as $$
    select jsonb_build_object('club',o.name,'team',t.name,'ageGroup',t.age_group,'season',s.season_label,
        'crest',o.logo_url,'primaryColour',o.primary_colour,'secondaryColour',o.secondary_colour,
        'individual',l.invite_email is not null,'registrationMode',l.registration_mode,
        'minimumAge',l.minimum_age,'maximumAge',l.maximum_age,'ageCutoff',l.age_cutoff,
        'declarationId',case when l.invite_email is null then d.id end,
        'declarationVersion',case when l.invite_email is null then d.version end,
        'declarationText',case when l.invite_email is null then d.declaration_text end)
    from public.club_registration_links l
    join public.organisations o on o.id=l.organisation_id
    join public.teams t on t.id=l.team_id and t.organisation_id=l.organisation_id
    join public.club_seasons s on s.id=l.season_id and s.organisation_id=l.organisation_id
    join public.club_registration_declarations d on d.id=l.declaration_id and d.organisation_id=l.organisation_id
    where p_secret ~ '^[a-f0-9]{64}$' and l.token_hash=extensions.digest(p_secret,'sha256')
      and l.revoked_at is null and l.used_at is null and l.expires_at>now()
      and public.club_registration_scope_active(l.organisation_id,l.team_id,l.season_id)
$$;
revoke all on function public.get_public_registration_context(text) from public,service_role;
grant execute on function public.get_public_registration_context(text) to anon,authenticated;


create table public.club_registration_public_photo_reservations (
    link_id uuid not null references public.club_registration_links(id),
    request_id uuid not null,
    object_path text not null unique,
    created_at timestamptz not null default now(),
    primary key(link_id,request_id)
);
alter table public.club_registration_public_photo_reservations enable row level security;
revoke all on public.club_registration_public_photo_reservations from public,anon,authenticated,service_role;

create function public.reserve_public_registration_photo(p_secret text,p_request uuid)
returns text language plpgsql security definer set search_path='' as $$
declare candidate public.club_registration_links; object_key text;
begin
    if p_secret is null or p_secret !~ '^[a-f0-9]{64}$' or p_request is null then return null; end if;
    select l.* into candidate from public.club_registration_links l
    where l.token_hash=extensions.digest(p_secret,'sha256') and l.invite_email is null and l.corrects_submission_id is null
      and l.revoked_at is null and l.expires_at>now() and l.used_at is null
      and public.club_registration_scope_active(l.organisation_id,l.team_id,l.season_id)
    for update;
    if not found or exists(select from public.club_registration_submissions
        where link_id=candidate.id and request_id=p_request and guardian_user_id is null)
    then return null; end if;
    select r.object_path into object_key from public.club_registration_public_photo_reservations r
    where r.link_id=candidate.id and r.request_id=p_request;
    if found then return object_key; end if;
    if (select count(*) from public.club_registration_public_photo_reservations r
        where r.link_id=candidate.id and r.created_at>now()-interval '1 hour')>=40 then return null; end if;
    object_key:=candidate.organisation_id::text||'/'||candidate.id::text||'/'||gen_random_uuid()::text||'.jpg';
    insert into public.club_registration_public_photo_reservations(link_id,request_id,object_path)
    values(candidate.id,p_request,object_key);
    return object_key;
end;
$$;
revoke all on function public.reserve_public_registration_photo(text,uuid) from public,anon,authenticated;
grant execute on function public.reserve_public_registration_photo(text,uuid) to service_role;

create function public.submit_public_club_registration(
    p_secret text,p_request uuid,p_declaration uuid,p_first text,p_last text,p_dob date,
    p_guardian text,p_applicant_email text,p_mobile text,p_relationship text,p_signature text,p_authority boolean,
    p_email_consent boolean,p_whatsapp_consent boolean,p_publicity boolean,
    p_preferred_channel text,p_alternative_whatsapp text,p_details jsonb
) returns uuid language plpgsql security definer set search_path='' as $$
declare
    link public.club_registration_links;
    receipt uuid;
    birth_age integer;
    contact jsonb;
    medical jsonb;
    permissions jsonb;
    photo_path text;
    email text := nullif(lower(btrim(p_applicant_email)),'');
    mobile text := public.normalise_squad_guardian_phone(p_mobile);
    alternate text := public.normalise_squad_guardian_phone(p_alternative_whatsapp);
begin
    if p_secret is null or p_secret !~ '^[a-f0-9]{64}$' or p_request is null then
        raise exception 'Registration link unavailable.' using errcode='42501';
    end if;
    select l.* into link from public.club_registration_links l
    where l.token_hash=extensions.digest(p_secret,'sha256') and l.invite_email is null and l.corrects_submission_id is null
      and l.revoked_at is null and l.expires_at>now() and l.used_at is null
      and public.club_registration_scope_active(l.organisation_id,l.team_id,l.season_id)
    for update;
    if not found then raise exception 'Registration link unavailable.' using errcode='42501'; end if;

    select id into receipt from public.club_registration_submissions
    where link_id=link.id and request_id=p_request and guardian_user_id is null;
    if found then return receipt; end if;

    if p_declaration is distinct from link.declaration_id or p_authority is distinct from true
       or coalesce(length(btrim(p_first)),0) not between 1 and 100
       or coalesce(length(btrim(p_last)),0) not between 1 and 100
       or coalesce(length(btrim(p_guardian)),0) not between 1 and 160
       or coalesce(length(btrim(p_signature)),0) not between 1 and 160
       or email is not null and (length(email)>254 or email !~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$')
       or nullif(btrim(p_mobile),'') is not null and coalesce(mobile,'') !~ '^\+[1-9][0-9]{7,14}$'
       or nullif(btrim(p_alternative_whatsapp),'') is not null and coalesce(alternate,'') !~ '^\+[1-9][0-9]{7,14}$'
       or coalesce(p_preferred_channel,'') not in ('none','email','whatsapp','telephone')
       or (p_preferred_channel='email' and email is null)
       or (p_preferred_channel='telephone' and mobile is null)
       or (p_preferred_channel='whatsapp' and coalesce(alternate,mobile) is null)
       or (p_preferred_channel='none' and email is null and mobile is null)
       or p_dob>current_date
    then raise exception 'Complete the player, contact and declaration details.' using errcode='22023'; end if;

    if link.registration_mode='youth' then
        if p_dob is null or p_dob <= (current_date-interval '18 years')::date
            or coalesce(p_relationship,'') not in ('mother','father','parent','legal guardian','other')
        then raise exception 'Youth registration requires a valid date of birth and guardian authority.' using errcode='22023'; end if;
    elsif p_relationship is distinct from 'self' or p_dob>(current_date-interval '18 years')::date
       or exists(select from public.teams t where t.id=link.team_id
           and lower(btrim(coalesce(t.age_group,''))) ~ '^(u|under[ -]*)(0?[1-9]|1[0-8])([^0-9]|$)')
    then raise exception 'Adult registration requires adult eligibility and a non-youth team.' using errcode='22023'; end if;

    if link.minimum_age is not null or link.maximum_age is not null then
        if p_dob is null or p_dob>link.age_cutoff then
            raise exception 'Enter a date of birth for the age check.' using errcode='22023';
        end if;
        birth_age:=extract(year from age(link.age_cutoff,p_dob))::integer;
        if birth_age<link.minimum_age or birth_age>link.maximum_age then
            raise exception 'This player does not meet the team age requirements.' using errcode='22023';
        end if;
    end if;


    if jsonb_typeof(p_details) is distinct from 'object' or length(p_details::text)>12000 then
        raise exception 'Complete the safeguarding sections.' using errcode='22023';
    end if;
    foreach contact in array array[p_details->'emergencyPrimary',p_details->'emergencySecondary'] loop
        if contact is not null and contact <> 'null'::jsonb and (
            jsonb_typeof(contact) is distinct from 'object'
            or coalesce(length(btrim(contact->>'name')),0) not between 1 and 160
            or coalesce(length(btrim(contact->>'relationship')),0) not between 1 and 80
            or coalesce(public.normalise_squad_guardian_phone(contact->>'phone'),'') !~ '^\+[1-9][0-9]{7,14}$'
            or coalesce(contact->>'email','') <> '' and
               (length(contact->>'email')>254 or (contact->>'email') !~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$')
        ) then raise exception 'Enter valid emergency contact details.' using errcode='22023'; end if;
    end loop;
    if jsonb_typeof(p_details->'emergencyPrimary') is distinct from 'object' then
        raise exception 'A primary emergency contact is required.' using errcode='22023';
    end if;
    medical:=p_details->'medical';
    if coalesce(medical->>'choice','') not in ('none','conditions','private')
       or (medical->>'choice'='conditions' and coalesce(length(btrim(medical->>'details')),0) not between 1 and 2000)
       or coalesce(length(medical->>'instructions'),0)>2000
       or coalesce(length(medical->>'details'),0)>2000 then
        raise exception 'Complete the medical declaration.' using errcode='22023';
    end if;
    permissions:=p_details->'media';
    if exists(select from unnest(array['website','social','highlights','livestream','promotion']) as k(key)
              where jsonb_typeof(permissions->k.key) is distinct from 'boolean') then
        raise exception 'Record a decision for each media permission.' using errcode='22023';
    end if;
    if p_details->'includePhoto'='true'::jsonb then
        select r.object_path into photo_path from public.club_registration_public_photo_reservations r
        join storage.objects o on o.bucket_id='club-registration-photos' and o.name=r.object_path
        where r.link_id=link.id and r.request_id=p_request;
        if photo_path is null then raise exception 'The private photograph is missing.' using errcode='22023'; end if;
    end if;

    perform pg_advisory_xact_lock(hashtextextended('public-registration:'||link.organisation_id::text,0));
    if (select count(*) from public.club_registration_submissions r
        where r.link_id=link.id and r.guardian_user_id is null and r.submitted_at>now()-interval '1 hour')>=75
    then raise exception 'This link is temporarily busy. Try again later.' using errcode='22023'; end if;
    if (select count(*) from public.club_registration_submissions r join public.club_registration_links l on l.id=r.link_id
        where l.organisation_id=link.organisation_id and r.guardian_user_id is null
          and r.submitted_at>now()-interval '1 day'
          and (r.applicant_email=email or (mobile is not null and r.guardian_mobile=mobile)))>=5
    then raise exception 'Daily application limit reached. Contact the club.' using errcode='22023'; end if;
    if exists(select from public.club_registration_submissions r join public.club_registration_links l on l.id=r.link_id
        where l.organisation_id=link.organisation_id and l.team_id=link.team_id and l.season_id=link.season_id
          and r.guardian_user_id is null and r.date_of_birth is not distinct from p_dob
          and lower(r.player_first_name)=lower(btrim(p_first)) and lower(r.player_last_name)=lower(btrim(p_last))
          and (r.applicant_email=email or (mobile is not null and r.guardian_mobile=mobile)))
    then raise exception 'An application already exists for these details. Contact the club if you need to make a change.' using errcode='23505'; end if;

    insert into public.club_registration_submissions(link_id,request_id,applicant_email,player_first_name,
        player_last_name,date_of_birth,guardian_name,guardian_mobile,relationship_type,signature_name,
        email_consent,whatsapp_consent,publicity_permission,preferred_channel,alternative_whatsapp,public_intake_details,photo_path)
    values(link.id,p_request,email,btrim(p_first),btrim(p_last),p_dob,btrim(p_guardian),coalesce(mobile,''),
        p_relationship,btrim(p_signature),coalesce(p_email_consent,false),coalesce(p_whatsapp_consent,false),
        false,p_preferred_channel,nullif(alternate,mobile),p_details || jsonb_build_object('permissionVersion','public-media-v1'),photo_path)
    returning id into receipt;
    return receipt;
end;
$$;
revoke all on function public.submit_public_club_registration(text,uuid,uuid,text,text,date,text,text,text,text,text,boolean,boolean,boolean,boolean,text,text,jsonb) from public,service_role;
grant execute on function public.submit_public_club_registration(text,uuid,uuid,text,text,date,text,text,text,text,text,boolean,boolean,boolean,boolean,text,text,jsonb) to anon,authenticated;

create or replace function public.approve_club_registration(p_org uuid,p_submission uuid,p_existing_guardian uuid default null)
returns uuid language plpgsql security definer set search_path='' as $$
declare
    registration public.club_registration_submissions;
    registration_link public.club_registration_links;
    member uuid;
begin
    if not public.club_registration_pilot_enabled(p_org) then
        raise exception 'Registration is unavailable for this club.' using errcode='42501';
    end if;
    select s.* into registration from public.club_registration_submissions s
    join public.club_registration_links l on l.id=s.link_id
    where s.id=p_submission and l.organisation_id=p_org and auth.uid() is not null
      and public.has_customer_communications_membership(p_org,true)
      and public.calendar_can_manage(p_org,l.team_id)
    for update of s;
    if registration.id is null then raise exception 'Registration unavailable.' using errcode='42501'; end if;
    if registration.member_id is not null then return registration.member_id; end if;
    if registration.guardian_user_id is null then
        raise exception 'Verify the applicant’s contact and authority before approving this public application.' using errcode='42501';
    end if;
    select * into strict registration_link from public.club_registration_links where id=registration.link_id;
    if not public.club_registration_scope_active(p_org,registration_link.team_id,registration_link.season_id)
    then raise exception 'This team and season are unavailable.' using errcode='42501'; end if;

    perform pg_advisory_xact_lock(hashtextextended('digital-squad:'||p_org::text||':'||registration_link.team_id::text||':'||registration_link.season_id::text,0));
    if exists(select from public.club_squad_members sm
        join public.club_players p on p.id=sm.player_id and p.organisation_id=p_org
        where sm.organisation_id=p_org and sm.team_id=registration_link.team_id and sm.season_id=registration_link.season_id
          and lower(btrim(p.first_name))=lower(registration.player_first_name)
          and lower(btrim(p.last_name))=lower(registration.player_last_name))
    then raise exception 'A player with this name is already in this squad. Review the existing player before approving.' using errcode='23505'; end if;
    if registration.review_state is not null then
        raise exception 'Resolve the application review before enrolling this player.' using errcode='22023';
    end if;
    if registration_link.registration_mode='adult' then
        if p_existing_guardian is not null then
            raise exception 'Adult applications do not use guardian contacts.' using errcode='22023';
        end if;
        member := public.save_squad_player_registration(p_org,registration_link.season_id,registration_link.team_id,null,
            jsonb_build_object('first_name',registration.player_first_name,'last_name',registration.player_last_name,
                'registration_status','registered','sign_on_fee_status','not_due','email',registration.verified_email,
                'phone',registration.guardian_mobile,'squad_contact_preference',registration.preferred_channel,'squad_email_consent',registration.email_consent),
            'adult','[]'::jsonb);
        update public.club_registration_submissions set member_id=member,approved_at=clock_timestamp(),approved_by=auth.uid()
        where id=registration.id;
        return member;
    end if;
    if p_existing_guardian is not null and not exists(
        select from public.communication_contacts c
        where c.id=p_existing_guardian and c.organisation_id=p_org and c.team_id=registration_link.team_id
          and c.subject_type='guardian' and c.active and lower(btrim(c.email))=registration.verified_email
          and c.phone_e164=registration.guardian_mobile and c.operational_email_enabled=registration.email_consent
          and c.operational_whatsapp_enabled=registration.whatsapp_consent
          and coalesce(c.whatsapp_e164,c.phone_e164)=coalesce(registration.alternative_whatsapp,registration.guardian_mobile)
          and coalesce(c.squad_contact_preference,'none')=registration.preferred_channel
    ) then raise exception 'Existing guardian details require staff review.' using errcode='22023'; end if;

    member := public.save_squad_player_registration(p_org,registration_link.season_id,registration_link.team_id,null,
        jsonb_build_object('first_name',registration.player_first_name,'last_name',registration.player_last_name,
                           'registration_status','registered','sign_on_fee_status','not_due'),
        'minor',jsonb_build_array(jsonb_build_object(
            'contact_id',p_existing_guardian,'name',registration.guardian_name,'email',registration.verified_email,
            'phone',registration.guardian_mobile,'whatsapp',registration.alternative_whatsapp,'relationship',registration.relationship_type,'preference',registration.preferred_channel,
            'authorised',true,'email_consent',registration.email_consent,'whatsapp_consent',false)));
    update public.club_registration_submissions set member_id=member,approved_at=clock_timestamp(),approved_by=auth.uid()
    where id=registration.id;
    return member;
end;
$$;

create or replace function public.list_club_registration_workspace(p_org uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
    if not public.club_registration_pilot_enabled(p_org) then
        raise exception 'Registration is unavailable for this club.' using errcode='42501';
    end if;
    if auth.uid() is null or not public.has_customer_communications_membership(p_org,true) then
        raise exception 'Club administrator access required.' using errcode='42501';
    end if;
    return jsonb_build_object(
        'scopes',coalesce((select jsonb_agg(jsonb_build_object('teamId',t.id,'seasonId',s.id,'label',t.name||' · '||s.season_label) order by t.name,s.season_label)
            from public.club_team_seasons ts join public.teams t on t.id=ts.team_id
            join public.club_seasons s on s.id=ts.season_id
            where ts.organisation_id=p_org and public.club_registration_scope_active(p_org,t.id,s.id)
              and public.calendar_can_manage(p_org,t.id)),'[]'::jsonb),
        'declarations',coalesce((select jsonb_agg(jsonb_build_object('id',d.id,'version',d.version) order by d.version)
            from public.club_registration_declarations d where d.organisation_id=p_org),'[]'::jsonb),
        'links',coalesce((select jsonb_agg(to_jsonb(l)) from (
            select l.id,t.name as team,s.season_label as season,l.expires_at,l.revoked_at,l.used_at,l.invite_email is not null as individual
            from public.club_registration_links l join public.teams t on t.id=l.team_id join public.club_seasons s on s.id=l.season_id
            where l.organisation_id=p_org and public.calendar_can_manage(p_org,l.team_id)
            order by l.created_at desc limit 100) l),'[]'::jsonb),
        'submissions',coalesce((select jsonb_agg(to_jsonb(r)) from (
            select r.id,r.player_first_name,r.player_last_name,t.name as team,r.submitted_at,r.approved_at,r.review_state,r.review_reason,r.date_of_birth,
                r.guardian_name,r.verified_email,r.photo_path,r.guardian_mobile,r.preferred_channel,r.alternative_whatsapp,r.relationship_type,r.signature_name,d.version,
                r.email_consent,r.whatsapp_consent,r.publicity_permission,
                (select jsonb_agg(jsonb_build_object('id',c.id,'name',c.display_name) order by c.display_name)
                    from public.communication_contacts c where c.organisation_id=p_org and c.team_id=l.team_id
                        and c.subject_type='guardian' and c.active and lower(btrim(c.email))=r.verified_email
                        and c.phone_e164=r.guardian_mobile
                        and coalesce(c.whatsapp_e164,c.phone_e164)=coalesce(r.alternative_whatsapp,r.guardian_mobile)
                        and coalesce(c.squad_contact_preference,'none')=r.preferred_channel) as guardian_matches,
                exists(select from public.communication_contacts conflict
                    where conflict.organisation_id=p_org and conflict.subject_type='guardian'
                      and (lower(btrim(conflict.email))=r.verified_email
                           or r.guardian_mobile in (conflict.phone_e164,conflict.whatsapp_e164)
                           or r.alternative_whatsapp in (conflict.phone_e164,conflict.whatsapp_e164))) as guardian_conflict, r.guardian_user_id is null as public_unverified, r.applicant_email
            from public.club_registration_submissions r join public.club_registration_links l on l.id=r.link_id
            join public.teams t on t.id=l.team_id join public.club_registration_declarations d on d.id=l.declaration_id
            where l.organisation_id=p_org and public.calendar_can_manage(p_org,l.team_id)
            order by r.submitted_at desc limit 100) r),'[]'::jsonb)
    );
end;
$$;

create or replace function public.issue_club_registration_correction(p_org uuid,p_submission uuid)
returns table(link_id uuid,secret text)
language plpgsql security definer set search_path='' as $$
declare item public.club_registration_submissions; source public.club_registration_links; issued record;
begin
    if not public.club_registration_pilot_enabled(p_org) then
        raise exception 'Registration is unavailable for this club.' using errcode='42501';
    end if;
    if auth.uid() is null or not public.has_customer_communications_membership(p_org,true) then
        raise exception 'Club registration access required.' using errcode='42501';
    end if;
    select r.* into item from public.club_registration_submissions r
    join public.club_registration_links l on l.id=r.link_id
    where r.id=p_submission and l.organisation_id=p_org and public.calendar_can_manage(p_org,l.team_id)
    for update of r;
    if not found or item.guardian_user_id is null then raise exception 'Registration unavailable.' using errcode='42501'; end if;
    if item.review_state is distinct from 'correction_requested' or item.member_id is not null then
        raise exception 'A correction must be requested before issuing a correction link.' using errcode='22023';
    end if;
    select l.* into source from public.club_registration_links l where l.id=item.link_id;
    update public.club_registration_links l set revoked_at=now()
    where l.corrects_submission_id=item.id and l.revoked_at is null and l.used_at is null;
    if exists(select from public.club_registration_links l where l.corrects_submission_id=item.id and l.used_at is not null) then
        raise exception 'A corrected application has already been submitted.' using errcode='22023';
    end if;
    select * into strict issued from public.issue_club_registration_with_eligibility(
        p_org,source.team_id,source.season_id,source.declaration_id,now()+interval '7 days',item.verified_email,
        false,source.registration_mode,source.minimum_age,source.maximum_age,source.age_cutoff
    );
    update public.club_registration_links l set corrects_submission_id=item.id where l.id=issued.link_id;
    return query select issued.link_id,issued.secret;
end;
$$;

create function public.get_public_registration_review(p_org uuid,p_submission uuid)
returns jsonb language sql stable security definer set search_path='' as $$
    select jsonb_build_object(
        'emergencyPrimary',r.public_intake_details->'emergencyPrimary',
        'emergencySecondary',r.public_intake_details->'emergencySecondary',
        'media',r.public_intake_details->'media',
        'permissionVersion',r.public_intake_details->'permissionVersion',
        'medicalReviewRequired',r.public_intake_details->'medical'->>'choice' in ('conditions','private'))
    from public.club_registration_submissions r
    join public.club_registration_links l on l.id=r.link_id
    where r.id=p_submission and l.organisation_id=p_org and r.public_intake_details is not null
      and auth.uid() is not null and public.club_registration_pilot_enabled(p_org)
      and public.has_customer_communications_membership(p_org,true)
      and public.calendar_can_manage(p_org,l.team_id)
$$;
revoke all on function public.get_public_registration_review(uuid,uuid) from public,anon,service_role;
grant execute on function public.get_public_registration_review(uuid,uuid) to authenticated;

create function public.get_squad_digital_registration(p_org uuid,p_member uuid)
returns jsonb language sql stable security definer set search_path='' as $$
    select jsonb_build_object('photoPath',r.photo_path,'declarationVersion',d.version,
        'signatureName',r.signature_name,'submittedAt',r.submitted_at,'approvedAt',r.approved_at)
    from public.club_registration_submissions r
    join public.club_registration_links l on l.id=r.link_id
    join public.club_registration_declarations d on d.id=l.declaration_id and d.organisation_id=l.organisation_id
    join public.club_squad_members s on s.id=r.member_id and s.organisation_id=l.organisation_id and s.team_id=l.team_id
    where s.id=p_member and l.organisation_id=p_org and r.approved_at is not null and auth.uid() is not null
      and public.club_registration_pilot_enabled(p_org)
      and public.has_customer_communications_membership(p_org,true)
      and public.calendar_can_manage(p_org,s.team_id)
$$;
revoke all on function public.get_squad_digital_registration(uuid,uuid) from public,anon,service_role;
grant execute on function public.get_squad_digital_registration(uuid,uuid) to authenticated;

commit;
