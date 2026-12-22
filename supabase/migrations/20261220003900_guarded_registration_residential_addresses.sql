begin;

create function public.normalise_registration_address(p_address jsonb)
returns jsonb language plpgsql immutable set search_path='' as $$
declare country text:=upper(btrim(coalesce(p_address->>'country','')));
        postcode text:=upper(btrim(coalesce(p_address->>'postcode','')));
        street text:=btrim(coalesce(p_address->>'line1',''));
        town text:=btrim(coalesce(p_address->>'town',''));
begin
    if jsonb_typeof(p_address) is distinct from 'object' or country !~ '^[A-Z]{2}$'
       or length(street) not between 1 and 160 or length(town) not between 1 and 160
       or length(postcode)>24 or length(coalesce(p_address->>'line2',''))>160 or length(coalesce(p_address->>'region',''))>160
       or (country in ('GB','US','CA','AU','NZ','FR','DE') and postcode='')
       or (country='GB' and regexp_replace(postcode,'[[:space:]]','','g') !~ '^(GIR0AA|[A-Z]{1,2}[0-9][A-Z0-9]?[0-9][A-Z]{2})$')
    then raise exception 'Enter a valid residential address for the selected country.' using errcode='22023'; end if;
    if country='GB' then
        postcode:=regexp_replace(postcode,'[[:space:]]','','g');
        postcode:=left(postcode,length(postcode)-3)||' '||right(postcode,3);
    end if;
    return jsonb_build_object('country',country,'postcode',postcode,'line1',street,'line2',btrim(coalesce(p_address->>'line2','')),
        'town',town,'region',btrim(coalesce(p_address->>'region','')));
end;
$$;
revoke all on function public.normalise_registration_address(jsonb) from public,anon,authenticated,service_role;

create table public.club_residential_addresses (
    organisation_id uuid not null references public.organisations(id),
    subject_type text not null check(subject_type in ('player','guardian')),
    subject_id uuid not null,
    address jsonb not null,
    restricted boolean not null default false,
    effective_on date not null default current_date,
    primary key(organisation_id,subject_type,subject_id)
);
create table public.club_residential_address_staff (
    organisation_id uuid not null references public.organisations(id),
    user_id uuid not null,
    can_view_restricted boolean not null default false,
    revoked_at timestamptz,
    primary key(organisation_id,user_id)
);
create table public.club_residential_address_audit (
    id bigint generated always as identity primary key,
    organisation_id uuid not null references public.organisations(id),
    subject_type text not null,
    subject_id uuid not null,
    actor_id uuid not null,
    action text not null check(action in ('read','change')),
    previous_address jsonb,
    new_address jsonb,
    effective_on date,
    reason text,
    changed_at timestamptz not null default now()
);
alter table public.club_residential_addresses enable row level security;
alter table public.club_residential_address_staff enable row level security;
alter table public.club_residential_address_audit enable row level security;
revoke all on public.club_residential_addresses,public.club_residential_address_staff,public.club_residential_address_audit
from public,anon,authenticated,service_role;

create function public.registration_address_scope(p_org uuid,p_member uuid)
returns table(subject_type text,subject_id uuid,display_name text)
language sql stable security definer set search_path='' as $$
    with anchor as (
        select s.player_id from public.club_squad_members s
        join public.club_residential_address_staff a on a.organisation_id=s.organisation_id and a.user_id=auth.uid()
        join public.organisation_memberships m on m.organisation_id=s.organisation_id and m.user_id=a.user_id and m.active
        join public.profiles p on p.id=m.user_id and p.active
        where s.id=p_member and s.organisation_id=p_org and s.active and a.revoked_at is null
          and public.calendar_can_manage(p_org,s.team_id) and public.club_registration_pilot_enabled(p_org)
    ), guardians as (
        select distinct c.id,c.display_name from anchor a
        join public.club_calendar_guardians g on g.player_id=a.player_id and g.revoked_at is null
        join public.communication_contacts c on c.id=g.contact_id and c.organisation_id=p_org and c.active and c.subject_type='guardian'
    ), family as (
        select a.player_id from anchor a
        union
        select r.player_id from guardians g join public.club_calendar_guardians r on r.contact_id=g.id and r.revoked_at is null
        where exists(select from public.club_squad_members s where s.player_id=r.player_id and s.organisation_id=p_org
                     and s.active and public.calendar_can_manage(p_org,s.team_id))
    ), subjects as (
        select 'player'::text as kind,p.id,concat_ws(' ',p.first_name,p.last_name) as name
        from family f join public.club_players p on p.id=f.player_id and p.organisation_id=p_org
        union all select 'guardian',g.id,g.display_name from guardians g
    )
    select q.kind,q.id,q.name from subjects q
    where not exists(select from public.club_residential_addresses a
        where a.organisation_id=p_org and a.subject_type=q.kind and a.subject_id=q.id and a.restricted
          and not exists(select from public.club_residential_address_staff e
              where e.organisation_id=p_org and e.user_id=auth.uid() and e.revoked_at is null and e.can_view_restricted))
