begin;

alter table public.club_registration_submissions
    add column public_email_verified_at timestamptz,
    add column public_authority_reviewed_at timestamptz,
    add column public_authority_reviewed_by uuid;

create table public.club_registration_email_challenges (
    id uuid primary key default gen_random_uuid(),
    submission_id uuid not null references public.club_registration_submissions(id),
    destination text not null,
    secret_hash bytea not null,
    issued_at timestamptz not null default now(),
    expires_at timestamptz not null,
    consumed_at timestamptz,
    superseded_at timestamptz
);
alter table public.club_registration_email_challenges enable row level security;
revoke all on public.club_registration_email_challenges from public,anon,authenticated,service_role;
create index club_registration_email_challenge_submission on public.club_registration_email_challenges(submission_id,issued_at desc);

create function public.issue_public_registration_email_challenge(p_secret text,p_request uuid,p_submission uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare application public.club_registration_submissions;
        challenge uuid;
        raw_code text;
        last_issue timestamptz;
begin
    if p_secret is null or p_secret !~ '^[a-f0-9]{64}$' or p_request is null then return null; end if;
    select r.* into application from public.club_registration_submissions r
    join public.club_registration_links l on l.id=r.link_id
    where r.id=p_submission and r.request_id=p_request and r.guardian_user_id is null
      and r.public_email_verified_at is null and r.applicant_email is not null and r.review_state is null
      and l.token_hash=extensions.digest(p_secret,'sha256') and l.revoked_at is null and l.expires_at>now()
      and public.club_registration_scope_active(l.organisation_id,l.team_id,l.season_id)
    for update of r;
    if not found then return null; end if;
    perform pg_advisory_xact_lock(hashtextextended('registration-email:'||application.applicant_email,0));
    select max(c.issued_at) into last_issue from public.club_registration_email_challenges c
    where c.destination=application.applicant_email;
    if last_issue>now()-interval '2 minutes' or
       (select count(*) from public.club_registration_email_challenges c where c.destination=application.applicant_email
         and c.issued_at>now()-interval '1 day')>=5 then return null; end if;
    update public.club_registration_email_challenges c set superseded_at=now()
    where c.submission_id=application.id and c.consumed_at is null and c.superseded_at is null;
    raw_code:=encode(extensions.gen_random_bytes(24),'hex');
    insert into public.club_registration_email_challenges(submission_id,destination,secret_hash,expires_at)
    values(application.id,application.applicant_email,extensions.digest(raw_code,'sha256'),now()+interval '30 minutes')
    returning id into challenge;
    return jsonb_build_object('id',challenge,'code',raw_code,'destination',application.applicant_email);
end;
$$;
revoke all on function public.issue_public_registration_email_challenge(text,uuid,uuid) from public,anon,authenticated;
grant execute on function public.issue_public_registration_email_challenge(text,uuid,uuid) to service_role;

create function public.verify_public_registration_email(p_secret text,p_request uuid,p_submission uuid,p_code text)
returns boolean language plpgsql security definer set search_path='' as $$
declare application public.club_registration_submissions; matched uuid;
begin
    if p_secret is null or p_secret !~ '^[a-f0-9]{64}$'
       or p_code is null or lower(btrim(p_code)) !~ '^[a-f0-9]{48}$' then return false; end if;
    select r.* into application from public.club_registration_submissions r
    join public.club_registration_links l on l.id=r.link_id
    where r.id=p_submission and r.request_id=p_request and r.guardian_user_id is null and r.review_state is null
      and l.token_hash=extensions.digest(p_secret,'sha256') and l.revoked_at is null and l.expires_at>now()
      and public.club_registration_scope_active(l.organisation_id,l.team_id,l.season_id)
    for update of r;
    if not found then return false; end if;
    update public.club_registration_email_challenges c set consumed_at=now()
    where c.submission_id=application.id and c.destination=application.applicant_email
      and c.secret_hash=extensions.digest(lower(btrim(p_code)),'sha256')
      and c.expires_at>now() and c.superseded_at is null and c.consumed_at is null
    returning c.id into matched;
    if matched is null then return false; end if;
    update public.club_registration_submissions set public_email_verified_at=now() where id=application.id;
    return true;
end;
$$;
revoke all on function public.verify_public_registration_email(text,uuid,uuid,text) from public,service_role;
grant execute on function public.verify_public_registration_email(text,uuid,uuid,text) to anon,authenticated;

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
                           or r.alternative_whatsapp in (conflict.phone_e164,conflict.whatsapp_e164))) as guardian_conflict, r.guardian_user_id is null as public_unverified, r.applicant_email, r.public_email_verified_at
            from public.club_registration_submissions r join public.club_registration_links l on l.id=r.link_id
            join public.teams t on t.id=l.team_id join public.club_registration_declarations d on d.id=l.declaration_id
            where l.organisation_id=p_org and public.calendar_can_manage(p_org,l.team_id)
            order by r.submitted_at desc limit 100) r),'[]'::jsonb)
    );
