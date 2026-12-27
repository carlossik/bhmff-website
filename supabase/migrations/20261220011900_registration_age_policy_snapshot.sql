begin;

-- New submissions bind the exact inclusive limits and fixed cutoff shown by
-- the link. Existing approved evidence remains unchanged.
alter table public.club_registration_submissions add column age_policy_snapshot jsonb;

create function public.registration_effective_age_policy(p_link uuid)
returns jsonb language sql stable security definer set search_path='' as $$
    select jsonb_build_object(
        'minimumAge',case when preferred.use_team then a.minimum_age else l.minimum_age end,
        'maximumAge',case when preferred.use_team then a.maximum_age else l.maximum_age end,
        'ageCutoff',case when preferred.use_team then a.reference_date else l.age_cutoff end,
        'requiresDob', l.registration_mode<>'adult' or coalesce(t.age_group,'') ~* '^(vets|veterans)([^a-z]|$)'
            or (case when preferred.use_team then a.reference_date else l.age_cutoff end) is not null
            or l.minimum_age is not null or l.maximum_age is not null
    )
    from public.club_registration_links l
    join public.teams t on t.id=l.team_id and t.organisation_id=l.organisation_id
    left join public.club_registration_team_age_policies a on a.team_id=t.id
    cross join lateral (select a.team_id is not null and
        (l.invite_email is null and l.corrects_submission_id is null
            or l.minimum_age is null and l.maximum_age is null and l.corrects_submission_id is null) use_team) preferred
    where l.id=p_link
$$;

create function public.capture_registration_age_policy()
returns trigger language plpgsql security definer set search_path='' as $$
begin
    new.age_policy_snapshot:=public.registration_effective_age_policy(new.link_id);
    return new;
end;
$$;
create trigger capture_registration_age_policy before insert on public.club_registration_submissions
for each row execute function public.capture_registration_age_policy();

create or replace function public.registration_link_requires_dob(p_link uuid)
returns boolean language sql stable security definer set search_path='' as $$
    select coalesce((public.registration_effective_age_policy(p_link)->>'requiresDob')::boolean,true)
$$;

create or replace function public.get_registration_context_with_category(p_secret text)
returns jsonb language sql stable security definer set search_path='' as $$
    select public.get_public_registration_context(p_secret) ||
        public.registration_effective_age_policy(l.id) ||
        jsonb_build_object('eligibilityCategory',t.eligibility_category,
            'theme',jsonb_build_object('primary_colour',o.primary_colour,'accent_colour',o.accent_colour,
                'secondary_colour',o.secondary_colour),'dateOfBirthRequired',public.registration_link_requires_dob(l.id))
    from public.club_registration_links l
    join public.teams t on t.id=l.team_id and t.organisation_id=l.organisation_id
    join public.organisations o on o.id=l.organisation_id
    where p_secret ~ '^[a-f0-9]{64}$' and l.token_hash=extensions.digest(p_secret,'sha256')
$$;

create or replace function public.registration_review_age_policy(p_org uuid,p_submission uuid)
returns jsonb language sql stable security definer set search_path='' as $$
    select coalesce(r.age_policy_snapshot,public.registration_effective_age_policy(l.id))
    from public.club_registration_submissions r join public.club_registration_links l on l.id=r.link_id
    where r.id=p_submission and l.organisation_id=p_org and public.club_registration_pilot_enabled(p_org)
      and public.has_customer_communications_membership(p_org,true) and public.calendar_can_manage(p_org,l.team_id)
$$;

create or replace function public.registration_review_requires_dob(p_org uuid,p_submission uuid)
returns boolean language sql stable security definer set search_path='' as $$
    select case when public.registration_review_age_policy(p_org,p_submission) is not null
        then (public.registration_review_age_policy(p_org,p_submission)->>'requiresDob')::boolean
          or r.guardian_user_id is not null end
    from public.club_registration_submissions r where r.id=p_submission
$$;

create or replace function public.require_registration_age_before_enrolment()
returns trigger language plpgsql security definer set search_path='' as $$
declare
    link public.club_registration_links;
    policy jsonb;
    minimum integer;
    maximum integer;
    cutoff date;
    eligible_age integer;
begin
    if new.member_id is null or old.member_id is not null then return new; end if;
    select * into strict link from public.club_registration_links where id=new.link_id;
    policy:=coalesce(old.age_policy_snapshot,public.registration_effective_age_policy(link.id));
    minimum:=(policy->>'minimumAge')::integer;
    maximum:=(policy->>'maximumAge')::integer;
    cutoff:=(policy->>'ageCutoff')::date;
    if new.date_of_birth is null then
        if coalesce((policy->>'requiresDob')::boolean,true) then
            raise exception 'Record the player''s date of birth to check the registration age requirements.' using errcode='22023';
        end if;
        if new.relationship_type is distinct from 'self'
            or new.public_authority_reviewed_by is distinct from auth.uid()
            or not exists(select from public.club_registration_manual_reviews m
                where m.submission_id=new.id and m.organisation_id=link.organisation_id
                  and m.reviewed_by=auth.uid() and m.resolution='new') then
            raise exception 'Authorised staff must confirm the player is 18 or over before approval.' using errcode='22023';
        end if;
    elsif new.date_of_birth>current_date then
        raise exception 'The date of birth cannot be in the future.' using errcode='22023';
    elsif link.registration_mode='adult' and new.date_of_birth>(current_date-interval '18 years')::date then
        raise exception 'For a player under 18, use a guardian registration link.' using errcode='22023';
    end if;
    if minimum is not null or maximum is not null then
        if cutoff is null or new.date_of_birth is null or new.date_of_birth>cutoff then
            raise exception 'Confirm the date of birth and eligibility cutoff before approval.' using errcode='22023';
        end if;
        eligible_age:=extract(year from age(cutoff,new.date_of_birth))::integer;
        if (minimum is not null and eligible_age<minimum) or (maximum is not null and eligible_age>maximum) then
            raise exception 'The player is outside the age range for this team.' using errcode='22023';
        end if;
    end if;
    return new;
end;
$$;
revoke all on function public.registration_effective_age_policy(uuid),
    public.capture_registration_age_policy() from public,anon,authenticated,service_role;

-- Retire the duplicate link-only age check in staff approval. The existing
-- member assignment trigger is now the single authoritative age enforcement.
do $patch$
declare
    target regprocedure := 'public.approve_staff_reviewed_registration(uuid,uuid,uuid,text,text,boolean)'::regprocedure;
    def text := replace(pg_get_functiondef(target),chr(13),'');
    start_pos integer := strpos(def,'    if l.minimum_age is not null or l.maximum_age is not null then');
    stop_pos integer := strpos(def,'    perform pg_advisory_xact_lock(');
begin
    if start_pos=0 or stop_pos<=start_pos then raise exception 'Staff approval age contract has changed'; end if;
    execute overlay(def placing '' from start_pos for stop_pos-start_pos);
end
$patch$;

commit;
