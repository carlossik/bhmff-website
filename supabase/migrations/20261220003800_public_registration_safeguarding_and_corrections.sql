begin;

create table public.club_registration_safeguarding_staff (
    organisation_id uuid not null references public.organisations(id),
    user_id uuid not null,
    granted_at timestamptz not null default now(),
    revoked_at timestamptz,
    primary key(organisation_id,user_id)
);
create table public.club_registration_safeguarding_events (
    id bigint generated always as identity primary key,
    submission_id uuid not null references public.club_registration_submissions(id),
    actor_id uuid not null,
    action text not null check(action in ('read','cleared','hold')),
    created_at timestamptz not null default now()
);
alter table public.club_registration_safeguarding_staff enable row level security;
alter table public.club_registration_safeguarding_events enable row level security;
revoke all on public.club_registration_safeguarding_staff,public.club_registration_safeguarding_events from public,anon,authenticated,service_role;
alter table public.club_registration_submissions add column participation_clearance text
    check (participation_clearance in ('cleared','hold'));

create function public.review_registration_safeguarding(p_org uuid,p_submission uuid,p_clearance text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare application public.club_registration_submissions;
begin
    if not public.club_registration_pilot_enabled(p_org)
       or not exists(select from public.club_registration_safeguarding_staff g
             join public.organisation_memberships m on m.organisation_id=g.organisation_id and m.user_id=g.user_id and m.active
             join public.profiles p on p.id=g.user_id and p.active
             where g.organisation_id=p_org and g.user_id=auth.uid() and g.revoked_at is null)
    then raise exception 'Safeguarding access required.' using errcode='42501'; end if;
    select r.* into application from public.club_registration_submissions r join public.club_registration_links l on l.id=r.link_id
    where r.id=p_submission and r.public_intake_details is not null and l.organisation_id=p_org
      and public.calendar_can_manage(p_org,l.team_id) for update of r;
    if not found then raise exception 'Application unavailable.' using errcode='42501'; end if;
    if p_clearance is not null then
        if p_clearance not in ('cleared','hold') then raise exception 'Invalid clearance decision.' using errcode='22023'; end if;
        update public.club_registration_submissions set participation_clearance=p_clearance where id=p_submission;
    end if;
    insert into public.club_registration_safeguarding_events(submission_id,actor_id,action)
    values(p_submission,auth.uid(),coalesce(p_clearance,'read'));
    return jsonb_build_object('medical',application.public_intake_details->'medical',
        'participationClearance',coalesce(p_clearance,application.participation_clearance,'pending'));
end;
$$;
revoke all on function public.review_registration_safeguarding(uuid,uuid,text) from public,anon,service_role;
grant execute on function public.review_registration_safeguarding(uuid,uuid,text) to authenticated;

create table public.club_registration_media_withdrawals (
    submission_id uuid not null references public.club_registration_submissions(id),
    permission text not null check(permission in ('website','social','highlights','livestream','promotion')),
    recorded_by uuid not null,
    reason text not null check(length(reason) between 1 and 500),
    recorded_at timestamptz not null default now(),
    primary key(submission_id,permission)
);
alter table public.club_registration_media_withdrawals enable row level security;
revoke all on public.club_registration_media_withdrawals from public,anon,authenticated,service_role;

create function public.withdraw_registration_media_permission(p_org uuid,p_submission uuid,p_permission text,p_reason text)
returns void language plpgsql security definer set search_path='' as $$
begin
    if not public.club_registration_pilot_enabled(p_org) or auth.uid() is null
       or not public.has_customer_communications_membership(p_org,true)
       or not exists(select from public.club_registration_submissions r join public.club_registration_links l on l.id=r.link_id
             where r.id=p_submission and l.organisation_id=p_org and public.calendar_can_manage(p_org,l.team_id)
               and r.public_intake_details->'media'->p_permission='true'::jsonb) then
        raise exception 'An authorised, permitted registration record is required.' using errcode='42501';
    end if;
    if coalesce(length(btrim(p_reason)),0) not between 1 and 500 then
        raise exception 'Record how the withdrawal request was confirmed.' using errcode='22023';
    end if;
    insert into public.club_registration_media_withdrawals(submission_id,permission,recorded_by,reason)
    values(p_submission,p_permission,auth.uid(),btrim(p_reason))
    on conflict(submission_id,permission) do nothing;
end;
$$;
revoke all on function public.withdraw_registration_media_permission(uuid,uuid,text,text) from public,anon,service_role;
grant execute on function public.withdraw_registration_media_permission(uuid,uuid,text,text) to authenticated;

create or replace function public.get_public_registration_context(p_secret text)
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

create or replace function public.reserve_public_registration_photo(p_secret text,p_request uuid)
returns text language plpgsql security definer set search_path='' as $$
declare candidate public.club_registration_links; object_key text;
begin
    if p_secret is null or p_secret !~ '^[a-f0-9]{64}$' or p_request is null then return null; end if;
    select l.* into candidate from public.club_registration_links l
    where l.token_hash=extensions.digest(p_secret,'sha256') and l.invite_email is null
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
    if not found then raise exception 'Registration unavailable.' using errcode='42501'; end if;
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
        p_org,source.team_id,source.season_id,source.declaration_id,now()+interval '7 days',case when item.guardian_user_id is null then null else item.verified_email end,
        false,source.registration_mode,source.minimum_age,source.maximum_age,source.age_cutoff
    );
    update public.club_registration_links l set corrects_submission_id=item.id where l.id=issued.link_id;
    return query select issued.link_id,issued.secret;