$$;
revoke all on function public.registration_address_scope(uuid,uuid) from public,anon,authenticated,service_role;

create function public.get_squad_residential_addresses(p_org uuid,p_member uuid)
returns table(subject_type text,subject_id uuid,display_name text,address jsonb,effective_on date)
language plpgsql security definer set search_path='' as $$
begin
    insert into public.club_residential_address_audit(organisation_id,subject_type,subject_id,actor_id,action)
    select p_org,s.subject_type,s.subject_id,auth.uid(),'read'
    from public.registration_address_scope(p_org,p_member) s join public.club_residential_addresses a
      on a.organisation_id=p_org and a.subject_type=s.subject_type and a.subject_id=s.subject_id;
    return query select s.subject_type,s.subject_id,s.display_name,a.address,a.effective_on
    from public.registration_address_scope(p_org,p_member) s left join public.club_residential_addresses a
      on a.organisation_id=p_org and a.subject_type=s.subject_type and a.subject_id=s.subject_id
    order by s.subject_type desc,s.display_name,s.subject_id;
end;
$$;
revoke all on function public.get_squad_residential_addresses(uuid,uuid) from public,anon,service_role;
grant execute on function public.get_squad_residential_addresses(uuid,uuid) to authenticated;

create function public.change_squad_residential_addresses(p_org uuid,p_member uuid,p_subjects jsonb,p_address jsonb,
    p_effective_on date,p_reason text,p_confirmed boolean)
returns integer language plpgsql security definer set search_path='' as $$
declare target record; prior public.club_residential_addresses; next_address jsonb; changed integer:=0;
begin
    if auth.uid() is null or p_confirmed is distinct from true or p_effective_on is null or p_effective_on>current_date
       or coalesce(length(btrim(p_reason)),0) not between 1 and 500
       or jsonb_typeof(p_subjects) is distinct from 'array'
    then raise exception 'Confirm the affected family members, effective date and reason.' using errcode='22023'; end if;
    if jsonb_array_length(p_subjects) not between 1 and 30 then
        raise exception 'Select between 1 and 30 family members.' using errcode='22023';
    end if;
    next_address:=public.normalise_registration_address(p_address);
    perform pg_advisory_xact_lock(hashtextextended('registration-address:'||p_org::text,0));
    if exists (
        select from jsonb_to_recordset(p_subjects) x(subject_type text,subject_id uuid)
        where not exists(select from public.registration_address_scope(p_org,p_member) f
            where f.subject_type=x.subject_type and f.subject_id=x.subject_id)
    ) then raise exception 'One or more selected records are outside your authorised family scope.' using errcode='42501'; end if;

    for target in select distinct * from jsonb_to_recordset(p_subjects) x(subject_type text,subject_id uuid)
        order by subject_type,subject_id loop
        select a.* into prior from public.club_residential_addresses a
        where a.organisation_id=p_org and a.subject_type=target.subject_type and a.subject_id=target.subject_id for update;
        if prior.effective_on>p_effective_on then
            raise exception 'Use a date on or after the current address effective date.' using errcode='22023';
        end if;
        if prior.address is not distinct from next_address and prior.effective_on=p_effective_on then continue; end if;
        insert into public.club_residential_addresses(organisation_id,subject_type,subject_id,address,effective_on)
        values(p_org,target.subject_type,target.subject_id,next_address,p_effective_on)
        on conflict(organisation_id,subject_type,subject_id) do update
        set address=excluded.address,effective_on=excluded.effective_on;
        insert into public.club_residential_address_audit(organisation_id,subject_type,subject_id,actor_id,action,
            previous_address,new_address,effective_on,reason)
        values(p_org,target.subject_type,target.subject_id,auth.uid(),'change',prior.address,next_address,p_effective_on,btrim(p_reason));
        changed:=changed+1;
    end loop;
    return changed;
