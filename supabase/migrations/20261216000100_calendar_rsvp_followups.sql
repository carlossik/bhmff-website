begin;

create table public.club_calendar_rsvp_followups (
    id uuid primary key default gen_random_uuid(),
    event_id uuid not null references public.club_calendar_events(id) on delete cascade,
    invitation_id uuid not null references public.club_calendar_reminders(id) on delete cascade,
    recipient_key uuid not null,
    requested_by uuid not null,
    requested_at timestamptz not null default now(),
    status text not null default 'queued' check (status in ('queued','processing','accepted','dry_run','failed','skipped')),
    provider_message_id text,
    unique(event_id, recipient_key)
);
alter table public.club_calendar_rsvp_followups enable row level security;
revoke all on public.club_calendar_rsvp_followups from public, anon, authenticated;
grant select, update on public.club_calendar_rsvp_followups to service_role;

create function public.calendar_followup_eligible(p_invitation uuid)
returns boolean language sql stable security definer set search_path='' as $$
    select exists (
        select 1 from public.club_calendar_reminders r
        join public.club_calendar_events e on e.id=r.event_id
        join public.organisations o on o.id=e.organisation_id
        where r.id=p_invitation and r.channel='email' and r.status='accepted'
          and r.response is null and e.status='scheduled' and e.starts_at>now()
          and o.status='active' and o.subscription_status in ('active','trial','past_due')
          and 'Calendar'=any(o.enabled_modules)
          and (o.subscription_status<>'trial' or o.trial_end>now())
          and (o.pilot_expires_at is null or o.pilot_expires_at>now() or o.subscription_status='active')
          and exists (select 1 from public.calendar_guardian_targets(e.id,r.contact_id,'email') t
                      where t.squad_member_id is not distinct from r.squad_member_id)
          and not exists (
              select 1 from public.club_calendar_reminders other
              where other.event_id=r.event_id and other.response is not null
                and (other.squad_member_id=r.squad_member_id or
                    (r.squad_member_id is null and other.squad_member_id is null and other.contact_id=r.contact_id))
          )
    );
$$;
revoke all on function public.calendar_followup_eligible(uuid) from public, anon, authenticated;
grant execute on function public.calendar_followup_eligible(uuid) to service_role;

create function public.queue_calendar_rsvp_followups(p_event uuid)
returns integer language plpgsql security definer set search_path='' as $$
declare session_row public.club_calendar_events; queued integer;
begin
    select * into session_row from public.club_calendar_events where id=p_event;
    if auth.uid() is null or session_row.id is null or
        not coalesce(public.calendar_can_manage(session_row.organisation_id,session_row.team_id), false) then
        raise exception 'Calendar access required.' using errcode='42501';
    end if;
    insert into public.club_calendar_rsvp_followups(event_id,invitation_id,recipient_key,requested_by)
    select distinct on (coalesce(r.squad_member_id,r.contact_id))
        p_event,r.id,coalesce(r.squad_member_id,r.contact_id),auth.uid()
    from public.club_calendar_reminders r
    where r.event_id=p_event and public.calendar_followup_eligible(r.id)
    order by coalesce(r.squad_member_id,r.contact_id),r.id
    on conflict(event_id,recipient_key) do nothing;
    get diagnostics queued = row_count;
    return queued;
end $$;
revoke all on function public.queue_calendar_rsvp_followups(uuid) from public, anon;
grant execute on function public.queue_calendar_rsvp_followups(uuid) to authenticated;

create function public.claim_calendar_rsvp_followups(p_limit integer default 25)
returns table(followup_id uuid,job_id uuid) language sql security definer set search_path='' as $$
    with next as (
        select q.id from public.club_calendar_rsvp_followups q
        where q.status='queued' order by q.requested_at,q.id limit least(greatest(p_limit,1),50)
        for update skip locked
    )
    update public.club_calendar_rsvp_followups q set status='processing'
    from next where q.id=next.id returning q.id,q.invitation_id;
$$;
revoke all on function public.claim_calendar_rsvp_followups(integer) from public, anon, authenticated;
grant execute on function public.claim_calendar_rsvp_followups(integer) to service_role;
commit;
