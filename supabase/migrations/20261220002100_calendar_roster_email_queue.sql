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

    -- Materialise an adult delivery contact only for an explicitly consented email.
    -- Never overwrite an existing contact or restore a delivery opt-out.
    perform pg_advisory_xact_lock(hashtextextended('calendar-adult-contact:' || e.organisation_id::text,0));
    insert into public.communication_contacts(organisation_id,team_id,subject_type,subject_id,display_name,email,
        operational_email_enabled,operational_whatsapp_enabled,operational_sms_enabled)
    select e.organisation_id,e.team_id,'player',p.id,concat_ws(' ',p.first_name,p.last_name),lower(btrim(p.email)),
        true,false,false
    from public.club_calendar_event_participants ep
    join public.club_squad_members sm on sm.id=ep.squad_member_id and sm.active and sm.registration_status<>'inactive'
       and sm.organisation_id=e.organisation_id and sm.team_id=e.team_id and sm.season_id=e.season_id
    join public.club_players p on p.id=sm.player_id and p.organisation_id=e.organisation_id and p.active
    join public.teams t on t.id=e.team_id and t.organisation_id=e.organisation_id
    where ep.event_id=e.id and ep.squad_member_id=any(p_participants)
      and p.squad_age_classification='adult' and p.squad_email_consent and nullif(btrim(p.email),'') is not null
      and not (lower(btrim(coalesce(t.age_group,''))) ~ '^(u|under[ -]*)(0?[1-9]|1[0-8])([^0-9]|$)')
      and not exists(select from public.club_calendar_current_rsvps r where r.event_id=e.id and r.squad_member_id=ep.squad_member_id)
      and not exists(select from public.communication_contacts c where c.organisation_id=e.organisation_id
        and c.team_id=e.team_id and c.subject_type='player' and c.subject_id=p.id);

    insert into public.club_calendar_email_invitation_requests(event_id,squad_member_id,contact_id,requested_by)
    select ep.event_id,ep.squad_member_id,c.id,auth.uid()
    from public.club_calendar_event_participants ep
    join public.club_squad_members sm on sm.id=ep.squad_member_id and sm.active
      and sm.organisation_id=e.organisation_id and sm.team_id=e.team_id and sm.season_id=e.season_id
    join public.club_players p on p.id=sm.player_id and p.organisation_id=e.organisation_id and p.active
    join public.communication_contacts c on c.organisation_id=e.organisation_id and c.team_id=e.team_id
      and c.active and c.operational_email_enabled and c.email is not null
      and ((p.squad_age_classification='adult' and c.subject_type='player' and c.subject_id=p.id)
        or (p.squad_age_classification is distinct from 'adult' and c.subject_type='guardian'))
    where ep.event_id=p_event and ep.squad_member_id=any(p_participants)
      and exists(select from public.calendar_invitation_targets(p_event,c.id,'email') t where t.squad_member_id=ep.squad_member_id)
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
          and p.active
        where q.claimed_at is null and e.status='scheduled'
          and e.starts_at-make_interval(mins=>e.rsvp_cutoff_minutes)>clock_timestamp()
          and not exists(select from public.club_calendar_current_rsvps r where r.event_id=q.event_id and r.squad_member_id=q.squad_member_id)
          and exists(select from public.calendar_invitation_targets(e.id,q.contact_id,'email') g where g.squad_member_id=q.squad_member_id)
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

create function public.preview_calendar_roster_email(p_event uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare e public.club_calendar_events; result jsonb;
begin
 select * into e from public.club_calendar_events where id=p_event;
 if auth.uid() is null or e.id is null
    or not coalesce(public.calendar_can_manage(e.organisation_id,e.team_id),false) then
   raise exception 'Calendar access required.' using errcode='42501';
 end if;
 select coalesce(jsonb_agg(item || jsonb_build_object('status',
    case when e.status<>'scheduled' or e.starts_at-make_interval(mins=>e.rsvp_cutoff_minutes)<=now() then 'closed'
         when exists(select from public.club_calendar_current_rsvps r where r.event_id=e.id and r.squad_member_id=(item->>'id')::uuid) then 'responded'
         when exists(select from public.club_calendar_email_invitation_requests q where q.event_id=e.id and q.squad_member_id=(item->>'id')::uuid)
           or exists(select from public.club_calendar_reminders r where r.event_id=e.id and r.squad_member_id=(item->>'id')::uuid and r.channel='email')
           then 'already_queued_or_invited'
         when (item->>'emailRecipients')::integer=0 then 'no_eligible_email'
         when item->>'recipientType'='player' and exists (
             select from public.club_squad_members sm
             join public.club_players player on player.id=sm.player_id and player.organisation_id=e.organisation_id
             join public.communication_contacts c on c.organisation_id=e.organisation_id and c.team_id=e.team_id
               and c.subject_type='player' and c.subject_id=player.id
             where sm.id=(item->>'id')::uuid
               and (not c.active or not c.operational_email_enabled or lower(btrim(c.email)) is distinct from lower(btrim(player.email)))
         ) then 'no_eligible_email'
         else 'eligible' end)), '[]'::jsonb) into result
 from jsonb_array_elements(public.calendar_event_participants(p_event,null)) as preview(item)
 where (item->>'selected')::boolean;
 return result;
end;
$$;
revoke all on function public.preview_calendar_roster_email(uuid) from public,anon,service_role;
grant execute on function public.preview_calendar_roster_email(uuid) to authenticated;

create function public.calendar_roster_email_still_eligible(p_invitation uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select exists (
    select from public.club_calendar_reminders r
    join public.club_calendar_events e on e.id=r.event_id
    join public.club_calendar_event_participants ep on ep.event_id=r.event_id and ep.squad_member_id=r.squad_member_id
    where r.id=p_invitation and r.channel='email' and r.status='processing'
      and e.status='scheduled' and e.starts_at-make_interval(mins=>e.rsvp_cutoff_minutes)>now()
      and not exists(select from public.club_calendar_current_rsvps current_rsvp where current_rsvp.event_id=r.event_id and current_rsvp.squad_member_id=r.squad_member_id)
      and exists(select from public.calendar_invitation_targets(e.id,r.contact_id,'email') target where target.squad_member_id=r.squad_member_id)
 );
$$;
revoke all on function public.calendar_roster_email_still_eligible(uuid) from public,anon,authenticated;
grant execute on function public.calendar_roster_email_still_eligible(uuid) to service_role;

commit;
