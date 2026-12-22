begin;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('club-registration-photos','club-registration-photos',false,5242880,array['image/jpeg','image/png','image/webp']);

create table public.club_registration_declarations (
    id uuid primary key default gen_random_uuid(),
    organisation_id uuid not null references public.organisations(id),
    version text not null check(length(version) between 1 and 40),
    declaration_text text not null check(length(declaration_text) between 1 and 12000),
    unique(organisation_id,version)
);

create table public.club_registration_links (
    id uuid primary key default gen_random_uuid(),
    organisation_id uuid not null references public.organisations(id),
    team_id uuid not null references public.teams(id),
    season_id uuid not null references public.club_seasons(id),
    declaration_id uuid not null references public.club_registration_declarations(id),
    token_hash bytea not null unique,
    invite_email text,
    auto_register boolean not null default false check (not auto_register or invite_email is not null),
    expires_at timestamptz not null,
    revoked_at timestamptz,
    used_at timestamptz,
    created_by uuid not null,
    created_at timestamptz not null default now()
);

create table public.club_registration_submissions (
    id uuid primary key default gen_random_uuid(),
    link_id uuid not null references public.club_registration_links(id),
    guardian_user_id uuid not null,
    request_id uuid not null,
    verified_email text not null,
    photo_path text unique,
    player_first_name text not null,
    player_last_name text not null,
    date_of_birth date not null,
    guardian_name text not null,
    guardian_mobile text not null,
    relationship_type text not null,
    signature_name text not null,
    email_consent boolean not null,
    whatsapp_consent boolean not null,
    publicity_permission boolean not null,
    submitted_at timestamptz not null default clock_timestamp(),
    member_id uuid unique references public.club_squad_members(id),
    approved_at timestamptz,
    approved_by uuid,
    unique(link_id,guardian_user_id,request_id)
);

alter table public.club_registration_declarations enable row level security;
alter table public.club_registration_links enable row level security;
alter table public.club_registration_submissions enable row level security;
revoke all on public.club_registration_declarations,public.club_registration_links,public.club_registration_submissions
    from public,anon,authenticated,service_role;

create function public.club_registration_scope_active(p_org uuid,p_team uuid,p_season uuid)
returns boolean language sql stable set search_path='' as $$
    select exists(
        select from public.club_team_seasons ts
        join public.organisations o on o.id=ts.organisation_id and o.status='active' and o.organisation_type='club'
        join public.club_seasons s on s.id=ts.season_id and s.organisation_id=ts.organisation_id and s.status='active'
        join public.teams t on t.id=ts.team_id and t.organisation_id=ts.organisation_id
        where ts.organisation_id=p_org and ts.team_id=p_team and ts.season_id=p_season and ts.status<>'archived'
    )
$$;
revoke all on function public.club_registration_scope_active(uuid,uuid,uuid) from public,anon,authenticated,service_role;

