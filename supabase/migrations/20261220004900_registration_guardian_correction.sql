begin;
create table public.club_registration_guardian_corrections (
    id bigint generated always as identity primary key,
    organisation_id uuid not null references public.organisations(id),
    member_id uuid not null references public.club_squad_members(id),
    previous_guardian uuid not null references public.communication_contacts(id),
    replacement_guardian uuid not null references public.communication_contacts(id),
    actor_id uuid not null,
    reason text not null,
    changed_at timestamptz not null default now()
);
alter table public.club_registration_guardian_corrections enable row level security;
revoke all on public.club_registration_guardian_corrections from public,anon,authenticated,service_role;

create function public.get_staff_registration_guardian_association(p_org uuid,p_member uuid)
returns table(contact_id uuid,guardian_name text,submitted_name text,submission_id uuid)
language sql stable security definer set search_path='' as $$
    select c.id,c.display_name,r.guardian_name,r.id
    from public.club_squad_members sm
    join public.club_registration_submissions r on r.member_id=sm.id and r.public_intake_details is not null
    join public.club_calendar_guardians g on g.player_id=sm.player_id and g.revoked_at is null
    join public.communication_contacts c on c.id=g.contact_id and c.organisation_id=p_org and c.active
    where sm.id=p_member and sm.organisation_id=p_org and sm.active and public.club_registration_pilot_enabled(p_org)
      and public.calendar_can_manage(p_org,sm.team_id)
      and exists(select from public.organisation_memberships m join public.profiles p on p.id=m.user_id and p.active
        where m.organisation_id=p_org and m.user_id=auth.uid() and m.active and m.role='super_admin')
    order by g.primary_designated_at desc nulls last,g.contact_id
$$;
revoke all on function public.get_staff_registration_guardian_association(uuid,uuid) from public,anon,service_role;
grant execute on function public.get_staff_registration_guardian_association(uuid,uuid) to authenticated;

create function public.correct_registered_guardian(p_org uuid,p_member uuid,p_previous uuid,p_next uuid,p_reason text,p_confirmed boolean)
returns uuid language plpgsql security definer set search_path='' as $$
declare
    current_link record;
    sm public.club_squad_members;
    r public.club_registration_submissions;
    next_id uuid;
    primary_at timestamptz;
begin
    if p_confirmed is distinct from true or coalesce(length(btrim(p_reason)),0) not between 1 and 500 then
        raise exception 'Confirm guardian authority and record the reason for changing this player’s relationship.' using errcode='22023';
    end if;
    select * into current_link from public.get_staff_registration_guardian_association(p_org,p_member)
    where contact_id=p_previous;
    if not found then raise exception 'This active guardian relationship is unavailable.' using errcode='42501'; end if;
    select * into strict sm from public.club_squad_members where id=p_member and organisation_id=p_org for update;
    select * into strict r from public.club_registration_submissions where id=current_link.submission_id and member_id=p_member;
    perform pg_advisory_xact_lock(hashtextextended('squad-guardian:'||p_org::text,0));
    perform 1 from public.club_registration_confirmation_outbox where submission_id=r.id for update;
    if exists(select from public.club_registration_confirmation_outbox
        where submission_id=r.id and status in ('sending','unconfirmed')) then
        raise exception 'Resolve the outstanding notification outcome before changing the guardian.' using errcode='22023';
    end if;
    select g.primary_designated_at into primary_at from public.club_calendar_guardians g
    where g.player_id=sm.player_id and g.contact_id=p_previous and g.revoked_at is null for update;
    if not found then raise exception 'The guardian relationship changed. Refresh the profile.' using errcode='22023'; end if;
    if p_next is not null then
        select c.id into next_id from public.communication_contacts c
        where c.id=p_next and c.id<>p_previous and c.organisation_id=p_org and c.subject_type='guardian' and c.active for update;
        if not found then raise exception 'Choose another active guardian from this club.' using errcode='22023'; end if;
    else
        insert into public.communication_contacts(organisation_id,team_id,subject_type,display_name,relationship_label,
            email,phone_e164,whatsapp_e164,operational_email_enabled,operational_whatsapp_enabled,operational_sms_enabled,squad_contact_preference)
        values(p_org,sm.team_id,'guardian',r.guardian_name,r.relationship_type,r.applicant_email,
            nullif(r.guardian_mobile,''),r.alternative_whatsapp,false,false,false,
            case when r.preferred_channel='telephone' then 'none' else r.preferred_channel end)
        returning id into next_id;
    end if;
    update public.club_calendar_guardians set revoked_at=clock_timestamp(),primary_designated_at=null
    where contact_id=p_previous and player_id=sm.player_id;
    insert into public.club_calendar_guardians(contact_id,player_id,verified_by,squad_relationship_type,staff_reviewed_registration,primary_designated_at)
    values(next_id,sm.player_id,auth.uid(),r.relationship_type,true,primary_at)
    on conflict(contact_id,player_id) do update set revoked_at=null,
        primary_designated_at=coalesce(excluded.primary_designated_at,public.club_calendar_guardians.primary_designated_at),
        email=case when public.club_calendar_guardians.revoked_at is null then public.club_calendar_guardians.email end,
        whatsapp_phone=case when public.club_calendar_guardians.revoked_at is null then public.club_calendar_guardians.whatsapp_phone end,
        verified_by=auth.uid(),verified_at=clock_timestamp(),staff_reviewed_registration=true;
    insert into public.club_registration_guardian_corrections(organisation_id,member_id,previous_guardian,replacement_guardian,actor_id,reason)
    values(p_org,p_member,p_previous,next_id,auth.uid(),btrim(p_reason));
    update public.club_registration_confirmation_outbox set status='unavailable',detail='Guardian changed. Confirm the intended recipient before any new notification.'
    where submission_id=r.id and status in ('queued','failed','unavailable');
    return next_id;
end;
$$;
revoke all on function public.correct_registered_guardian(uuid,uuid,uuid,uuid,text,boolean) from public,anon,service_role;
grant execute on function public.correct_registered_guardian(uuid,uuid,uuid,uuid,text,boolean) to authenticated;
commit;