end;
$$;
revoke all on function public.change_squad_residential_addresses(uuid,uuid,jsonb,jsonb,date,text,boolean) from public,anon,service_role;
grant execute on function public.change_squad_residential_addresses(uuid,uuid,jsonb,jsonb,date,text,boolean) to authenticated;

create function public.capture_approved_registration_addresses()
returns trigger language plpgsql security definer set search_path='' as $$
declare member public.club_squad_members; guardian uuid;
begin
    if old.member_id is not null or new.member_id is null or new.public_intake_details->'playerAddress' is null then return new; end if;
    select s.* into strict member from public.club_squad_members s where s.id=new.member_id;
    perform pg_advisory_xact_lock(hashtextextended('registration-address:'||member.organisation_id::text,0));
    insert into public.club_residential_addresses(organisation_id,subject_type,subject_id,address)
    values(member.organisation_id,'player',member.player_id,public.normalise_registration_address(new.public_intake_details->'playerAddress'))
    on conflict(organisation_id,subject_type,subject_id) do nothing;
    if new.public_intake_details->'guardianAddress' is not null and new.public_intake_details->'guardianAddress'<>'null'::jsonb then
        select g.contact_id into guardian from public.club_calendar_guardians g join public.communication_contacts c on c.id=g.contact_id
        where g.player_id=member.player_id and g.revoked_at is null and c.organisation_id=member.organisation_id
          and lower(btrim(c.email))=new.applicant_email order by g.verified_at desc limit 1;
        if guardian is not null then
            insert into public.club_residential_addresses(organisation_id,subject_type,subject_id,address)
            values(member.organisation_id,'guardian',guardian,public.normalise_registration_address(new.public_intake_details->'guardianAddress'))
            on conflict(organisation_id,subject_type,subject_id) do nothing;
        end if;
    end if;
    return new;
end;
$$;
revoke all on function public.capture_approved_registration_addresses() from public,anon,authenticated,service_role;
create trigger capture_approved_registration_addresses after update of member_id on public.club_registration_submissions
for each row execute function public.capture_approved_registration_addresses();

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
    p_details:=p_details || jsonb_build_object(
        'playerAddress',public.normalise_registration_address(p_details->'playerAddress'),
        'guardianAddress',case when link.registration_mode='youth' then public.normalise_registration_address(p_details->'guardianAddress') end);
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