create function public.issue_club_registration_link(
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
    values(p_org,p_team,p_season,p_declaration,extensions.digest(token,'sha256'),email_address,coalesce(p_auto_register,false),p_expires_at,auth.uid())
    returning l.id,token;
end;
$$;

create function public.revoke_club_registration_link(p_org uuid,p_link uuid)
returns void language plpgsql security definer set search_path='' as $$
begin
    update public.club_registration_links l set revoked_at=coalesce(revoked_at,now())
    where l.id=p_link and l.organisation_id=p_org and auth.uid() is not null
      and public.has_customer_communications_membership(p_org,true)
      and public.calendar_can_manage(p_org,l.team_id);
    if not found then raise exception 'Registration link unavailable.' using errcode='42501'; end if;
end;
$$;

create function public.submit_club_registration(
    p_secret text,p_request uuid,p_declaration uuid,p_first text,p_last text,p_dob date,
    p_guardian text,p_mobile text,p_relationship text,p_signature text,p_authority boolean,
    p_email_consent boolean,p_whatsapp_consent boolean,p_publicity boolean
) returns uuid language plpgsql security definer set search_path='' as $$
declare
    registration_link public.club_registration_links;
    v_verified_email text;
    receipt uuid;
    uploaded_photo text;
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
       or p_dob is null or p_dob>current_date or p_dob <= (current_date-interval '18 years')::date
       or coalesce(length(btrim(p_guardian)),0) not between 1 and 160 or coalesce(length(btrim(p_signature)),0) not between 1 and 160
       or mobile is null or mobile !~ '^\+[1-9][0-9]{7,14}$' or p_relationship is null
       or p_relationship not in ('mother','father','parent','legal guardian','other')
    then raise exception 'Complete the player, guardian and declaration details.' using errcode='22023'; end if;

    perform pg_advisory_xact_lock(hashtextextended('digital-registration:'||registration_link.organisation_id::text||':'||auth.uid()::text,0));
    if (select count(*) from public.club_registration_submissions q join public.club_registration_links ql on ql.id=q.link_id
        where ql.organisation_id=registration_link.organisation_id and q.guardian_user_id=auth.uid()
          and q.submitted_at>now()-interval '1 day')>=5
    then raise exception 'Daily application limit reached. Contact the club for help.' using errcode='22023'; end if;
    if exists(select from public.club_registration_submissions s join public.club_registration_links l on l.id=s.link_id
              where l.organisation_id=registration_link.organisation_id and l.team_id=registration_link.team_id
                and l.season_id=registration_link.season_id and s.guardian_user_id=auth.uid() and s.date_of_birth=p_dob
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

create function public.approve_club_registration(p_org uuid,p_submission uuid,p_existing_guardian uuid default null)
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

revoke all on function public.issue_club_registration_link(uuid,uuid,uuid,uuid,timestamptz,text,boolean),
    public.revoke_club_registration_link(uuid,uuid),
    public.submit_club_registration(text,uuid,uuid,text,text,date,text,text,text,text,boolean,boolean,boolean,boolean),
    public.approve_club_registration(uuid,uuid,uuid) from public,anon,service_role;
grant execute on function public.issue_club_registration_link(uuid,uuid,uuid,uuid,timestamptz,text,boolean),
    public.revoke_club_registration_link(uuid,uuid),
    public.submit_club_registration(text,uuid,uuid,text,text,date,text,text,text,text,boolean,boolean,boolean,boolean),
    public.approve_club_registration(uuid,uuid,uuid) to authenticated;
create function public.get_club_registration_context(p_secret text)
returns jsonb language sql stable security definer set search_path='' as $$
    select jsonb_build_object('club',o.name,'team',t.name,'season',s.season_label,'declarationId',d.id,
        'declarationVersion',d.version,'declarationText',d.declaration_text,'individual',l.invite_email is not null)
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

create function public.add_club_registration_declaration(p_org uuid,p_version text,p_text text)
returns uuid language plpgsql security definer set search_path='' as $$
declare declaration_id uuid;
begin
    if auth.uid() is null or not public.has_customer_communications_membership(p_org,true) then
        raise exception 'Club administrator access required.' using errcode='42501';
    end if;
    insert into public.club_registration_declarations(organisation_id,version,declaration_text)
    values(p_org,btrim(p_version),btrim(p_text)) returning id into declaration_id;
    return declaration_id;
end;
$$;

create function public.list_club_registration_workspace(p_org uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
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
            select r.id,r.player_first_name,r.player_last_name,t.name as team,r.submitted_at,r.approved_at,r.date_of_birth,
                r.guardian_name,r.verified_email,r.photo_path,r.guardian_mobile,r.relationship_type,r.signature_name,d.version,
                r.email_consent,r.whatsapp_consent,r.publicity_permission,
                (select jsonb_agg(jsonb_build_object('id',c.id,'name',c.display_name) order by c.display_name)
                    from public.communication_contacts c where c.organisation_id=p_org and c.team_id=l.team_id
                        and c.subject_type='guardian' and c.active and lower(btrim(c.email))=r.verified_email
                        and c.phone_e164=r.guardian_mobile) as guardian_matches
            from public.club_registration_submissions r join public.club_registration_links l on l.id=r.link_id
            join public.teams t on t.id=l.team_id join public.club_registration_declarations d on d.id=l.declaration_id
            where l.organisation_id=p_org and public.calendar_can_manage(p_org,l.team_id)
            order by r.submitted_at desc limit 100) r),'[]'::jsonb)
    );
