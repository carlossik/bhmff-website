begin;

-- An empty table disables registration. Only a database operator can select the pilot.
create table public.club_registration_pilot (
    singleton boolean primary key default true check (singleton),
    organisation_id uuid not null references public.organisations(id),
    enabled boolean not null default false
);
alter table public.club_registration_pilot enable row level security;
revoke all on public.club_registration_pilot from public, anon, authenticated, service_role;

create function public.club_registration_pilot_enabled(p_org uuid)
returns boolean language sql stable security definer set search_path='' as $$
    select exists(
        select from public.club_registration_pilot p
        join public.organisations o on o.id=p.organisation_id
        where p.enabled and o.id=p_org and o.status='active' and o.organisation_type='club'
    )
$$;
revoke all on function public.club_registration_pilot_enabled(uuid) from public, anon, authenticated, service_role;

create or replace function public.club_registration_scope_active(p_org uuid,p_team uuid,p_season uuid)
returns boolean language sql stable set search_path='' as $$
    select public.club_registration_pilot_enabled(p_org) and exists(
        select from public.club_team_seasons ts
        join public.organisations o on o.id=ts.organisation_id and o.status='active' and o.organisation_type='club'
        join public.club_seasons s on s.id=ts.season_id and s.organisation_id=ts.organisation_id and s.status='active'
        join public.teams t on t.id=ts.team_id and t.organisation_id=ts.organisation_id
        where ts.organisation_id=p_org and ts.team_id=p_team and ts.season_id=p_season and ts.status<>'archived'
    )
$$;

create or replace function public.revoke_club_registration_link(p_org uuid,p_link uuid)
returns void language plpgsql security definer set search_path='' as $$
begin
    if not public.club_registration_pilot_enabled(p_org) then
        raise exception 'Registration is unavailable for this club.' using errcode='42501';
    end if;
    update public.club_registration_links l set revoked_at=coalesce(revoked_at,now())
    where l.id=p_link and l.organisation_id=p_org and auth.uid() is not null
      and public.has_customer_communications_membership(p_org,true)
      and public.calendar_can_manage(p_org,l.team_id);
    if not found then raise exception 'Registration link unavailable.' using errcode='42501'; end if;
end;
$$;

create or replace function public.add_club_registration_declaration(p_org uuid,p_version text,p_text text)
returns uuid language plpgsql security definer set search_path='' as $$
declare declaration_id uuid;
begin
    if not public.club_registration_pilot_enabled(p_org) then
        raise exception 'Registration is unavailable for this club.' using errcode='42501';
    end if;
    if auth.uid() is null or not public.has_customer_communications_membership(p_org,true) then
        raise exception 'Club administrator access required.' using errcode='42501';
    end if;
    insert into public.club_registration_declarations(organisation_id,version,declaration_text)
    values(p_org,btrim(p_version),btrim(p_text)) returning id into declaration_id;
    return declaration_id;
end;
$$;

create or replace function public.export_completed_club_registrations(p_org uuid)
returns table(player_first_name text,player_last_name text,team text,season text,submitted_at timestamptz,approved_at timestamptz,declaration_version text)
language plpgsql security definer set search_path='' as $$
declare count_exported integer;
begin
    if not public.club_registration_pilot_enabled(p_org) then
        raise exception 'Registration is unavailable for this club.' using errcode='42501';
    end if;
    if auth.uid() is null or not exists(select from public.organisation_memberships m
        join public.profiles p on p.id=m.user_id and p.active
        join public.organisations o on o.id=m.organisation_id and o.status='active' and o.organisation_type='club'
        where m.organisation_id=p_org and m.user_id=auth.uid() and m.active and m.role='super_admin')
    then raise exception 'Club administrator access required.' using errcode='42501'; end if;
    return query select r.player_first_name,r.player_last_name,t.name,s.season_label,r.submitted_at,r.approved_at,d.version
    from public.club_registration_submissions r join public.club_registration_links l on l.id=r.link_id
    join public.teams t on t.id=l.team_id and t.organisation_id=p_org
    join public.club_seasons s on s.id=l.season_id and s.organisation_id=p_org
    join public.club_registration_declarations d on d.id=l.declaration_id and d.organisation_id=p_org
    where l.organisation_id=p_org and r.approved_at is not null
    order by r.approved_at desc,r.id limit 1000;
    get diagnostics count_exported = row_count;
    insert into public.club_registration_export_audit(organisation_id,actor_user_id,record_count)
    values(p_org,auth.uid(),count_exported);
end;
$$;

