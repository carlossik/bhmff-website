begin;

create function public.can_start_registration_account(p_secret text,p_email text)
returns boolean language sql stable security definer set search_path='' as $$
    select coalesce(p_secret ~ '^[a-f0-9]{64}$' and length(btrim(p_email)) between 3 and 254 and exists (
        select from public.club_registration_links l
        where l.token_hash=extensions.digest(p_secret,'sha256') and l.revoked_at is null
          and l.used_at is null and l.expires_at>now()
          and (l.invite_email is null or l.invite_email=lower(btrim(p_email)))
          and public.club_registration_scope_active(l.organisation_id,l.team_id,l.season_id)
    ),false)
$$;
revoke all on function public.can_start_registration_account(text,text) from public,service_role;
grant execute on function public.can_start_registration_account(text,text) to anon,authenticated;

alter table public.club_registration_links add column corrects_submission_id uuid references public.club_registration_submissions(id);
create index club_registration_correction_source on public.club_registration_links(corrects_submission_id)
where corrects_submission_id is not null;

create function public.issue_club_registration_correction(p_org uuid,p_submission uuid)
returns table(link_id uuid,secret text)
language plpgsql security definer set search_path='' as $$
declare item public.club_registration_submissions; source public.club_registration_links; issued record;
begin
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
revoke all on function public.issue_club_registration_correction(uuid,uuid) from public,anon,service_role;
grant execute on function public.issue_club_registration_correction(uuid,uuid) to authenticated;

create table public.club_registration_approval_defaults (
    organisation_id uuid primary key references public.organisations(id) on delete cascade,
    approval_policy text not null check(approval_policy in ('review','verified_individual')),
    changed_by uuid not null,
    changed_at timestamptz not null default clock_timestamp()
);
alter table public.club_registration_approval_defaults enable row level security;
revoke all on public.club_registration_approval_defaults from public,anon,authenticated,service_role;

create function public.club_registration_approval_default(p_org uuid,p_policy text default null)
returns text language plpgsql security definer set search_path='' as $$
begin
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
revoke all on function public.club_registration_approval_default(uuid,text) from public,anon,service_role;
grant execute on function public.club_registration_approval_default(uuid,text) to authenticated;

create or replace function public.issue_club_registration_link(
    p_org uuid,p_team uuid,p_season uuid,p_declaration uuid,p_expires_at timestamptz,p_invite_email text default null,p_auto_register boolean default false
) returns table(link_id uuid,secret text)
language plpgsql security definer set search_path='' as $$
declare
    token text := encode(extensions.gen_random_bytes(32),'hex');
    email_address text := nullif(lower(btrim(p_invite_email)),'');
begin
    if auth.uid() is null or not public.has_customer_communications_membership(p_org,true)
       or not public.calendar_can_manage(p_org,p_team)
       or not public.club_registration_scope_active(p_org,p_team,p_season)
       or not exists(select from public.club_registration_declarations d where d.id=p_declaration and d.organisation_id=p_org)
    then raise exception 'Registration scope unavailable.' using errcode='42501'; end if;
    if (p_auto_register is true and email_address is null) or p_expires_at is null or p_expires_at<=now() or p_expires_at>now()+interval '30 days'
       or (email_address is not null and (length(email_address)>254 or email_address !~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$'))
    then raise exception 'Choose a valid expiry and invitation email.' using errcode='22023'; end if;
    return query insert into public.club_registration_links as l
        (organisation_id,team_id,season_id,declaration_id,token_hash,invite_email,auto_register,expires_at,created_by)
    values(p_org,p_team,p_season,p_declaration,extensions.digest(token,'sha256'),email_address,coalesce(p_auto_register,false) and not exists(
        select from public.club_registration_approval_defaults d where d.organisation_id=p_org and d.approval_policy='review'
    ),p_expires_at,auth.uid())
    returning l.id,token;
end;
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


commit;
