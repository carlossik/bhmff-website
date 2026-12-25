begin;

-- Outcome events commit with registration changes. Delivery does not run here.
create table public.club_registration_outcome_events (
    id uuid primary key default gen_random_uuid(),
    submission_id uuid not null references public.club_registration_submissions(id),
    organisation_id uuid not null references public.organisations(id),
    outcome text not null check(outcome in ('submitted','resubmitted','enrolled','rejected','correction_requested')),
    occurred_at timestamptz not null default clock_timestamp(),
    applicant_reason text,
    correction_link_id uuid references public.club_registration_links(id)
);
alter table public.club_registration_outcome_events enable row level security;
revoke all on public.club_registration_outcome_events from public,anon,authenticated,service_role;

create function public.capture_club_registration_outcome()
returns trigger language plpgsql security definer set search_path='' as $$
declare link public.club_registration_links; outcome_type text;
begin
    select l.* into strict link from public.club_registration_links l where l.id=new.link_id;
    if not public.club_registration_pilot_enabled(link.organisation_id) then return new; end if;
    if tg_op='INSERT' then
        outcome_type:=case when link.corrects_submission_id is null then 'submitted' else 'resubmitted' end;
    elsif new.member_id is not null and old.member_id is null and new.approved_at is not null then
        outcome_type:='enrolled';
    elsif new.review_state is distinct from old.review_state
        or (new.review_state='correction_requested' and new.reviewed_at is distinct from old.reviewed_at) then
        outcome_type:=new.review_state;
    end if;
    if outcome_type is not null then
        insert into public.club_registration_outcome_events(submission_id,organisation_id,outcome)
        values(new.id,link.organisation_id,outcome_type) on conflict do nothing;
    end if;
    return new;
end;
$$;
revoke all on function public.capture_club_registration_outcome() from public,anon,authenticated,service_role;
create trigger capture_club_registration_outcome
after insert or update of member_id,review_state,reviewed_at on public.club_registration_submissions
for each row execute function public.capture_club_registration_outcome();

-- The applicant-facing reason is selected independently from confidential staff notes.
create function public.reject_club_registration_with_outcome(p_org uuid,p_submission uuid,p_internal_reason text,p_applicant_reason text)
returns void language plpgsql security definer set search_path='' as $$
declare explanation text;
begin
    explanation:=case p_applicant_reason
        when 'age' then 'The applicant does not currently meet the age requirements configured for the selected team.'
        when 'capacity' then 'The selected team does not currently have a registration place available.'
        when 'incomplete' then 'The club could not confirm the registration information required to approve this application.'
        else null end;
    if explanation is null then raise exception 'Select an applicant-facing reason.' using errcode='22023'; end if;
    perform public.record_club_registration_review(p_org,p_submission,'rejected',p_internal_reason);
    update public.club_registration_outcome_events e set applicant_reason=explanation
    where e.organisation_id=p_org and e.id=(
        select id from public.club_registration_outcome_events
        where submission_id=p_submission and outcome='rejected' order by occurred_at desc limit 1
    );
end;
$$;
revoke all on function public.reject_club_registration_with_outcome(uuid,uuid,text,text) from public,anon,service_role;
grant execute on function public.reject_club_registration_with_outcome(uuid,uuid,text,text) to authenticated;

create or replace function public.list_registration_confirmations(p_org uuid,p_submission uuid,p_member uuid default null)
returns table(channel text,status text,detail text,created_at timestamptz)
language sql stable security definer set search_path='' as $$
    select o.channel,
        case when o.status='unavailable' and ((o.channel='email' and not r.email_consent) or (o.channel='whatsapp' and not r.whatsapp_consent))
            then 'permission_required'
            when o.status='unavailable' and o.detail='Confirm the recipient, guardian association and email consent.' then 'recipient_review_required'
            else o.status end,
        case when o.status='unavailable' and o.channel='email' and not r.email_consent
            then 'This application does not record consent to send operational email.'
            when o.status='unavailable' and o.channel='whatsapp' and not r.whatsapp_consent
            then 'This application does not record consent to send WhatsApp messages.'
            else o.detail end,
        o.created_at
    from public.club_registration_confirmation_outbox o
    join public.club_registration_submissions r on r.id=o.submission_id
    join public.club_squad_members m on m.id=o.registration_member_id and m.organisation_id=p_org
    where o.organisation_id=p_org and (o.submission_id=p_submission or m.id=p_member)
      and public.club_registration_pilot_enabled(p_org)
      and public.has_customer_communications_membership(p_org,true) and public.calendar_can_manage(p_org,m.team_id)
$$;

create function public.list_club_registration_outcomes(p_org uuid,p_submission uuid)
returns table(outcome text,occurred_at timestamptz,applicant_reason text)
language sql stable security definer set search_path='' as $$
    select e.outcome,e.occurred_at,e.applicant_reason
    from public.club_registration_outcome_events e
    join public.club_registration_submissions r on r.id=e.submission_id
    join public.club_registration_links l on l.id=r.link_id and l.organisation_id=p_org
    where e.organisation_id=p_org and e.submission_id=p_submission
      and public.club_registration_pilot_enabled(p_org)
      and public.has_customer_communications_membership(p_org,true)
      and public.calendar_can_manage(p_org,l.team_id)
    order by e.occurred_at;
$$;
revoke all on function public.list_club_registration_outcomes(uuid,uuid) from public,anon,service_role;
grant execute on function public.list_club_registration_outcomes(uuid,uuid) to authenticated;
commit;