create or replace function public.record_club_registration_review(p_org uuid,p_submission uuid,p_decision text,p_reason text)
returns void language plpgsql security definer set search_path='' as $$
declare item public.club_registration_submissions;
begin
    if not public.club_registration_pilot_enabled(p_org) then
        raise exception 'Registration is unavailable for this club.' using errcode='42501';
    end if;
    if auth.uid() is null or not public.has_customer_communications_membership(p_org,true) then
        raise exception 'Club registration access required.' using errcode='42501';
    end if;
    if p_decision is null or p_decision not in ('rejected','correction_requested')
       or coalesce(length(btrim(p_reason)),0) not between 1 and 500 then
        raise exception 'Enter a review decision and a reason of up to 500 characters.' using errcode='22023';
    end if;
    select r.* into item from public.club_registration_submissions r
    join public.club_registration_links l on l.id=r.link_id
    where r.id=p_submission and l.organisation_id=p_org and public.calendar_can_manage(p_org,l.team_id)
    for update of r;
    if not found then raise exception 'Registration unavailable.' using errcode='42501'; end if;
    if item.member_id is not null or item.review_state='rejected' then
        raise exception 'This application no longer accepts review changes.' using errcode='22023';
    end if;
    if item.review_state is not distinct from p_decision and item.review_reason is not distinct from btrim(p_reason) then return; end if;
    update public.club_registration_submissions
    set review_state=p_decision,review_reason=btrim(p_reason),reviewed_by=auth.uid(),reviewed_at=clock_timestamp()
    where id=item.id;
    insert into public.club_registration_review_history(submission_id,actor_user_id,decision,reason)
    values(item.id,auth.uid(),p_decision,btrim(p_reason));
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
                        and coalesce(c.squad_contact_preference,'none')=r.preferred_channel) as guardian_matches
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
        p_org,source.team_id,source.season_id,source.declaration_id,now()+interval '7 days',item.verified_email,
        false,source.registration_mode,source.minimum_age,source.maximum_age,source.age_cutoff
    );
    update public.club_registration_links l set corrects_submission_id=item.id where l.id=issued.link_id;
    return query select issued.link_id,issued.secret;
end;
$$;

create or replace function public.club_registration_approval_default(p_org uuid,p_policy text default null)
returns text language plpgsql security definer set search_path='' as $$
begin
    if not public.club_registration_pilot_enabled(p_org) then
        raise exception 'Registration is unavailable for this club.' using errcode='42501';
    end if;
    if auth.uid() is null or not exists(select from public.organisation_memberships m
        join public.profiles p on p.id=m.user_id and p.active
        join public.organisations o on o.id=m.organisation_id and o.status='active' and o.organisation_type='club'
        where m.organisation_id=p_org and m.user_id=auth.uid() and m.active and m.role='super_admin') then
        raise exception 'Club administrator access required.' using errcode='42501';
    end if;
    if p_policy is not null then
        if p_policy not in ('review','verified_individual') then
            raise exception 'Choose an available approval policy.' using errcode='22023';
        end if;
        insert into public.club_registration_approval_defaults(organisation_id,approval_policy,changed_by)
        values(p_org,p_policy,auth.uid())
        on conflict(organisation_id) do update set approval_policy=excluded.approval_policy,
            changed_by=excluded.changed_by,changed_at=clock_timestamp();
    end if;
    return coalesce((select d.approval_policy from public.club_registration_approval_defaults d
                     where d.organisation_id=p_org),'verified_individual');
end;
$$;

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

create or replace function public.can_read_club_registration_photo(p_object text)
returns boolean language sql stable security definer set search_path='' as $$
    select exists(select from public.club_registration_submissions r
        join public.club_registration_links l on l.id=r.link_id
        where public.club_registration_pilot_enabled(l.organisation_id) and r.photo_path=p_object and auth.uid() is not null
          and public.has_customer_communications_membership(l.organisation_id,true)
          and public.calendar_can_manage(l.organisation_id,l.team_id))
$$;

create or replace function public.get_club_registration_receipt(p_receipt uuid)
returns text language sql stable security definer set search_path='' as $$
    select case when s.member_id is null then 'submitted' else 'registered' end
    from public.club_registration_submissions s
    join public.club_registration_links l on l.id=s.link_id
    where public.club_registration_pilot_enabled(l.organisation_id) and s.id=p_receipt and s.guardian_user_id=auth.uid()
$$;

create or replace function public.submit_club_registration(
    p_secret text,p_request uuid,p_declaration uuid,p_first text,p_last text,p_dob date,
    p_guardian text,p_mobile text,p_relationship text,p_signature text,p_authority boolean,
    p_email_consent boolean,p_whatsapp_consent boolean,p_publicity boolean,
    p_preferred_channel text default 'none',p_alternative_whatsapp text default null
) returns uuid language plpgsql security definer set search_path='' as $$
declare
    registration_link public.club_registration_links;
    v_verified_email text;
    receipt uuid;
    uploaded_photo text;
    eligibility_age integer;
    mobile text := public.normalise_squad_guardian_phone(p_mobile);
    alternate text := public.normalise_squad_guardian_phone(p_alternative_whatsapp);
