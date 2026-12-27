begin;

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
    if nullif(btrim(case when item.guardian_user_id is null then item.applicant_email else item.verified_email end), '') is null then
        raise exception 'An applicant contact address is required.' using errcode='22023';
    end if;
    select * into strict issued from public.issue_club_registration_with_eligibility(
        p_org,source.team_id,source.season_id,source.declaration_id,now()+interval '7 days',nullif(lower(btrim(case when item.guardian_user_id is null then item.applicant_email else item.verified_email end)), ''),
        false,source.registration_mode,source.minimum_age,source.maximum_age,source.age_cutoff
    );
    update public.club_registration_links l set corrects_submission_id=item.id where l.id=issued.link_id;
    return query select issued.link_id,issued.secret;
end;
$$;

create or replace function public.get_registration_context_with_category(p_secret text)
returns jsonb language sql stable security definer set search_path='' as $$
    select public.get_public_registration_context(p_secret) ||
        public.registration_effective_age_policy(l.id) ||
        jsonb_build_object('privateCorrection',l.corrects_submission_id is not null,'eligibilityCategory',t.eligibility_category,
            'theme',jsonb_build_object('primary_colour',o.primary_colour,'accent_colour',o.accent_colour,
                'secondary_colour',o.secondary_colour),'dateOfBirthRequired',public.registration_link_requires_dob(l.id))
    from public.club_registration_links l
    join public.teams t on t.id=l.team_id and t.organisation_id=l.organisation_id
    join public.organisations o on o.id=l.organisation_id
    where p_secret ~ '^[a-f0-9]{64}$' and l.token_hash=extensions.digest(p_secret,'sha256')
$$;
create table public.club_registration_private_corrections (
    link_id uuid primary key references public.club_registration_links(id),
    submission_id uuid not null references public.club_registration_submissions(id),
    applicant_reason text not null check (length(btrim(applicant_reason)) between 1 and 500),
    previous_emergency_phone text,
    submitted_by uuid references auth.users(id),
    submitted_at timestamptz
);
alter table public.club_registration_private_corrections enable row level security;
revoke all on public.club_registration_private_corrections from public, anon, authenticated, service_role;

create function public.issue_private_registration_correction(p_org uuid,p_submission uuid,p_reason text)
returns table(link_id uuid,secret text)
language plpgsql security definer set search_path='' as $$
declare issued record;
begin
    if coalesce(length(btrim(p_reason)),0) not between 1 and 500 then
        raise exception 'Enter an applicant-facing correction reason.' using errcode='22023';
    end if;
    select * into strict issued from public.issue_club_registration_correction(p_org,p_submission);
    if not exists(select 1 from public.club_registration_submissions
        where id=p_submission and jsonb_typeof(public_intake_details->'emergencyPrimary')='object') then
        raise exception 'This application has no primary emergency contact to correct.' using errcode='22023';
    end if;
    insert into public.club_registration_private_corrections(link_id,submission_id,applicant_reason)
    values(issued.link_id,p_submission,btrim(p_reason));
    return query select issued.link_id,issued.secret;
end;
$$;

create function public.private_registration_correction_link(p_secret text)
returns uuid language sql stable security definer set search_path='' as $$
    select l.id
    from public.club_registration_links l
    join public.club_registration_private_corrections c on c.link_id=l.id and c.submission_id=l.corrects_submission_id
    join public.club_registration_submissions r on r.id=c.submission_id
    join public.club_registration_links source on source.id=r.link_id
        and (source.organisation_id,source.team_id,source.season_id)=(l.organisation_id,l.team_id,l.season_id)
    join auth.users u on u.id=auth.uid() and u.email_confirmed_at is not null
    where p_secret ~ '^[a-f0-9]{64}$' and l.token_hash=extensions.digest(p_secret,'sha256')
      and l.revoked_at is null and l.expires_at>now()
      and lower(btrim(u.email))=l.invite_email
      and lower(btrim(case when r.guardian_user_id is null then r.applicant_email else r.verified_email end))=l.invite_email
      and (r.guardian_user_id is null or r.guardian_user_id=u.id)
      and public.club_registration_pilot_enabled(l.organisation_id)
      and public.club_registration_scope_active(l.organisation_id,l.team_id,l.season_id)
