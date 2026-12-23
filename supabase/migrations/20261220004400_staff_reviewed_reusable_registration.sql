begin;
alter table public.club_calendar_guardians add column staff_reviewed_registration boolean not null default false;
alter table public.club_calendar_guardians drop constraint club_calendar_guardians_check,
    add constraint club_calendar_guardians_check check (email is not null or whatsapp_phone is not null or staff_reviewed_registration);

create table public.club_registration_manual_reviews (
    submission_id uuid primary key references public.club_registration_submissions(id),
    organisation_id uuid not null references public.organisations(id),
    reviewed_by uuid not null,
    reviewed_at timestamptz not null default now(),
    resolution text not null check(resolution in ('new','retain','update','separate')),
    reason text,
    guardian_contact_id uuid references public.communication_contacts(id)
);
alter table public.club_registration_manual_reviews enable row level security;
revoke all on public.club_registration_manual_reviews from public,anon,authenticated,service_role;

create function public.approve_staff_reviewed_registration(p_org uuid,p_submission uuid,p_existing_guardian uuid,
    p_resolution text,p_reason text,p_confirmed boolean)
returns uuid language plpgsql security definer set search_path='' as $$
declare
    r public.club_registration_submissions;
    l public.club_registration_links;
    guardian uuid;
    existing_contact public.communication_contacts;
    player uuid;
    member uuid;
    candidate_count integer;
    birth_age integer;
