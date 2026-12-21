begin;

create table public.club_calendar_email_invitation_requests (
    event_id uuid not null,
    squad_member_id uuid not null,
    contact_id uuid not null references public.communication_contacts(id) on delete cascade,
    requested_by uuid not null,
    requested_at timestamptz not null default clock_timestamp(),
    claimed_at timestamptz,
    primary key(event_id, squad_member_id, contact_id),
    foreign key(event_id,squad_member_id) references public.club_calendar_event_participants(event_id,squad_member_id) on delete cascade
);
alter table public.club_calendar_email_invitation_requests enable row level security;
revoke all on public.club_calendar_email_invitation_requests from public,anon,authenticated,service_role;

create function public.queue_calendar_roster_email(p_event uuid,p_participants uuid[],p_confirmed boolean)
returns integer language plpgsql security definer set search_path='' as $$
declare e public.club_calendar_events; queued integer;
begin
    select * into e from public.club_calendar_events where id=p_event;
    if auth.uid() is null or e.id is null
       or not coalesce(public.calendar_can_manage(e.organisation_id,e.team_id),false) then
        raise exception 'Calendar access required.' using errcode='42501';
    end if;
    if p_confirmed is distinct from true then
        raise exception 'Confirm the email invitation before queueing.' using errcode='22023';
    end if;
    if p_participants is null or cardinality(p_participants) not between 1 and 500 or exists (
        select from unnest(p_participants) chosen(id)
        where not exists(select from public.club_calendar_event_participants ep
                         where ep.event_id=p_event and ep.squad_member_id=chosen.id)
    ) then
        raise exception 'Choose participants from the saved event roster.' using errcode='22023';
    end if;
    if e.status<>'scheduled' or e.starts_at-make_interval(mins=>e.rsvp_cutoff_minutes)<=clock_timestamp() then
        return 0;
    end if;

    insert into public.club_calendar_email_invitation_requests(event_id,squad_member_id,contact_id,requested_by)
    select ep.event_id,ep.squad_member_id,c.id,auth.uid()
    from public.club_calendar_event_participants ep
    join public.club_squad_members sm on sm.id=ep.squad_member_id and sm.active
      and sm.organisation_id=e.organisation_id and sm.team_id=e.team_id and sm.season_id=e.season_id
    join public.club_players p on p.id=sm.player_id and p.organisation_id=e.organisation_id and p.active
    join public.club_calendar_guardians g on g.player_id=p.id and g.revoked_at is null
    join public.communication_contacts c on c.id=g.contact_id and c.subject_type='guardian'
      and c.organisation_id=e.organisation_id and c.team_id=e.team_id and c.active
      and c.operational_email_enabled and c.email=g.email
    where ep.event_id=p_event and ep.squad_member_id=any(p_participants)
      and p.squad_age_classification is distinct from 'adult'
      and exists(select from public.calendar_guardian_targets(p_event,c.id,'email') t where t.squad_member_id=ep.squad_member_id)
      and not exists(select from public.club_calendar_current_rsvps r where r.event_id=p_event and r.squad_member_id=ep.squad_member_id)
      and not exists(select from public.club_calendar_reminders r where r.event_id=p_event and r.squad_member_id=ep.squad_member_id
                     and r.contact_id=c.id and r.channel='email')
    on conflict do nothing;
    get diagnostics queued=row_count;
    return queued;
end;
$$;
revoke all on function public.queue_calendar_roster_email(uuid,uuid[],boolean) from public,anon,service_role;
grant execute on function public.queue_calendar_roster_email(uuid,uuid[],boolean) to authenticated;

create function public.claim_calendar_roster_email(p_limit integer default 25)
returns table(job_id uuid,token text) language plpgsql security definer set search_path='' as $$
declare item record; fresh_token text; invitation_id uuid;
begin
    for item in
        select q.event_id,q.squad_member_id,q.contact_id
        from public.club_calendar_email_invitation_requests q
        join public.club_calendar_events e on e.id=q.event_id
        join public.club_squad_members sm on sm.id=q.squad_member_id and sm.active
          and sm.organisation_id=e.organisation_id and sm.team_id=e.team_id and sm.season_id=e.season_id
        join public.club_players p on p.id=sm.player_id and p.organisation_id=e.organisation_id
          and p.active and p.squad_age_classification is distinct from 'adult'
        where q.claimed_at is null and e.status='scheduled'
          and e.starts_at-make_interval(mins=>e.rsvp_cutoff_minutes)>clock_timestamp()
          and not exists(select from public.club_calendar_current_rsvps r where r.event_id=q.event_id and r.squad_member_id=q.squad_member_id)
          and exists(select from public.calendar_guardian_targets(e.id,q.contact_id,'email') g where g.squad_member_id=q.squad_member_id)
        order by q.requested_at,q.event_id,q.squad_member_id,q.contact_id
        limit least(greatest(coalesce(p_limit,25),1),50) for update of q skip locked
    loop
        fresh_token := encode(extensions.gen_random_bytes(32),'hex');
        invitation_id := null;
        insert into public.club_calendar_reminders(event_id,squad_member_id,contact_id,channel,token_hash)
        values(item.event_id,item.squad_member_id,item.contact_id,'email',encode(extensions.digest(fresh_token,'sha256'),'hex'))
        on conflict do nothing returning id into invitation_id;
        update public.club_calendar_email_invitation_requests q set claimed_at=clock_timestamp()
        where q.event_id=item.event_id and q.squad_member_id=item.squad_member_id and q.contact_id=item.contact_id;
        if invitation_id is not null then job_id:=invitation_id; token:=fresh_token; return next; end if;
    end loop;
end;
$$;
revoke all on function public.claim_calendar_roster_email(integer) from public,anon,authenticated;
grant execute on function public.claim_calendar_roster_email(integer) to service_role;

commit;