begin
    if auth.uid() is null or p_secret is null or p_secret !~ '^[a-f0-9]{64}$' or p_request is null
    then raise exception 'Registration link unavailable.' using errcode='42501'; end if;
    select lower(btrim(u.email)) into v_verified_email from auth.users u
    where u.id=auth.uid() and u.email_confirmed_at is not null;
    select l.* into registration_link from public.club_registration_links l
    where l.token_hash=extensions.digest(p_secret,'sha256') for update;
    if registration_link.id is null or v_verified_email is null
       or not public.club_registration_pilot_enabled(registration_link.organisation_id)
       or (registration_link.invite_email is not null and registration_link.invite_email<>v_verified_email)
    then raise exception 'Registration link unavailable.' using errcode='42501'; end if;
    select s.id into receipt from public.club_registration_submissions s
    where s.link_id=registration_link.id and s.guardian_user_id=auth.uid() and s.request_id=p_request
      and s.verified_email=v_verified_email;
    if found then return receipt; end if;

    if registration_link.revoked_at is not null or registration_link.expires_at<=now() or registration_link.used_at is not null
       or not public.club_registration_scope_active(registration_link.organisation_id,registration_link.team_id,registration_link.season_id)
    then raise exception 'Registration link unavailable.' using errcode='42501'; end if;
    if p_preferred_channel is null or p_preferred_channel not in ('none','email','whatsapp')
       or (alternate is not null and alternate !~ '^\+[1-9][0-9]{7,14}$') then
        raise exception 'Enter a valid communication preference or alternative WhatsApp number.' using errcode='22023';
    end if;
    if registration_link.corrects_submission_id is not null and not exists (
        select from public.club_registration_submissions r
        where r.id=registration_link.corrects_submission_id and r.guardian_user_id=auth.uid()
          and r.review_state='correction_requested' and r.member_id is null
    ) then raise exception 'This correction link is unavailable.' using errcode='42501'; end if;
    if p_declaration is distinct from registration_link.declaration_id or p_authority is distinct from true
       or coalesce(length(btrim(p_first)),0) not between 1 and 100 or coalesce(length(btrim(p_last)),0) not between 1 and 100
       or p_dob>current_date
       or coalesce(length(btrim(p_guardian)),0) not between 1 and 160 or coalesce(length(btrim(p_signature)),0) not between 1 and 160
       or mobile is null or mobile !~ '^\+[1-9][0-9]{7,14}$' or p_relationship is null
       or p_relationship not in ('mother','father','parent','legal guardian','other','self')
    then raise exception 'Complete the player, guardian and declaration details.' using errcode='22023'; end if;

    if registration_link.registration_mode='youth' then
        if p_dob is null or p_dob <= (current_date-interval '18 years')::date or p_relationship='self' then
            raise exception 'Youth registration requires a valid date of birth and a guardian.' using errcode='22023';
        end if;
    elsif p_relationship <> 'self' or (p_dob is not null and p_dob>(current_date-interval '18 years')::date)
        or exists(select from public.teams t where t.id=registration_link.team_id and t.organisation_id=registration_link.organisation_id
              and lower(btrim(coalesce(t.age_group,''))) ~ '^(u|under[ -]*)(0?[1-9]|1[0-8])([^0-9]|$)') then
        raise exception 'Adult registration requires adult eligibility and a non-youth team.' using errcode='22023';
    end if;
    if registration_link.minimum_age is not null or registration_link.maximum_age is not null then
        if p_dob is null or p_dob>registration_link.age_cutoff then
            raise exception 'Enter a date of birth for this team’s age eligibility check.' using errcode='22023';
        end if;
        eligibility_age := extract(year from age(registration_link.age_cutoff,p_dob))::integer;
        if eligibility_age<registration_link.minimum_age or eligibility_age>registration_link.maximum_age then
            raise exception 'This player does not meet the team’s age eligibility.' using errcode='22023';
        end if;
    end if;
    perform pg_advisory_xact_lock(hashtextextended('digital-registration:'||registration_link.organisation_id::text||':'||auth.uid()::text,0));
    if (select count(*) from public.club_registration_submissions q join public.club_registration_links ql on ql.id=q.link_id
        where ql.organisation_id=registration_link.organisation_id and q.guardian_user_id=auth.uid()
          and q.submitted_at>now()-interval '1 day' and ql.corrects_submission_id is null)>=5
    then raise exception 'Daily application limit reached. Contact the club for help.' using errcode='22023'; end if;
    if exists(select from public.club_registration_submissions s join public.club_registration_links l on l.id=s.link_id
              where l.organisation_id=registration_link.organisation_id and l.team_id=registration_link.team_id
                and l.season_id=registration_link.season_id and s.guardian_user_id=auth.uid()
                and not exists (
                  with recursive previous_submission(id) as (
                      select registration_link.corrects_submission_id where registration_link.corrects_submission_id is not null
                      union
                      select prior_link.corrects_submission_id from previous_submission predecessor
                      join public.club_registration_submissions prior on prior.id=predecessor.id
                      join public.club_registration_links prior_link on prior_link.id=prior.link_id
                      where prior_link.corrects_submission_id is not null
                  )
                  select from previous_submission p where p.id=s.id
                ) and s.date_of_birth is not distinct from p_dob
                and lower(s.player_first_name)=lower(btrim(p_first)) and lower(s.player_last_name)=lower(btrim(p_last)))
    then raise exception 'A registration already exists for these details. Contact the club if you need to make a change.' using errcode='23505'; end if;
    select r.object_path into uploaded_photo
    from public.club_registration_photo_reservations r
    join storage.objects o on o.bucket_id='club-registration-photos' and o.name=r.object_path
    where r.link_id=registration_link.id and r.guardian_user_id=auth.uid() and r.request_id=p_request;
    insert into public.club_registration_submissions(link_id,guardian_user_id,request_id,verified_email,photo_path,player_first_name,player_last_name,
        date_of_birth,guardian_name,guardian_mobile,relationship_type,signature_name,email_consent,whatsapp_consent,publicity_permission,preferred_channel,alternative_whatsapp)
    values(registration_link.id,auth.uid(),p_request,v_verified_email,uploaded_photo,btrim(p_first),btrim(p_last),p_dob,btrim(p_guardian),mobile,
        p_relationship,btrim(p_signature),coalesce(p_email_consent,false),coalesce(p_whatsapp_consent,false),coalesce(p_publicity,false),p_preferred_channel,nullif(alternate,mobile))
    returning id into receipt;
    if registration_link.invite_email is not null then
        update public.club_registration_links set used_at=clock_timestamp() where id=registration_link.id;
    end if;
    if registration_link.auto_register and not exists(
        select from public.club_registration_approval_defaults d
        where d.organisation_id=registration_link.organisation_id and d.approval_policy='review'
    ) then
        perform public.complete_verified_individual_registration(receipt);
    end if;
    insert into public.admin_notifications(recipient_id,scope,organisation_id,kind,source_key,target_id)
    select membership.user_id,'club',registration_link.organisation_id,'registrations.submitted',receipt::text,receipt
    from public.organisation_memberships membership join public.profiles profile on profile.id=membership.user_id and profile.active
    where membership.organisation_id=registration_link.organisation_id and membership.active and membership.role='super_admin'
    on conflict(recipient_id,scope,kind,source_key) do nothing;
    return receipt;