begin
    if p_confirmed is distinct from true or not public.club_registration_pilot_enabled(p_org)
       or not exists(select from public.organisation_memberships m join public.profiles p on p.id=m.user_id and p.active
           where m.organisation_id=p_org and m.user_id=auth.uid() and m.active and m.role='super_admin')
    then raise exception 'An Academy registration administrator must confirm guardian authority and review the application.' using errcode='42501'; end if;
    select s.* into r from public.club_registration_submissions s join public.club_registration_links k on k.id=s.link_id
    where s.id=p_submission and k.organisation_id=p_org and public.calendar_can_manage(p_org,k.team_id)
      and s.guardian_user_id is null and s.public_intake_details is not null and k.invite_email is null
    for update of s;
    if not found then raise exception 'This reusable application is unavailable to your account.' using errcode='42501'; end if;
    if r.member_id is not null then return r.member_id; end if;
    select * into strict l from public.club_registration_links where id=r.link_id;
    if r.review_state is not null then raise exception 'Resolve the recorded review decision before approving.' using errcode='22023'; end if;
    if not public.club_registration_scope_active(p_org,l.team_id,l.season_id)
    then raise exception 'Select an active team and season before approval.' using errcode='22023'; end if;
    if l.minimum_age is not null or l.maximum_age is not null then
        if r.date_of_birth is null or r.date_of_birth>l.age_cutoff then
            raise exception 'Correct the date of birth before approval.' using errcode='22023';
        end if;
        birth_age:=extract(year from age(l.age_cutoff,r.date_of_birth))::integer;
        if birth_age<l.minimum_age or birth_age>l.maximum_age then
            raise exception 'The player is outside the age range for this team.' using errcode='22023';
        end if;
    end if;
    perform pg_advisory_xact_lock(hashtextextended('squad-guardian:'||p_org::text,0));
    perform pg_advisory_xact_lock(hashtextextended('digital-squad:'||p_org::text||':'||l.team_id::text||':'||l.season_id::text,0));
    if exists(select from public.club_squad_members sm join public.club_players p on p.id=sm.player_id and p.organisation_id=p_org
        where sm.organisation_id=p_org and sm.team_id=l.team_id and sm.season_id=l.season_id
          and lower(btrim(p.first_name))=lower(btrim(r.player_first_name)) and lower(btrim(p.last_name))=lower(btrim(r.player_last_name)))
    then raise exception 'This player already exists in the selected Squad. Review the existing membership.' using errcode='23505'; end if;

    if l.registration_mode='youth' then
        select count(*) into candidate_count from public.list_public_registration_guardian_candidates(p_org,p_submission);
        if p_resolution in ('retain','update') then
            if coalesce(length(btrim(p_reason)),0) not between 1 and 500 then
                raise exception 'Record how you confirmed the existing guardian is the same person.' using errcode='22023';
            end if;
            select c.* into existing_contact from public.communication_contacts c where c.id=p_existing_guardian
              and c.organisation_id=p_org and c.active and c.subject_type='guardian' for update;
            if not found then raise exception 'Select an active guardian from this club.' using errcode='22023'; end if;
            guardian:=existing_contact.id;
            if p_resolution='update' then
                perform public.update_squad_guardian_contact(p_org,existing_contact.team_id,guardian,
                    r.guardian_name,r.applicant_email,nullif(r.guardian_mobile,''),r.alternative_whatsapp,
                    case when r.preferred_channel='telephone' then 'none' else r.preferred_channel end,
                    existing_contact.operational_email_enabled and r.applicant_email is not distinct from existing_contact.email,
                    existing_contact.operational_whatsapp_enabled and coalesce(r.alternative_whatsapp,nullif(r.guardian_mobile,''))
                        is not distinct from coalesce(existing_contact.whatsapp_e164,existing_contact.phone_e164),true);
            end if;
        elsif (p_resolution='new' and candidate_count=0 and p_existing_guardian is null)
           or (p_resolution='separate' and p_existing_guardian is null and length(btrim(p_reason)) between 1 and 500) then
            insert into public.communication_contacts(organisation_id,team_id,subject_type,display_name,relationship_label,email,
                phone_e164,whatsapp_e164,operational_email_enabled,operational_whatsapp_enabled,operational_sms_enabled,squad_contact_preference)
            values(p_org,l.team_id,'guardian',r.guardian_name,r.relationship_type,r.applicant_email,
                nullif(r.guardian_mobile,''),r.alternative_whatsapp,false,false,false,
                case when r.preferred_channel='telephone' then 'none' else r.preferred_channel end)
            returning id into guardian;
        else
            raise exception 'Resolve the guardian match or record why a separate record is needed.' using errcode='22023';
        end if;
    elsif p_resolution is distinct from 'new' or p_existing_guardian is not null then
        raise exception 'Adult applications do not use guardian matching.' using errcode='22023';
    end if;

    insert into public.club_players(organisation_id,first_name,last_name,public_name_enabled,squad_age_classification,email,phone)
    values(p_org,r.player_first_name,r.player_last_name,false,case when l.registration_mode='adult' then 'adult' else 'minor' end,
        case when l.registration_mode='adult' then r.applicant_email end,
        case when l.registration_mode='adult' then nullif(r.guardian_mobile,'') end) returning id into player;
    insert into public.club_squad_members(organisation_id,season_id,team_id,player_id,registration_status,sign_on_fee_status)
    values(p_org,l.season_id,l.team_id,player,'registered','not_due') returning id into member;
    if guardian is not null then
        insert into public.club_calendar_guardians(contact_id,player_id,verified_by,squad_relationship_type,
            primary_designated_at,staff_reviewed_registration)
        values(guardian,player,auth.uid(),r.relationship_type,clock_timestamp(),true);
        insert into public.club_guardian_contact_audit(organisation_id,contact_id,player_id,actor_user_id,changed_fields)
        values(p_org,guardian,player,auth.uid(),array['staff_reviewed_registration_authority']);
    end if;
    insert into public.club_registration_manual_reviews(submission_id,organisation_id,reviewed_by,resolution,reason,guardian_contact_id)
    values(r.id,p_org,auth.uid(),p_resolution,nullif(btrim(p_reason),''),guardian);
    update public.club_registration_submissions set member_id=member,approved_at=clock_timestamp(),approved_by=auth.uid(),
        public_authority_reviewed_at=clock_timestamp(),public_authority_reviewed_by=auth.uid()
    where id=r.id;
    if guardian is not null and p_resolution in ('new','separate') and
       jsonb_typeof(r.public_intake_details->'guardianAddress')='object' then
        insert into public.club_residential_addresses(organisation_id,subject_type,subject_id,address)
        values(p_org,'guardian',guardian,public.normalise_registration_address(r.public_intake_details->'guardianAddress'))
        on conflict(organisation_id,subject_type,subject_id) do nothing;
    end if;
    return member;
end;
$$;
revoke all on function public.approve_staff_reviewed_registration(uuid,uuid,uuid,text,text,boolean) from public,anon,service_role;
grant execute on function public.approve_staff_reviewed_registration(uuid,uuid,uuid,text,text,boolean) to authenticated;
commit;
