begin;

create index registration_outcome_order on public.club_registration_outcome_events(occurred_at,id);
create table public.club_registration_outcome_deliveries (
    id uuid primary key default gen_random_uuid(),
    event_id uuid not null references public.club_registration_outcome_events(id),
    channel text not null check(channel in ('email','whatsapp')),
    destination text not null,
    status text not null default 'claimed' check(status in ('claimed','blocked','unconfirmed','recorded','retry_ready')),
    detail text,
    attempt_history jsonb not null default '[]'::jsonb,
    message_id uuid references public.communication_messages(id),
    claimed_at timestamptz not null default now(),
    unique(event_id,channel,destination)
);
alter table public.club_registration_outcome_deliveries enable row level security;
revoke all on public.club_registration_outcome_deliveries from public,anon,authenticated,service_role;

-- Existing legacy confirmations remain readable and replayable under their
-- existing controls. New approvals use the same lifecycle event as other outcomes.
drop trigger enqueue_registration_confirmation on public.club_registration_submissions;

create function public.registration_outcome_destinations(p_event uuid,p_channel text)
returns table(destination text,recipient_name text)
language sql stable security definer set search_path='' as $$
    with original as (
        select e.outcome,r.*,l.organisation_id,l.team_id,l.season_id,
            lower(nullif(btrim(coalesce(r.verified_email,r.applicant_email)),'')) as original_email,
            coalesce(nullif(r.alternative_whatsapp,''),nullif(r.guardian_mobile,'')) as original_whatsapp,
            r.public_email_verified_at is not null or exists (
                select from public.club_registration_submissions prior
                join public.club_registration_links prior_link on prior_link.id=prior.link_id and prior_link.organisation_id=l.organisation_id
                where prior.id=l.corrects_submission_id and prior.public_email_verified_at is not null
                  and lower(trim(prior.applicant_email))=lower(trim(r.applicant_email))
            ) or exists(select from auth.users u
                where u.id=r.guardian_user_id and u.email_confirmed_at is not null
                  and lower(u.email)=lower(r.verified_email)) as identity_confirmed
        from public.club_registration_outcome_events e join public.club_registration_submissions r on r.id=e.submission_id
        join public.club_registration_links l on l.id=r.link_id and l.organisation_id=e.organisation_id
        where e.id=p_event and public.club_registration_pilot_enabled(e.organisation_id)
          and public.club_registration_scope_active(l.organisation_id,l.team_id,l.season_id)
          and (e.outcome<>'rejected' or (r.review_state='rejected' and e.applicant_reason is not null))
          and (e.outcome<>'correction_requested' or (r.review_state='correction_requested'
             and not exists(select from public.club_registration_outcome_events newer where newer.submission_id=r.id
                 and newer.outcome='correction_requested' and (newer.occurred_at,newer.id)>(e.occurred_at,e.id))))
    ), candidates as (
        select o.organisation_id,
            case when p_channel='email' then o.original_email else o.original_whatsapp end as address,
            o.guardian_name as name
        from original o
        where o.preferred_channel in ('none',p_channel)
          and ((p_channel='email' and o.email_consent and (
                o.identity_confirmed
                or (o.outcome='enrolled' and exists(select from public.resolve_registration_confirmation(o.id) a where a.email=o.original_email))))
            or (p_channel='whatsapp' and o.whatsapp_consent and (
                (o.outcome='enrolled' and exists(select from public.resolve_registration_confirmation(o.id) a where a.whatsapp=o.original_whatsapp))
                or (o.outcome='enrolled' and o.identity_confirmed and o.public_authority_reviewed_at is not null
                    and exists(select from public.club_squad_members sm join public.club_players p on p.id=sm.player_id
                      where sm.id=o.member_id and sm.organisation_id=o.organisation_id and sm.active
                        and p.organisation_id=o.organisation_id and p.squad_age_classification='adult'
                        and p.phone=o.original_whatsapp))
                or (o.identity_confirmed and exists (
                    select from public.communication_contacts c join public.club_calendar_guardians g on g.contact_id=c.id
                    join public.club_squad_members m on m.player_id=g.player_id and m.organisation_id=c.organisation_id and m.active
                    where c.organisation_id=o.organisation_id and c.active and c.subject_type='guardian'
                      and c.operational_whatsapp_enabled and g.revoked_at is null and g.verified_by is not null
                      and lower(c.email)=o.original_email and g.email is not distinct from c.email
                      and o.original_whatsapp=coalesce(c.whatsapp_e164,c.phone_e164) and g.whatsapp_phone=o.original_whatsapp
                )))))
        union all
        select o.organisation_id,case when p_channel='email' then lower(nullif(btrim(c.email),'')) else g.whatsapp_phone end,
            c.display_name
        from original o
        join public.club_squad_members sm on sm.id=o.member_id and sm.organisation_id=o.organisation_id
            and sm.team_id=o.team_id and sm.season_id=o.season_id and sm.active
        join public.club_players p on p.id=sm.player_id and p.organisation_id=o.organisation_id and p.squad_age_classification='minor'
        join public.club_calendar_guardians g on g.player_id=p.id and g.revoked_at is null and g.verified_by is not null
        join public.communication_contacts c on c.id=g.contact_id and c.organisation_id=o.organisation_id and c.active and c.subject_type='guardian'
        where o.outcome='enrolled' and coalesce(c.squad_contact_preference,'none') in ('none',p_channel)
          and (case when p_channel='email' then lower(trim(c.email)) else g.whatsapp_phone end)
            is distinct from (case when p_channel='email' then o.original_email else o.original_whatsapp end)
          and ((p_channel='email' and c.operational_email_enabled and g.email is not null and lower(g.email)=lower(c.email))
            or (p_channel='whatsapp' and c.operational_whatsapp_enabled and g.whatsapp_phone=coalesce(c.whatsapp_e164,c.phone_e164)))
    )
    select distinct on (address) address,name from candidates d
    where ((p_channel='email' and d.address ~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$')
        or (p_channel='whatsapp' and d.address ~ public.international_telephone_pattern()))
        and not exists(select from public.communication_contacts c where c.organisation_id=d.organisation_id and c.active
            and ((p_channel='email' and lower(trim(c.email))=d.address and not c.operational_email_enabled)
                or (p_channel='whatsapp' and d.address in (c.phone_e164,c.whatsapp_e164) and not c.operational_whatsapp_enabled)))
    order by address,name
$$;

create function public.claim_registration_outcome_delivery(p_channel text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare event record; delivery_id uuid; lease timestamptz;
begin
    if p_channel is null or p_channel not in ('email','whatsapp') then return null; end if;
    select e.id as event_id,e.outcome,e.applicant_reason,e.submission_id,e.organisation_id,
        d.destination,d.recipient_name,issuer.user_id as actor,e.occurred_at,o.name as club,coalesce(o.accent_colour,o.primary_colour) as colour,t.name as team,s.season_label as season,
        trim(concat_ws(' ',r.player_first_name,r.player_last_name)) as participant
    into event
    from public.club_registration_outcome_events e
    join public.club_registration_submissions r on r.id=e.submission_id
    join public.club_registration_links l on l.id=r.link_id and l.organisation_id=e.organisation_id
    join public.organisations o on o.id=l.organisation_id and o.status='active'
    join public.teams t on t.id=l.team_id and t.organisation_id=l.organisation_id
    join public.club_seasons s on s.id=l.season_id and s.organisation_id=l.organisation_id
    join public.communication_settings cs on cs.organisation_id=e.organisation_id
    join lateral (select m.user_id from public.organisation_memberships m
        join public.profiles p on p.id=m.user_id and p.active
        where m.organisation_id=e.organisation_id and m.active and m.role='super_admin'
        order by (m.user_id=l.created_by) desc,m.user_id limit 1) issuer on true
    cross join lateral public.registration_outcome_destinations(e.id,p_channel) d
    where e.occurred_at>now()-interval '7 days'
        and case p_channel when 'email' then cs.email_enabled else cs.whatsapp_enabled end
        and not exists(select from public.club_registration_outcome_deliveries a
            where a.event_id=e.id and a.channel=p_channel and a.destination=d.destination and a.status<>'retry_ready')
    order by e.occurred_at,e.id,d.destination
    limit 1 for update of e skip locked;
    if not found then return null; end if;
    insert into public.club_registration_outcome_deliveries(event_id,channel,destination)
    values(event.event_id,p_channel,event.destination)
    on conflict(event_id,channel,destination) do update
        set status='claimed',claimed_at=clock_timestamp(),detail=null
        where club_registration_outcome_deliveries.status='retry_ready'
    returning id,claimed_at into delivery_id,lease;
    if delivery_id is null then return null; end if;
    return to_jsonb(event)||jsonb_build_object('id',delivery_id,'claimed_at',lease);
end;
$$;
revoke all on function public.registration_outcome_destinations(uuid,text),public.claim_registration_outcome_delivery(text) from public,anon,authenticated,service_role;
grant execute on function public.claim_registration_outcome_delivery(text) to service_role;

create function public.validate_registration_outcome_delivery(p_delivery uuid)
returns boolean language sql stable security definer set search_path='' as $$
    select exists(select from public.club_registration_outcome_deliveries d
        cross join lateral public.registration_outcome_destinations(d.event_id,d.channel) a
        where d.id=p_delivery and d.status='claimed' and a.destination=d.destination)
$$;
revoke all on function public.validate_registration_outcome_delivery(uuid) from public,anon,authenticated;
grant execute on function public.validate_registration_outcome_delivery(uuid) to service_role;

create function public.finish_registration_outcome_delivery(p_delivery uuid,p_status text,p_detail text default null,p_message uuid default null)
returns boolean language sql security definer set search_path='' as $$
    with changed as (update public.club_registration_outcome_deliveries d
    set status=p_status,detail=p_detail,message_id=p_message,
        attempt_history=attempt_history||jsonb_build_array(jsonb_build_object(
            'at',clock_timestamp(),'status',p_status,'detail',p_detail))
    from public.club_registration_outcome_events e
    where d.id=p_delivery and d.event_id=e.id and d.status='claimed'
      and ((p_status in ('blocked','unconfirmed') and p_message is null) or
          (p_status='recorded' and exists(select from public.communication_messages m where m.id=p_message
            and m.organisation_id=e.organisation_id and m.source_type='registration_outcome' and m.source_id=e.submission_id)))
    returning d.id) select exists(select from changed)
$$;
revoke all on function public.finish_registration_outcome_delivery(uuid,text,text,uuid) from public,anon,authenticated;
grant execute on function public.finish_registration_outcome_delivery(uuid,text,text,uuid) to service_role;

-- Recording the Communications message is the durable boundary before provider I/O.
-- A worker holding an expired or superseded claim cannot cross that boundary.
create function public.finish_leased_registration_outcome(
    p_delivery uuid,p_claimed_at timestamptz,p_status text,p_detail text default null,p_message uuid default null
) returns boolean language plpgsql security definer set search_path='' as $$
begin
    perform 1 from public.club_registration_outcome_deliveries
    where id=p_delivery and status='claimed' and claimed_at=p_claimed_at
        and claimed_at>clock_timestamp()-interval '15 minutes'
    for update;
    if not found then return false; end if;
    if p_status='recorded' and not public.validate_registration_outcome_delivery(p_delivery) then
        return false;
    end if;
    return public.finish_registration_outcome_delivery(p_delivery,p_status,p_detail,p_message);
end;
$$;
revoke all on function public.finish_leased_registration_outcome(uuid,timestamptz,text,text,uuid) from public,anon,authenticated;
grant execute on function public.finish_leased_registration_outcome(uuid,timestamptz,text,text,uuid) to service_role;

create function public.reconcile_registration_outcome_claims(p_channel text)
returns integer language plpgsql security definer set search_path='' as $$
declare reconciled integer;
begin
    with candidates as (
        select d.id,d.status from public.club_registration_outcome_deliveries d
        where d.channel=p_channel and d.claimed_at<=clock_timestamp()-interval '15 minutes'
          and (d.status='claimed' or (d.status='recorded' and d.detail is null
            and not exists(select from public.communication_deliveries c where c.message_id=d.message_id
                and c.channel=d.channel and c.status<>'queued')))
        order by d.claimed_at,d.id limit 100 for update of d skip locked
    ), changes as (
        update public.club_registration_outcome_deliveries d
        set status=case when c.status='claimed' then 'blocked' else d.status end,
            detail=case when c.status='claimed' then 'Worker interrupted before provider dispatch. Staff may requeue.'
                else 'Provider acceptance could not be confirmed. Review provider history before taking action.' end,
            attempt_history=d.attempt_history||jsonb_build_array(jsonb_build_object(
                'at',clock_timestamp(),'status',case when c.status='claimed' then 'stale_pre_dispatch' else 'stale_provider_unconfirmed' end))
        from candidates c where c.id=d.id returning d.id
    ) select count(*) into reconciled from changes;
    return reconciled;
end;
$$;
revoke all on function public.reconcile_registration_outcome_claims(text) from public,anon,authenticated;
grant execute on function public.reconcile_registration_outcome_claims(text) to service_role;

create function public.retry_blocked_registration_outcome(p_org uuid,p_delivery uuid)
returns boolean language sql security definer set search_path='' as $$
    with armed as (
        update public.club_registration_outcome_deliveries d
        set status='retry_ready',attempt_history=d.attempt_history||jsonb_build_array(jsonb_build_object(
            'at',clock_timestamp(),'status','retry_ready','actor',auth.uid()))
        from public.club_registration_outcome_events e, public.club_registration_submissions r,public.club_registration_links l
        where d.id=p_delivery and d.status='blocked' and d.message_id is null and e.id=d.event_id and e.organisation_id=p_org
          and r.id=e.submission_id and l.id=r.link_id and l.organisation_id=p_org
          and public.club_registration_pilot_enabled(p_org) and public.has_customer_communications_membership(p_org,true)
          and public.calendar_can_manage(p_org,l.team_id) and e.occurred_at>now()-interval '7 days'
        returning d.id
    ) select exists(select from armed)
$$;
revoke all on function public.retry_blocked_registration_outcome(uuid,uuid) from public,anon,service_role;
grant execute on function public.retry_blocked_registration_outcome(uuid,uuid) to authenticated;

create function public.prepare_registration_outcome_correction(p_delivery uuid,p_hash text)
returns uuid language plpgsql security definer set search_path='' as $$
declare event public.club_registration_outcome_events; actor uuid; issued record;
    initial_sub text:=current_setting('request.jwt.claim.sub',true);
    initial_claims text:=current_setting('request.jwt.claims',true);
begin
    if p_hash is null or p_hash !~ '^[0-9a-f]{64}$' then return null; end if;
    select e.* into event from public.club_registration_outcome_deliveries d
    join public.club_registration_outcome_events e on e.id=d.event_id
    where d.id=p_delivery and d.status='claimed' and e.outcome='correction_requested'
      and public.validate_registration_outcome_delivery(d.id) for update of e;
    if not found then return null; end if;
    if event.correction_link_id is not null then
        return (select id from public.club_registration_links where id=event.correction_link_id
            and token_hash=decode(p_hash,'hex') and revoked_at is null and used_at is null and expires_at>now());
    end if;
    select reviewed_by into actor from public.club_registration_submissions where id=event.submission_id
        and review_state='correction_requested' and member_id is null for update;
    if actor is null or exists(select from public.club_registration_links
        where corrects_submission_id=event.submission_id and revoked_at is null and (used_at is not null or expires_at>now())) then
        return null;
    end if;
    -- Reuse the existing issuer and its permission checks under the recorded staff decision.
    perform set_config('request.jwt.claim.sub',actor::text,true);
    perform set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',actor)::text,true);
    select * into strict issued from public.issue_club_registration_correction(event.organisation_id,event.submission_id);
    perform set_config('request.jwt.claim.sub',coalesce(initial_sub,''),true);
    perform set_config('request.jwt.claims',coalesce(initial_claims,''),true);
    update public.club_registration_links set token_hash=decode(p_hash,'hex') where id=issued.link_id;
    update public.club_registration_outcome_events set correction_link_id=issued.link_id where id=event.id;
    return issued.link_id;
end;
$$;
revoke all on function public.prepare_registration_outcome_correction(uuid,text) from public,anon,authenticated;
grant execute on function public.prepare_registration_outcome_correction(uuid,text) to service_role;


create function public.list_registration_outcome_deliveries(p_org uuid,p_submission uuid,p_member uuid default null)
returns table(id uuid,outcome text,channel text,status text,detail text,created_at timestamptz)
language sql stable security definer set search_path='' as $$
    select d.id,e.outcome,d.channel,
        case when d.status='recorded' and (c.status is null or c.status='queued') and (d.detail is not null or c.error_code='registration_outcome_unconfirmed') then 'unconfirmed'
             when d.status='recorded' then coalesce(c.status,'queued')
             when d.status='claimed' and d.claimed_at<now()-interval '15 minutes' then 'unconfirmed'
             when d.status='retry_ready' then 'queued'
             else d.status end,
        coalesce(c.error_message,case when c.status is null or c.status='queued' then d.detail end),e.occurred_at
    from public.club_registration_outcome_events e
    join public.club_registration_submissions r on r.id=e.submission_id
    join public.club_registration_links l on l.id=r.link_id and l.organisation_id=p_org
    join public.club_registration_outcome_deliveries d on d.event_id=e.id
    left join public.communication_deliveries c on c.message_id=d.message_id and c.organisation_id=p_org and c.channel=d.channel
    where e.organisation_id=p_org and (r.id=p_submission or r.member_id=p_member)
      and public.club_registration_pilot_enabled(p_org) and public.has_customer_communications_membership(p_org,true)
      and public.calendar_can_manage(p_org,l.team_id)
    union all
    select e.id,e.outcome,ch.channel,
        case when (ch.channel='email' and not r.email_consent) or (ch.channel='whatsapp' and not r.whatsapp_consent)
            then 'permission_required'
            when not exists(select from public.registration_outcome_destinations(e.id,ch.channel)) then 'recipient_review_required'
            when not coalesce(case ch.channel when 'email' then cfg.email_enabled else cfg.whatsapp_enabled end,false)
            then 'provider_not_configured' else 'pending' end,
        case when e.occurred_at<=now()-interval '7 days' then 'The automatic dispatch window has expired.' end,
        e.occurred_at
    from public.club_registration_outcome_events e
    join public.club_registration_submissions r on r.id=e.submission_id
    join public.club_registration_links l on l.id=r.link_id and l.organisation_id=p_org
    left join public.communication_settings cfg on cfg.organisation_id=e.organisation_id
    cross join (values ('email'),('whatsapp')) ch(channel)
    where e.organisation_id=p_org and (r.id=p_submission or r.member_id=p_member)
      and public.club_registration_pilot_enabled(p_org) and public.has_customer_communications_membership(p_org,true)
      and public.calendar_can_manage(p_org,l.team_id)
      and (r.preferred_channel in ('none',ch.channel) or e.outcome='enrolled')
      and not exists(select from public.club_registration_outcome_deliveries d where d.event_id=e.id and d.channel=ch.channel)
    order by 6 desc;
$$;
revoke all on function public.list_registration_outcome_deliveries(uuid,uuid,uuid) from public,anon,service_role;
grant execute on function public.list_registration_outcome_deliveries(uuid,uuid,uuid) to authenticated;

commit;
