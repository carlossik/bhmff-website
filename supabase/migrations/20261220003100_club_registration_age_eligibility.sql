begin;
alter table public.club_registration_links
  add column registration_mode text not null default 'youth' check (registration_mode in ('youth','adult')),
  add column minimum_age integer check (minimum_age between 0 and 110),
  add column maximum_age integer check (maximum_age between 0 and 110),
  add column age_cutoff date;
alter table public.club_registration_submissions alter column date_of_birth drop not null;

create function public.issue_club_registration_with_eligibility(
    p_org uuid,p_team uuid,p_season uuid,p_declaration uuid,p_expires_at timestamptz,p_invite_email text,
    p_auto_register boolean,p_registration_mode text,p_minimum_age integer,p_maximum_age integer,p_age_cutoff date
) returns table(link_id uuid,secret text)
language plpgsql security definer set search_path='' as $$
declare issued record;
begin
    if p_registration_mode is null or p_registration_mode not in ('youth','adult')
       or p_minimum_age not between 0 and 110 or p_maximum_age not between 0 and 110
       or p_minimum_age>p_maximum_age
       or ((p_minimum_age is not null or p_maximum_age is not null) and p_age_cutoff is null)
       or (p_registration_mode='adult' and (p_auto_register is true or coalesce(p_minimum_age,18)<18)) then
        raise exception 'Review the age eligibility and registration mode. Adult applications require club review.' using errcode='22023';
    end if;
    select * into strict issued from public.issue_club_registration_link(
        p_org,p_team,p_season,p_declaration,p_expires_at,p_invite_email,p_auto_register);
    if p_registration_mode='adult' and exists(
        select from public.teams t where t.id=p_team and t.organisation_id=p_org
          and lower(btrim(coalesce(t.age_group,''))) ~ '^(u|under[ -]*)(0?[1-9]|1[0-8])([^0-9]|$)'
    ) then raise exception 'Youth teams require a guardian registration.' using errcode='22023'; end if;
    update public.club_registration_links l set registration_mode=p_registration_mode,
        minimum_age=p_minimum_age,maximum_age=p_maximum_age,age_cutoff=p_age_cutoff
    where l.id=issued.link_id;
    return query select issued.link_id,issued.secret;
end;
$$;
revoke all on function public.issue_club_registration_with_eligibility(uuid,uuid,uuid,uuid,timestamptz,text,boolean,text,integer,integer,date)
from public,anon,service_role;
grant execute on function public.issue_club_registration_with_eligibility(uuid,uuid,uuid,uuid,timestamptz,text,boolean,text,integer,integer,date)
to authenticated;
create or replace function public.submit_club_registration(
    p_secret text,p_request uuid,p_declaration uuid,p_first text,p_last text,p_dob date,
    p_guardian text,p_mobile text,p_relationship text,p_signature text,p_authority boolean,
    p_email_consent boolean,p_whatsapp_consent boolean,p_publicity boolean
) returns uuid language plpgsql security definer set search_path='' as $$
declare
    registration_link public.club_registration_links;
    v_verified_email text;
    receipt uuid;
    uploaded_photo text;
    eligibility_age integer;
    mobile text := public.normalise_squad_guardian_phone(p_mobile);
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
          and q.submitted_at>now()-interval '1 day')>=5
    then raise exception 'Daily application limit reached. Contact the club for help.' using errcode='22023'; end if;
    if exists(select from public.club_registration_submissions s join public.club_registration_links l on l.id=s.link_id
              where l.organisation_id=registration_link.organisation_id and l.team_id=registration_link.team_id
                and l.season_id=registration_link.season_id and s.guardian_user_id=auth.uid() and s.date_of_birth is not distinct from p_dob
                and lower(s.player_first_name)=lower(btrim(p_first)) and lower(s.player_last_name)=lower(btrim(p_last)))
    then raise exception 'A registration already exists for these details. Contact the club if you need to make a change.' using errcode='23505'; end if;
    select r.object_path into uploaded_photo
    from public.club_registration_photo_reservations r
    join storage.objects o on o.bucket_id='club-registration-photos' and o.name=r.object_path
    where r.link_id=registration_link.id and r.guardian_user_id=auth.uid() and r.request_id=p_request;
    insert into public.club_registration_submissions(link_id,guardian_user_id,request_id,verified_email,photo_path,player_first_name,player_last_name,
        date_of_birth,guardian_name,guardian_mobile,relationship_type,signature_name,email_consent,whatsapp_consent,publicity_permission)
    values(registration_link.id,auth.uid(),p_request,v_verified_email,uploaded_photo,btrim(p_first),btrim(p_last),p_dob,btrim(p_guardian),mobile,
        p_relationship,btrim(p_signature),coalesce(p_email_consent,false),coalesce(p_whatsapp_consent,false),coalesce(p_publicity,false))
    returning id into receipt;
    if registration_link.invite_email is not null then
        update public.club_registration_links set used_at=clock_timestamp() where id=registration_link.id;
    end if;
    if registration_link.auto_register then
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

create or replace function public.approve_club_registration(p_org uuid,p_submission uuid,p_existing_guardian uuid default null)
returns uuid language plpgsql security definer set search_path='' as $$
declare
    registration public.club_registration_submissions;
    registration_link public.club_registration_links;
    member uuid;
begin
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
                'phone',registration.guardian_mobile,'squad_contact_preference','none','squad_email_consent',registration.email_consent),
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
    ) then raise exception 'Existing guardian details require staff review.' using errcode='22023'; end if;

    member := public.save_squad_player_registration(p_org,registration_link.season_id,registration_link.team_id,null,
        jsonb_build_object('first_name',registration.player_first_name,'last_name',registration.player_last_name,
                           'registration_status','registered','sign_on_fee_status','not_due'),
        'minor',jsonb_build_array(jsonb_build_object(
            'contact_id',p_existing_guardian,'name',registration.guardian_name,'email',registration.verified_email,
            'phone',registration.guardian_mobile,'relationship',registration.relationship_type,'preference','none',
            'authorised',true,'email_consent',registration.email_consent,'whatsapp_consent',false)));
    update public.club_registration_submissions set member_id=member,approved_at=clock_timestamp(),approved_by=auth.uid()
    where id=registration.id;
    return member;
end;
$$;


create or replace function public.get_club_registration_context(p_secret text)
returns jsonb language sql stable security definer set search_path='' as $$
    select jsonb_build_object('club',o.name,'team',t.name,'season',s.season_label,'declarationId',d.id,
        'declarationVersion',d.version,'declarationText',d.declaration_text,'individual',l.invite_email is not null,'registrationMode',l.registration_mode,'minimumAge',l.minimum_age,'maximumAge',l.maximum_age,'ageCutoff',l.age_cutoff)
    from public.club_registration_links l
    join public.organisations o on o.id=l.organisation_id
    join public.teams t on t.id=l.team_id and t.organisation_id=l.organisation_id
    join public.club_seasons s on s.id=l.season_id and s.organisation_id=l.organisation_id
    join public.club_registration_declarations d on d.id=l.declaration_id and d.organisation_id=l.organisation_id
    join auth.users u on u.id=auth.uid() and u.email_confirmed_at is not null
    where p_secret ~ '^[a-f0-9]{64}$' and l.token_hash=extensions.digest(p_secret,'sha256')
        and (l.invite_email is null or lower(btrim(u.email))=l.invite_email)
        and l.revoked_at is null and l.used_at is null and l.expires_at>now()
        and public.club_registration_scope_active(l.organisation_id,l.team_id,l.season_id)
$$;


commit;