end;
$$;

revoke all on function public.get_club_registration_context(text),public.add_club_registration_declaration(uuid,text,text),
    public.list_club_registration_workspace(uuid) from public,anon,service_role;
grant execute on function public.get_club_registration_context(text),public.add_club_registration_declaration(uuid,text,text),
    public.list_club_registration_workspace(uuid) to authenticated;

create table public.club_registration_photo_reservations (
    link_id uuid not null references public.club_registration_links(id),
    guardian_user_id uuid not null,
    request_id uuid not null,
    object_path text not null unique,
    created_at timestamptz not null default clock_timestamp(),
    primary key(link_id,guardian_user_id,request_id)
);
alter table public.club_registration_photo_reservations enable row level security;
revoke all on public.club_registration_photo_reservations from public,anon,authenticated,service_role;

create function public.reserve_club_registration_photo(p_secret text,p_request uuid)
returns text language plpgsql security definer set search_path='' as $$
declare registration_link public.club_registration_links; reserved text;
begin
    if p_request is null or public.get_club_registration_context(p_secret) is null then
        raise exception 'Registration link unavailable.' using errcode='42501';
    end if;
    select l.* into strict registration_link from public.club_registration_links l
    where l.token_hash=extensions.digest(p_secret,'sha256') for update;
    if public.get_club_registration_context(p_secret) is null then
        raise exception 'Registration link unavailable.' using errcode='42501';
    end if;
    select r.object_path into reserved from public.club_registration_photo_reservations r
    where r.link_id=registration_link.id and r.guardian_user_id=auth.uid() and r.request_id=p_request;
    if found then return reserved; end if;
    if (select count(*) from public.club_registration_photo_reservations r
        where r.link_id=registration_link.id and r.guardian_user_id=auth.uid())>=3 then
        raise exception 'Photo upload limit reached for this registration link.' using errcode='22023';
    end if;
    reserved:=registration_link.organisation_id::text||'/'||gen_random_uuid()::text;
    insert into public.club_registration_photo_reservations(link_id,guardian_user_id,request_id,object_path)
    values(registration_link.id,auth.uid(),p_request,reserved);
    return reserved;
end;
$$;
revoke all on function public.reserve_club_registration_photo(text,uuid) from public,anon,service_role;
grant execute on function public.reserve_club_registration_photo(text,uuid) to authenticated;

create function public.can_read_club_registration_photo(p_object text)
returns boolean language sql stable security definer set search_path='' as $$
    select exists(select from public.club_registration_submissions r
        join public.club_registration_links l on l.id=r.link_id
        where r.photo_path=p_object and auth.uid() is not null
          and public.has_customer_communications_membership(l.organisation_id,true)
          and public.calendar_can_manage(l.organisation_id,l.team_id))
$$;
revoke all on function public.can_read_club_registration_photo(text) from public,anon,service_role;
grant execute on function public.can_read_club_registration_photo(text) to authenticated;
create policy club_registration_staff_photo_read on storage.objects for select to authenticated
    using (bucket_id='club-registration-photos' and public.can_read_club_registration_photo(name));

create function public.complete_verified_individual_registration(p_receipt uuid)
returns void language plpgsql security definer set search_path='' as $$
declare
    r public.club_registration_submissions;
    l public.club_registration_links;
    guardian public.communication_contacts;
    player uuid;
    member uuid;
    candidate_count integer;
