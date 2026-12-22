begin;

alter table public.club_registration_submissions
    add column review_state text check (review_state in ('rejected','correction_requested')),
    add column review_reason text,
    add column reviewed_by uuid,
    add column reviewed_at timestamptz;

create table public.club_registration_review_history (
    id bigint generated always as identity primary key,
    submission_id uuid not null references public.club_registration_submissions(id),
    actor_user_id uuid not null,
    decision text not null check (decision in ('rejected','correction_requested')),
    reason text not null,
    recorded_at timestamptz not null default clock_timestamp()
);
alter table public.club_registration_review_history enable row level security;
revoke all on public.club_registration_review_history from public,anon,authenticated,service_role;

create function public.record_club_registration_review(p_org uuid,p_submission uuid,p_decision text,p_reason text)
returns void language plpgsql security definer set search_path='' as $$
declare item public.club_registration_submissions;
begin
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
revoke all on function public.record_club_registration_review(uuid,uuid,text,text) from public,anon,service_role;
grant execute on function public.record_club_registration_review(uuid,uuid,text,text) to authenticated;

create function public.guard_registration_review_before_enrolment()
returns trigger language plpgsql set search_path='' as $$
begin
    if old.review_state is not null and new.member_id is not null and old.member_id is null then
        raise exception 'Resolve the application review before enrolling this player.' using errcode='22023';
    end if;
    return new;
end;
$$;
revoke all on function public.guard_registration_review_before_enrolment() from public,anon,authenticated,service_role;
create trigger guard_registration_review_before_enrolment before update of member_id on public.club_registration_submissions
for each row execute function public.guard_registration_review_before_enrolment();

create or replace function public.list_club_registration_workspace(p_org uuid)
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
            select r.id,r.player_first_name,r.player_last_name,t.name as team,r.submitted_at,r.approved_at,r.review_state,r.review_reason,r.date_of_birth,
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


commit;