end;
$$;

create or replace function public.claim_club_registration_email(p_org uuid,p_link uuid,p_secret text,p_confirmed boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare l public.club_registration_links; club_name text;
begin
    if public.club_registration_pilot_enabled(p_org) or auth.uid() is null or p_confirmed is distinct from true or p_secret is null or p_secret !~ '^[a-f0-9]{64}$'
       or not public.has_customer_communications_membership(p_org,true) then
        raise exception 'Club invitation access required.' using errcode='42501';
    end if;
    select r.* into l from public.club_registration_links r
    where r.id=p_link and r.organisation_id=p_org and r.token_hash=extensions.digest(p_secret,'sha256')
      and r.invite_email is not null and r.revoked_at is null and r.used_at is null and r.expires_at>now()
      and public.calendar_can_manage(p_org,r.team_id) for update;
    if l.id is null or not public.club_registration_scope_active(p_org,l.team_id,l.season_id) then
        raise exception 'This individual invitation is unavailable.' using errcode='22023';
    end if;
    if l.email_sent_at is not null then return jsonb_build_object('alreadySent',true); end if;
    if exists(select from public.communication_contacts c where c.organisation_id=p_org
         and lower(btrim(c.email))=l.invite_email and not c.operational_email_enabled) then
        raise exception 'This address has opted out of operational email.' using errcode='22023';
    end if;
    if l.email_requested_at < now()-interval '15 minutes' then
        raise exception 'The previous send could not be confirmed. Check delivery before creating another invitation.' using errcode='22023';
    end if;
    select o.name into club_name from public.organisations o where o.id=p_org;
    update public.club_registration_links set email_requested_at=coalesce(email_requested_at,clock_timestamp()) where id=l.id;
    return jsonb_build_object('email',l.invite_email,'club',club_name);
end;
$$;

create or replace function public.record_club_registration_email_sent(p_org uuid,p_link uuid)
returns void language sql security definer set search_path='' as $$
    update public.club_registration_links
    set email_sent_at=coalesce(email_sent_at,clock_timestamp())
    where not public.club_registration_pilot_enabled(p_org) and id=p_link and organisation_id=p_org and email_requested_at is not null
$$;

commit;
