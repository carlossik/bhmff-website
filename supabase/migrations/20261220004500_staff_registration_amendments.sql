begin;
create table public.club_registration_staff_amendments (
    id bigint generated always as identity primary key,
    submission_id uuid not null references public.club_registration_submissions(id),
    organisation_id uuid not null references public.organisations(id),
    changed_by uuid not null,
    changed_at timestamptz not null default now(),
    reason text not null,
    confirmed_via text not null check(confirmed_via in ('telephone','in_person','written')),
    previous_values jsonb not null,
    updated_values jsonb not null
);
alter table public.club_registration_staff_amendments enable row level security;
revoke all on public.club_registration_staff_amendments from public,anon,authenticated,service_role;

create function public.correct_staff_reviewed_registration(p_org uuid,p_submission uuid,p_changes jsonb,p_reason text,p_confirmed_via text)
returns void language plpgsql security definer set search_path='' as $$
<<amendment>>
declare
    r public.club_registration_submissions;
    l public.club_registration_links;
    before_values jsonb;
    after_values jsonb;
    details jsonb;
    first_name text;
    last_name text;
    guardian_name text;
    relationship text;
    dob date;
    email text;
    mobile text;
    whatsapp text;
    input_contact jsonb;
    i text;
    birth_age integer;
begin
    if not public.club_registration_pilot_enabled(p_org)
       or not exists(select from public.organisation_memberships m join public.profiles p on p.id=m.user_id and p.active
           where m.organisation_id=p_org and m.user_id=auth.uid() and m.active and m.role='super_admin')
    then raise exception 'Academy registration administrator access is required.' using errcode='42501'; end if;
    if jsonb_typeof(p_changes) is distinct from 'object' or length(p_changes::text)>6000
       or coalesce(length(btrim(p_reason)),0) not between 1 and 500
       or coalesce(p_confirmed_via,'') not in ('telephone','in_person','written')
       or exists(select from jsonb_object_keys(p_changes) key where key not in
          ('first','last','dob','guardian','relationship','email','mobile','whatsapp','playerAddress','guardianAddress','emergencyPrimary','emergencySecondary'))
    then raise exception 'Record which administrative details the applicant confirmed, how and why.' using errcode='22023'; end if;

    select s.* into r from public.club_registration_submissions s join public.club_registration_links k on k.id=s.link_id
    where s.id=p_submission and k.organisation_id=p_org and public.calendar_can_manage(p_org,k.team_id)
      and s.member_id is null and s.review_state is distinct from 'rejected' and s.public_intake_details is not null
      and s.guardian_user_id is null and k.invite_email is null for update of s;
    if not found then raise exception 'This reusable application is unavailable for corrections.' using errcode='42501'; end if;
    select * into strict l from public.club_registration_links where id=r.link_id;
    before_values:=jsonb_build_object('first',r.player_first_name,'last',r.player_last_name,'dob',r.date_of_birth,
        'guardian',r.guardian_name,'relationship',r.relationship_type,'email',r.applicant_email,'mobile',r.guardian_mobile,
        'whatsapp',r.alternative_whatsapp);
    after_values:=before_values||p_changes;
    first_name:=btrim(after_values->>'first');
    last_name:=btrim(after_values->>'last');
    guardian_name:=btrim(after_values->>'guardian');
    relationship:=after_values->>'relationship';
    dob:=nullif(after_values->>'dob','')::date;
    email:=nullif(lower(btrim(after_values->>'email')),'');
    mobile:=public.normalise_squad_guardian_phone(after_values->>'mobile');
    whatsapp:=public.normalise_squad_guardian_phone(after_values->>'whatsapp');
    if coalesce(length(first_name),0) not between 1 and 100 or coalesce(length(last_name),0) not between 1 and 100
       or coalesce(length(guardian_name),0) not between 1 and 160 or dob>current_date
       or (email is not null and (length(email)>254 or email !~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$'))
       or (mobile is not null and mobile !~ '^\+[1-9][0-9]{7,14}$')
       or (whatsapp is not null and whatsapp !~ '^\+[1-9][0-9]{7,14}$')
       or (r.preferred_channel='email' and email is null)
       or (r.preferred_channel='telephone' and mobile is null)
       or (r.preferred_channel='whatsapp' and coalesce(whatsapp,mobile) is null)
       or (r.preferred_channel='none' and email is null and mobile is null)
       or (l.registration_mode='youth' and (dob is null or dob<=(current_date-interval '18 years')::date
           or coalesce(relationship,'') not in ('mother','father','parent','legal guardian','other')))
       or (l.registration_mode='adult' and (relationship is distinct from 'self' or dob>(current_date-interval '18 years')::date))
    then raise exception 'Check the corrected names, date of birth, relationship and contact details.' using errcode='22023'; end if;
    if l.minimum_age is not null or l.maximum_age is not null then
        birth_age:=extract(year from age(l.age_cutoff,dob))::integer;
        if dob is null or dob>l.age_cutoff or birth_age<l.minimum_age or birth_age>l.maximum_age then
            raise exception 'The corrected date of birth is outside this team’s age range.' using errcode='22023';
        end if;
    end if;
    if exists(select from public.club_squad_members sm join public.club_players p on p.id=sm.player_id and p.organisation_id=p_org
        where sm.organisation_id=p_org and sm.team_id=l.team_id and sm.season_id=l.season_id
          and lower(btrim(p.first_name))=lower(amendment.first_name) and lower(btrim(p.last_name))=lower(amendment.last_name))
    then raise exception 'A player with the corrected name is already in this Squad.' using errcode='23505'; end if;
    details:=r.public_intake_details;
    if p_changes ? 'playerAddress' or p_changes ? 'guardianAddress' then
        if not exists(select from public.club_residential_address_staff g where g.organisation_id=p_org
            and g.user_id=auth.uid() and g.revoked_at is null)
        then raise exception 'Residential-address access is required for this correction.' using errcode='42501'; end if;
        foreach i in array array['playerAddress','guardianAddress'] loop
            if p_changes ? i then
                before_values:=before_values||jsonb_build_object(i,details->i);
                details:=jsonb_set(details,array[i],public.normalise_registration_address(p_changes->i));
            end if;
        end loop;
    end if;
    foreach i in array array['emergencyPrimary','emergencySecondary'] loop
        if p_changes ? i then
            input_contact:=p_changes->i;
            if jsonb_typeof(input_contact) is distinct from 'object'
               or coalesce(length(btrim(input_contact->>'name')),0) not between 1 and 160
               or coalesce(length(btrim(input_contact->>'relationship')),0) not between 1 and 80
               or coalesce(public.normalise_squad_guardian_phone(input_contact->>'phone'),'') !~ '^\+[1-9][0-9]{7,14}$'
               or (coalesce(btrim(input_contact->>'email'),'')<>'' and
                   (length(input_contact->>'email')>254 or input_contact->>'email' !~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$'))
            then raise exception 'Check the corrected emergency-contact details.' using errcode='22023'; end if;
            before_values:=before_values||jsonb_build_object(i,details->i);
            details:=jsonb_set(details,array[i],jsonb_build_object('name',btrim(input_contact->>'name'),
                'relationship',btrim(input_contact->>'relationship'),'phone',public.normalise_squad_guardian_phone(input_contact->>'phone'),
                'email',nullif(lower(btrim(input_contact->>'email')),'')));
        end if;
    end loop;
    after_values:=jsonb_build_object('first',first_name,'last',last_name,'dob',dob,'guardian',guardian_name,'relationship',relationship,
        'email',email,'mobile',coalesce(mobile,''),'whatsapp',nullif(whatsapp,mobile));
    foreach i in array array['playerAddress','guardianAddress','emergencyPrimary','emergencySecondary'] loop
        if p_changes ? i then after_values:=after_values||jsonb_build_object(i,details->i); end if;
    end loop;
    if before_values=after_values then return; end if;
    insert into public.club_registration_staff_amendments(submission_id,organisation_id,changed_by,reason,confirmed_via,previous_values,updated_values)
    values(r.id,p_org,auth.uid(),btrim(p_reason),p_confirmed_via,before_values,after_values);
    if email is distinct from r.applicant_email then
        update public.club_registration_email_challenges set superseded_at=now()
        where submission_id=r.id and consumed_at is null and superseded_at is null;
    end if;
    update public.club_registration_submissions set player_first_name=first_name,player_last_name=last_name,date_of_birth=dob,
        guardian_name=amendment.guardian_name,relationship_type=relationship,applicant_email=email,
        guardian_mobile=coalesce(mobile,''),alternative_whatsapp=nullif(whatsapp,mobile),public_intake_details=details,
        public_email_verified_at=case when email is not distinct from r.applicant_email then r.public_email_verified_at end,
        public_authority_reviewed_at=null,public_authority_reviewed_by=null,review_state=null,review_reason=null
    where id=r.id;
    update public.club_registration_links set revoked_at=now()
    where corrects_submission_id=r.id and revoked_at is null and used_at is null;
end;
$$;
revoke all on function public.correct_staff_reviewed_registration(uuid,uuid,jsonb,text,text) from public,anon,service_role;
grant execute on function public.correct_staff_reviewed_registration(uuid,uuid,jsonb,text,text) to authenticated;

create function public.staff_registration_guardian_options(p_org uuid,p_submission uuid)
returns table(contact_id uuid,display_name text,owner_team text,email_matches boolean,phone_matches boolean,
    active_relationships bigint,email text,phone text)
language sql stable security definer set search_path='' as $$
    select q.contact_id,q.display_name,q.owner_team,q.email_matches,q.phone_matches,q.active_relationships,c.email,c.phone_e164
    from public.list_public_registration_guardian_candidates(p_org,p_submission) q
    join public.communication_contacts c on c.organisation_id=p_org and c.id=q.contact_id and c.active
    join public.club_registration_submissions r on r.id=p_submission
    join public.club_registration_links l on l.id=r.link_id and l.organisation_id=p_org and l.registration_mode='youth'
    order by q.email_matches desc,q.phone_matches desc,q.display_name,q.contact_id
$$;
revoke all on function public.staff_registration_guardian_options(uuid,uuid) from public,anon,service_role;
grant execute on function public.staff_registration_guardian_options(uuid,uuid) to authenticated;

commit;