end;
$$;

create function public.list_public_registration_guardian_candidates(p_org uuid,p_submission uuid)
returns table(contact_id uuid,display_name text,owner_team text,email_matches boolean,phone_matches boolean,
    name_matches boolean,applicant_email_verified boolean,active_relationships bigint)
language sql stable security definer set search_path='' as $$
    select c.id,c.display_name,t.name,
        coalesce(lower(btrim(c.email))=r.applicant_email,false),
        coalesce(nullif(r.guardian_mobile,'') in (c.phone_e164,c.whatsapp_e164)
            or r.alternative_whatsapp in (c.phone_e164,c.whatsapp_e164),false),
        lower(regexp_replace(btrim(c.display_name),'[[:space:]]+',' ','g'))=
            lower(regexp_replace(btrim(r.guardian_name),'[[:space:]]+',' ','g')),
        r.public_email_verified_at is not null,
        (select count(*) from public.club_calendar_guardians g join public.club_players p on p.id=g.player_id
         where g.contact_id=c.id and g.revoked_at is null and p.organisation_id=p_org)
    from public.club_registration_submissions r
    join public.club_registration_links l on l.id=r.link_id
    join public.communication_contacts c on c.organisation_id=l.organisation_id and c.subject_type='guardian' and c.active
    left join public.teams t on t.id=c.team_id and t.organisation_id=p_org
    where r.id=p_submission and r.guardian_user_id is null and l.organisation_id=p_org
      and public.club_registration_pilot_enabled(p_org) and public.calendar_can_manage(p_org,l.team_id)
      and exists(select from public.organisation_memberships m join public.profiles p on p.id=m.user_id and p.active
          where m.organisation_id=p_org and m.user_id=auth.uid() and m.active and m.role='super_admin')
      and (lower(btrim(c.email))=r.applicant_email
           or nullif(r.guardian_mobile,'') in (c.phone_e164,c.whatsapp_e164)
           or r.alternative_whatsapp in (c.phone_e164,c.whatsapp_e164)
           or lower(regexp_replace(btrim(c.display_name),'[[:space:]]+',' ','g'))=
              lower(regexp_replace(btrim(r.guardian_name),'[[:space:]]+',' ','g')))
    order by 4 desc,5 desc,6 desc,c.display_name,c.id limit 25
$$;
revoke all on function public.list_public_registration_guardian_candidates(uuid,uuid) from public,anon,service_role;
grant execute on function public.list_public_registration_guardian_candidates(uuid,uuid) to authenticated;

create function public.approve_verified_public_registration(p_org uuid,p_submission uuid,p_existing_guardian uuid,p_authority_reviewed boolean)
returns uuid language plpgsql security definer set search_path='' as $$
declare result uuid;
begin
    if p_authority_reviewed is distinct from true or not public.club_registration_pilot_enabled(p_org)
       or not exists(select from public.organisation_memberships m join public.profiles p on p.id=m.user_id and p.active
           where m.organisation_id=p_org and m.user_id=auth.uid() and m.active and m.role='super_admin')
    then raise exception 'An authorised club administrator must review applicant authority.' using errcode='42501'; end if;
    update public.club_registration_submissions r
    set public_authority_reviewed_at=coalesce(r.public_authority_reviewed_at,now()),
        public_authority_reviewed_by=coalesce(r.public_authority_reviewed_by,auth.uid())
    from public.club_registration_links l
    where r.id=p_submission and r.link_id=l.id and l.organisation_id=p_org
      and public.calendar_can_manage(p_org,l.team_id) and r.guardian_user_id is null
      and r.public_email_verified_at is not null and r.applicant_email is not null;
    if not found then raise exception 'Verify the email supplied with this application before approval.' using errcode='42501'; end if;
    result:=public.approve_club_registration(p_org,p_submission,p_existing_guardian);
    return result;
end;
$$;
revoke all on function public.approve_verified_public_registration(uuid,uuid,uuid,boolean) from public,anon,service_role;
grant execute on function public.approve_verified_public_registration(uuid,uuid,uuid,boolean) to authenticated;

commit;