$$;

create function public.read_private_registration_correction(p_secret text)
returns jsonb language sql stable security definer set search_path='' as $$
    select jsonb_build_object('reference',r.id,'reason',c.applicant_reason,
        'player',concat_ws(' ',r.player_first_name,r.player_last_name),
        'emergencyPhone',r.public_intake_details #>> '{emergencyPrimary,phone}')
    from public.club_registration_private_corrections c
    join public.club_registration_submissions r on r.id=c.submission_id
    where c.link_id=public.private_registration_correction_link(p_secret) and c.submitted_at is null
      and r.review_state='correction_requested' and r.member_id is null and r.approved_at is null
      and jsonb_typeof(r.public_intake_details->'emergencyPrimary')='object'
$$;

create function public.submit_private_registration_correction(p_secret text,p_phone text)
returns uuid language plpgsql security definer set search_path='' as $$
declare registration public.club_registration_submissions; correction public.club_registration_private_corrections;
    correction_id uuid := public.private_registration_correction_link(p_secret);
    phone text := public.normalise_squad_guardian_phone(p_phone);
begin
    -- Lock the application before the correction row, matching the staff issuance path.
    select r.* into registration from public.club_registration_submissions r
    join public.club_registration_private_corrections c on c.submission_id=r.id
    where c.link_id=correction_id for update of r;
    select * into correction from public.club_registration_private_corrections where link_id=correction_id for update;
    if correction_id is null or public.private_registration_correction_link(p_secret) is distinct from correction_id then
        raise exception 'Correction unavailable.' using errcode='42501';
    end if;
    if correction.submitted_at is not null and correction.submitted_by=auth.uid() then return registration.id; end if;
    if registration.review_state is distinct from 'correction_requested' or registration.member_id is not null
       or registration.approved_at is not null or correction.submitted_at is not null
       or jsonb_typeof(registration.public_intake_details->'emergencyPrimary') is distinct from 'object' then
        raise exception 'Correction unavailable.' using errcode='42501';
    end if;
    if phone is null or phone !~ public.international_telephone_pattern() then
        raise exception 'Enter a valid international emergency contact number.' using errcode='22023';
    end if;
    update public.club_registration_submissions
    set public_intake_details=jsonb_set(public_intake_details,'{emergencyPrimary,phone}',to_jsonb(phone)),
        review_state=null,review_reason=null,reviewed_at=null
    where id=registration.id;
    update public.club_registration_private_corrections
    set submitted_at=clock_timestamp(),submitted_by=auth.uid(),
        previous_emergency_phone=registration.public_intake_details #>> '{emergencyPrimary,phone}'
    where link_id=correction_id;
    update public.club_registration_links set used_at=now() where id=correction_id;
    insert into public.club_registration_outcome_events(submission_id,organisation_id,outcome,correction_link_id)
    select registration.id,organisation_id,'resubmitted',id from public.club_registration_links where id=correction_id;
    return registration.id;
end;
$$;

-- Prevent older public and authenticated forms from inserting a second application.
create function public.prevent_duplicate_correction_submission()
returns trigger language plpgsql security definer set search_path='' as $$
begin
    if exists(select 1 from public.club_registration_links where id=new.link_id and corrects_submission_id is not null) then
        raise exception 'Open the private correction form to update the existing application.' using errcode='42501';
    end if;
    return new;
end;
$$;
create trigger prevent_duplicate_correction_submission before insert on public.club_registration_submissions
for each row execute function public.prevent_duplicate_correction_submission();

revoke all on function public.private_registration_correction_link(text),public.prevent_duplicate_correction_submission()
from public,anon,authenticated,service_role;
revoke all on function public.issue_private_registration_correction(uuid,uuid,text),
    public.read_private_registration_correction(text),public.submit_private_registration_correction(text,text)
from public,anon,authenticated,service_role;
grant execute on function public.issue_private_registration_correction(uuid,uuid,text),
    public.read_private_registration_correction(text),public.submit_private_registration_correction(text,text)
to authenticated;
commit;