end;
$$;

create or replace function public.submit_public_club_registration(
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
    where l.token_hash=extensions.digest(p_secret,'sha256') and l.invite_email is null
      and l.revoked_at is null and l.expires_at>now()
      and public.club_registration_scope_active(l.organisation_id,l.team_id,l.season_id)
    for update;
    if not found then raise exception 'Registration link unavailable.' using errcode='42501'; end if;

    select id into receipt from public.club_registration_submissions
    where link_id=link.id and request_id=p_request and guardian_user_id is null;
    if found then return receipt; end if;
    if link.used_at is not null then raise exception 'Registration link unavailable.' using errcode='42501'; end if;
    if link.corrects_submission_id is not null and not exists (
        select from public.club_registration_submissions predecessor
        where predecessor.id=link.corrects_submission_id and predecessor.guardian_user_id is null
          and predecessor.review_state='correction_requested' and predecessor.approved_at is null
          and (predecessor.public_email_verified_at is null or predecessor.applicant_email=email)
    ) then raise exception 'This correction link is unavailable for the contact entered.' using errcode='42501'; end if;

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
          and not exists (
              with recursive prior_submission(id) as (
                  select link.corrects_submission_id where link.corrects_submission_id is not null
                  union
                  select previous_link.corrects_submission_id from prior_submission prior
                  join public.club_registration_submissions previous on previous.id=prior.id
                  join public.club_registration_links previous_link on previous_link.id=previous.link_id
                  where previous_link.corrects_submission_id is not null
              )
              select from prior_submission prior where prior.id=r.id
          )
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
    if link.corrects_submission_id is not null then
        update public.club_registration_links set used_at=now() where id=link.id;
    end if;
    return receipt;
end;
$$;

create or replace function public.get_public_registration_review(p_org uuid,p_submission uuid)
returns jsonb language sql stable security definer set search_path='' as $$
    select jsonb_build_object(
        'emergencyPrimary',r.public_intake_details->'emergencyPrimary',
        'emergencySecondary',r.public_intake_details->'emergencySecondary',
        'media', (r.public_intake_details->'media') || coalesce(
            (select jsonb_object_agg(w.permission,false) from public.club_registration_media_withdrawals w where w.submission_id=r.id),
            '{}'::jsonb),
        'withdrawnMedia', coalesce((select jsonb_agg(w.permission) from public.club_registration_media_withdrawals w where w.submission_id=r.id),'[]'::jsonb),
        'participationClearance', coalesce(r.participation_clearance,'pending'),
        'permissionVersion',r.public_intake_details->'permissionVersion',
        'medicalReviewRequired',r.public_intake_details->'medical'->>'choice' in ('conditions','private'))
    from public.club_registration_submissions r
    join public.club_registration_links l on l.id=r.link_id
    where r.id=p_submission and l.organisation_id=p_org and r.public_intake_details is not null
      and auth.uid() is not null and public.club_registration_pilot_enabled(p_org)
      and public.has_customer_communications_membership(p_org,true)
      and public.calendar_can_manage(p_org,l.team_id)
$$;

create or replace function public.approve_club_registration(p_org uuid,p_submission uuid,p_existing_guardian uuid default null)
returns uuid language plpgsql security definer set search_path='' as $$
declare
    registration public.club_registration_submissions;
    registration_link public.club_registration_links;
    member uuid;
    shared_guardian public.communication_contacts;
    shared_player uuid;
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
        if registration.public_email_verified_at is null or registration.public_authority_reviewed_at is null
           or registration.public_authority_reviewed_by is distinct from auth.uid() then
            raise exception 'Verify the applicant’s contact and authority before approving this public application.' using errcode='42501';
        end if;
        registration.verified_email:=registration.applicant_email;
        if registration.preferred_channel='telephone' then registration.preferred_channel:='none'; end if;
        if p_existing_guardian is not null and not exists(select from public.communication_contacts c
            where c.id=p_existing_guardian and c.organisation_id=p_org and c.active and c.subject_type='guardian'
              and lower(btrim(c.email))=registration.verified_email
              and c.phone_e164=nullif(registration.guardian_mobile,''))
        then raise exception 'Reconcile changed guardian destinations before approval.' using errcode='22023'; end if;
    end if;    select * into strict registration_link from public.club_registration_links where id=registration.link_id;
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
    if registration.guardian_user_id is null and p_existing_guardian is not null then
        select c.* into shared_guardian from public.communication_contacts c
        where c.id=p_existing_guardian and c.organisation_id=p_org and c.subject_type='guardian' and c.active
          and lower(btrim(c.email))=registration.verified_email and c.phone_e164=nullif(registration.guardian_mobile,'')
          and coalesce(c.whatsapp_e164,c.phone_e164)=coalesce(registration.alternative_whatsapp,registration.guardian_mobile)
          and exists(select from public.club_calendar_guardians g
              join public.club_players p on p.id=g.player_id and p.organisation_id=p_org
              where g.contact_id=c.id and g.revoked_at is null and g.email is not distinct from c.email
                and g.whatsapp_phone is not distinct from coalesce(c.whatsapp_e164,c.phone_e164))
        for update;
        if not found then raise exception 'Reconcile this guardian’s contact and active authority before approval.' using errcode='22023'; end if;
        insert into public.club_players(organisation_id,first_name,last_name,public_name_enabled,squad_age_classification)
        values(p_org,registration.player_first_name,registration.player_last_name,false,'minor') returning id into shared_player;
        insert into public.club_squad_members(organisation_id,season_id,team_id,player_id,registration_status,sign_on_fee_status)
        values(p_org,registration_link.season_id,registration_link.team_id,shared_player,'registered','not_due') returning id into member;
        insert into public.club_calendar_guardians(contact_id,player_id,email,whatsapp_phone,verified_by,squad_relationship_type)
        values(shared_guardian.id,shared_player,shared_guardian.email,coalesce(shared_guardian.whatsapp_e164,shared_guardian.phone_e164),auth.uid(),registration.relationship_type);
        insert into public.club_guardian_contact_audit(organisation_id,contact_id,player_id,actor_user_id,changed_fields)
        values(p_org,shared_guardian.id,shared_player,auth.uid(),array['digital_guardian_authority']);
        update public.club_registration_submissions set member_id=member,approved_at=clock_timestamp(),approved_by=auth.uid()
        where id=registration.id;
        return member;
    end if;

    if p_existing_guardian is not null and not exists(
        select from public.communication_contacts c
        where c.id=p_existing_guardian and c.organisation_id=p_org and c.team_id=registration_link.team_id
          and c.subject_type='guardian' and c.active and lower(btrim(c.email))=registration.verified_email
          and c.phone_e164=registration.guardian_mobile and (registration.guardian_user_id is null or c.operational_email_enabled=registration.email_consent)
          and (registration.guardian_user_id is null or c.operational_whatsapp_enabled=registration.whatsapp_consent)
          and coalesce(c.whatsapp_e164,c.phone_e164)=coalesce(registration.alternative_whatsapp,registration.guardian_mobile)
          and (registration.guardian_user_id is null or coalesce(c.squad_contact_preference,'none')=registration.preferred_channel)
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

commit;