create or replace function public.get_public_registration_context(p_secret text)
returns jsonb language sql stable security definer set search_path='' as $$
    select jsonb_build_object('club',o.name,'team',t.name,'ageGroup',t.age_group,'season',s.season_label,
        'country',coalesce(nullif(to_jsonb(o)->>'country_code',''),nullif(to_jsonb(o)->>'country',''),'GB'),'crest',o.logo_url,'primaryColour',o.primary_colour,'secondaryColour',o.secondary_colour,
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

create function public.get_public_registration_address_review(p_org uuid,p_submission uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare application public.club_registration_submissions;
        address_grant public.club_residential_address_staff;
        comparisons jsonb;
begin
    select g.* into address_grant from public.club_residential_address_staff g
    join public.organisation_memberships m on m.organisation_id=g.organisation_id and m.user_id=g.user_id and m.active
    join public.profiles p on p.id=g.user_id and p.active
    where g.organisation_id=p_org and g.user_id=auth.uid() and g.revoked_at is null;
    if not found or not public.club_registration_pilot_enabled(p_org) then return null; end if;
    select r.* into application from public.club_registration_submissions r
    join public.club_registration_links l on l.id=r.link_id
    where r.id=p_submission and l.organisation_id=p_org and public.calendar_can_manage(p_org,l.team_id)
      and r.public_intake_details->'playerAddress' is not null;
    if not found then return null; end if;
    if not address_grant.can_view_restricted and exists (
        select from public.club_squad_members sm
        join public.club_residential_addresses a on a.organisation_id=sm.organisation_id and a.restricted
        where sm.id=application.member_id and sm.organisation_id=p_org
          and ((a.subject_type='player' and a.subject_id=sm.player_id) or (
               a.subject_type='guardian' and exists (
                   select from public.club_calendar_guardians pg
                   where pg.player_id=sm.player_id and pg.contact_id=a.subject_id
               )))
    ) then return null; end if;
    insert into public.club_residential_address_audit(organisation_id,subject_type,subject_id,actor_id,action)
    values(p_org,'registration',p_submission,auth.uid(),'read');
    select coalesce(jsonb_agg(jsonb_build_object('contactId',c.contact_id,'name',c.display_name,
        'matches',lower(regexp_replace(a.address::text,'[[:space:]]+',' ','g'))=
            lower(regexp_replace((application.public_intake_details->'guardianAddress')::text,'[[:space:]]+',' ','g')))),'[]'::jsonb)
    into comparisons
    from public.list_public_registration_guardian_candidates(p_org,p_submission) c
    join public.club_residential_addresses a on a.organisation_id=p_org and a.subject_type='guardian' and a.subject_id=c.contact_id
    where not a.restricted or address_grant.can_view_restricted;
    return jsonb_build_object('player',application.public_intake_details->'playerAddress',
        'guardian',application.public_intake_details->'guardianAddress','comparisons',comparisons);
end;
$$;
revoke all on function public.get_public_registration_address_review(uuid,uuid) from public,anon,service_role;
grant execute on function public.get_public_registration_address_review(uuid,uuid) to authenticated;

create or replace function public.list_squad_guardian_matches(p_org uuid, p_team uuid, p_player uuid)
returns table(contact_id uuid, display_name text, destination_hint text, linked boolean)
language sql stable security definer set search_path = ''
as $$
    select c.id, c.display_name,
        case when c.email is not null then left(c.email, 2) || '…@' || split_part(c.email, '@', 2)
             else 'Mobile ending ' || right(coalesce(c.whatsapp_e164, c.phone_e164), 4) end,
        exists (select 1 from public.club_calendar_guardians g where g.contact_id = c.id
             and g.player_id = p_player and g.revoked_at is null
             and g.email is not distinct from c.email
             and g.whatsapp_phone is not distinct from coalesce(c.whatsapp_e164, c.phone_e164))
    from public.communication_contacts c
    where c.organisation_id = p_org and (c.team_id=p_team or exists(select from public.club_calendar_guardians linked
          where linked.contact_id=c.id and linked.player_id=p_player and linked.revoked_at is null
            and linked.email is not distinct from c.email
            and linked.whatsapp_phone is not distinct from coalesce(c.whatsapp_e164,c.phone_e164))) and c.subject_type = 'guardian' and c.active
      and (c.email is not null or coalesce(c.whatsapp_e164, c.phone_e164) is not null)
      and public.calendar_can_manage(p_org, p_team)
      and exists (select 1 from public.organisation_memberships m
        join public.profiles p on p.id = m.user_id and p.active
        where m.organisation_id = p_org and m.user_id = (select auth.uid())
          and m.active and m.role in ('super_admin', 'competition_manager'))
      and (p_player is null or exists (select 1 from public.club_squad_members sm where sm.organisation_id = p_org
        and sm.team_id = p_team and sm.player_id = p_player and sm.active))
    order by c.display_name, c.id
$$;

create or replace function public.get_squad_guardian_summaries(p_org uuid,p_team uuid,p_season uuid)
returns table(player_id uuid,guardian_status text,guardian_name text)
language sql stable security definer set search_path='' as $$
    select s.player_id,
        case when s.guardian_status='direct' then 'direct'
            when contact.display_name is null then 'required'
            when contact.contact_ready then 'linked'
            else 'contact_required' end,
        contact.display_name
    from public.list_squad_guardian_statuses(p_org,p_team,p_season) s
    left join lateral (
        select c.display_name,(c.active and coalesce(c.phone_e164 ~ '^\+[1-9][0-9]{7,14}$',false)
            and g.email is not distinct from c.email
            and g.whatsapp_phone is not distinct from coalesce(c.whatsapp_e164,c.phone_e164)) as contact_ready
        from public.club_calendar_guardians g
        join public.communication_contacts c on c.id=g.contact_id
        where g.player_id=s.player_id and g.revoked_at is null
          and c.organisation_id=p_org  and c.subject_type='guardian'
        order by (g.primary_designated_at is not null) desc,contact_ready desc,g.verified_at desc,c.id
        limit 1
    ) contact on true where public.calendar_can_manage(p_org,p_team)
$$;

create or replace function public.get_squad_digital_registration(p_org uuid,p_member uuid)
returns jsonb language sql stable security definer set search_path='' as $$
    select jsonb_build_object('photoPath',r.photo_path,
        'publicSubmissionId',case when r.public_intake_details is not null then r.id end,'declarationVersion',d.version,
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

commit;