begin
    select * into strict r from public.club_registration_submissions s where s.id=p_receipt for update;
    select * into strict l from public.club_registration_links scope where scope.id=r.link_id;
    if r.member_id is not null or not l.auto_register or l.invite_email is distinct from r.verified_email
       or r.guardian_user_id is distinct from auth.uid()
       or not public.club_registration_scope_active(l.organisation_id,l.team_id,l.season_id)
       or not exists(select from public.organisation_memberships m join public.profiles p on p.id=m.user_id and p.active
                     where m.organisation_id=l.organisation_id and m.user_id=l.created_by and m.active and m.role='super_admin')
    then return; end if;

    -- Serialise against other digital approvals and contact changes.
    perform pg_advisory_xact_lock(hashtextextended('digital-squad:'||l.organisation_id::text||':'||l.team_id::text||':'||l.season_id::text,0));
    perform pg_advisory_xact_lock(hashtextextended('squad-guardian:'||l.organisation_id::text,0));
    if exists(select from public.club_players p where p.organisation_id=l.organisation_id
        and lower(btrim(p.first_name))=lower(r.player_first_name) and lower(btrim(p.last_name))=lower(r.player_last_name))
    then return; end if;
    select count(*) into candidate_count from public.communication_contacts c
    where c.organisation_id=l.organisation_id and c.subject_type='guardian'
      and (lower(btrim(c.email))=r.verified_email or r.guardian_mobile in (c.phone_e164,c.whatsapp_e164));
    if candidate_count<>1 then return; end if;
    select c.* into guardian from public.communication_contacts c
    where c.organisation_id=l.organisation_id and c.team_id=l.team_id and c.subject_type='guardian' and c.active
      and lower(btrim(c.email))=r.verified_email and c.phone_e164=r.guardian_mobile
      and c.operational_email_enabled=r.email_consent and c.operational_whatsapp_enabled=r.whatsapp_consent
      and exists(
        select from public.club_calendar_guardians g
        join public.club_squad_members sm on sm.player_id=g.player_id and sm.active and sm.organisation_id=l.organisation_id and sm.team_id=l.team_id
        where g.contact_id=c.id and g.revoked_at is null and g.email is not distinct from c.email
          and g.whatsapp_phone is not distinct from coalesce(c.whatsapp_e164,c.phone_e164)
      )
    for update;
    if not found then return; end if;

    insert into public.club_players(organisation_id,first_name,last_name,public_name_enabled,squad_age_classification)
    values(l.organisation_id,r.player_first_name,r.player_last_name,false,'minor') returning id into player;
    insert into public.club_squad_members(organisation_id,season_id,team_id,player_id,registration_status,sign_on_fee_status)
    values(l.organisation_id,l.season_id,l.team_id,player,'registered','not_due') returning id into member;
    insert into public.club_calendar_guardians(contact_id,player_id,email,whatsapp_phone,verified_by,squad_relationship_type)
    values(guardian.id,player,guardian.email,coalesce(guardian.whatsapp_e164,guardian.phone_e164),l.created_by,r.relationship_type);
    insert into public.club_guardian_contact_audit(organisation_id,contact_id,player_id,actor_user_id,changed_fields)
    values(l.organisation_id,guardian.id,player,r.guardian_user_id,array['digital_guardian_authority']);
    update public.club_registration_submissions set member_id=member,approved_at=clock_timestamp(),approved_by=l.created_by where id=p_receipt;
end;
$$;
revoke all on function public.complete_verified_individual_registration(uuid) from public,anon,authenticated,service_role;

create function public.get_club_registration_receipt(p_receipt uuid)
returns text language sql stable security definer set search_path='' as $$
    select case when s.member_id is null then 'submitted' else 'registered' end
    from public.club_registration_submissions s where s.id=p_receipt and s.guardian_user_id=auth.uid()
$$;
revoke all on function public.get_club_registration_receipt(uuid) from public,anon,service_role;
grant execute on function public.get_club_registration_receipt(uuid) to authenticated;
create table public.club_registration_export_audit (
    id bigint generated always as identity primary key,
    organisation_id uuid not null references public.organisations(id),
    actor_user_id uuid not null,
    exported_at timestamptz not null default clock_timestamp(),
    record_count integer not null
);
alter table public.club_registration_export_audit enable row level security;
revoke all on public.club_registration_export_audit from public,anon,authenticated,service_role;

create function public.export_completed_club_registrations(p_org uuid)
returns table(player_first_name text,player_last_name text,team text,season text,submitted_at timestamptz,approved_at timestamptz,declaration_version text)
language plpgsql security definer set search_path='' as $$
declare count_exported integer;
begin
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
revoke all on function public.export_completed_club_registrations(uuid) from public,anon,service_role;
grant execute on function public.export_completed_club_registrations(uuid) to authenticated;

commit;