begin;

set local lock_timeout = '5s';

-- A delivery may retain its tenant-scoped history after deleting the contact.
-- Keep the existing constraint name for PostgREST embedding.
alter table public.communication_contacts
    add constraint communication_contacts_organisation_id_id_key unique (organisation_id,id);
alter table public.communication_recipients
    drop constraint communication_recipients_contact_id_fkey,
    add constraint communication_recipients_contact_id_fkey
        foreign key (organisation_id,contact_id)
        references public.communication_contacts(organisation_id,id) on delete set null (contact_id)
        not valid;
alter table public.communication_recipients validate constraint communication_recipients_contact_id_fkey;

create table public.managed_whatsapp_operations (
    organisation_id uuid not null references public.organisations(id),
    operation_id uuid not null,
    contact_id uuid not null references public.communication_contacts(id),
    fingerprint text not null check (fingerprint ~ '^[a-f0-9]{64}$'),
    created_at timestamptz not null default now(),
    primary key (organisation_id,operation_id)
);
alter table public.managed_whatsapp_operations enable row level security;
revoke all on public.managed_whatsapp_operations from public,anon,authenticated,service_role;

create function public.reserve_managed_whatsapp_operation(
    p_org uuid,p_actor uuid,p_operation uuid,p_contact uuid,p_fingerprint text
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
    prior public.managed_whatsapp_operations;
    delivery record;
begin
    if not exists(select from public.communication_contacts c
        join public.organisations o on o.id=c.organisation_id and o.status='active'
        join public.organisation_memberships m on m.organisation_id=o.id and m.user_id=p_actor and m.active
            and m.role in ('super_admin','competition_manager')
        join public.profiles actor on actor.id=m.user_id and actor.active
        where c.id=p_contact and c.organisation_id=p_org and c.active and c.operational_whatsapp_enabled)
    then return jsonb_build_object('state','denied'); end if;
    insert into public.managed_whatsapp_operations(organisation_id,operation_id,contact_id,fingerprint)
    values(p_org,p_operation,p_contact,p_fingerprint) on conflict do nothing;
    if found then return jsonb_build_object('state','reserved'); end if;

    select * into strict prior from public.managed_whatsapp_operations
    where organisation_id=p_org and operation_id=p_operation;
    if prior.contact_id is distinct from p_contact or prior.fingerprint is distinct from p_fingerprint then
        return jsonb_build_object('state','conflict');
    end if;
    select d.message_id,d.status into delivery
    from public.managed_whatsapp_dispatch_claims c
    join public.communication_deliveries d on d.id=c.delivery_id and d.organisation_id=c.organisation_id
    where c.organisation_id=p_org and c.operation_id=p_operation and c.contact_id=p_contact;
    return jsonb_build_object('state','replay','messageId',delivery.message_id,'deliveryStatus',delivery.status);
end;
$$;
revoke all on function public.reserve_managed_whatsapp_operation(uuid,uuid,uuid,uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.reserve_managed_whatsapp_operation(uuid,uuid,uuid,uuid,text) to service_role;

-- Resolve an active, verified guardian of the affected member, or of an existing
-- player in the application team/season whose guardian was linked by staff review.
-- An unlinked or ambiguous applicant remains on hold on the shared route.
create function public.managed_registration_outcome_contact(p_org uuid,p_delivery uuid,p_destination text)
returns table(contact_id uuid, player_id uuid, team_id uuid)
language sql stable security definer set search_path='' as $$
    with eligible as (
        select distinct c.id as contact_id, sm.player_id, sm.team_id
        from public.club_registration_outcome_deliveries d
        join public.club_registration_outcome_events e on e.id=d.event_id and e.organisation_id=p_org
        join public.club_registration_submissions r on r.id=e.submission_id
        join public.club_registration_links l on l.id=r.link_id and l.organisation_id=p_org
        join public.club_squad_members sm on sm.organisation_id=p_org and sm.active
            and sm.team_id=l.team_id and sm.season_id=l.season_id
        join public.club_players p on p.id=sm.player_id and p.organisation_id=p_org and p.active
        join public.club_calendar_guardians g on g.player_id=p.id and g.revoked_at is null
            and g.verified_by is not null and g.verified_at is not null and g.whatsapp_phone=p_destination
        join public.communication_contacts c on c.id=g.contact_id and c.organisation_id=p_org
            and c.active and c.subject_type='guardian' and c.operational_whatsapp_enabled
            and coalesce(c.whatsapp_e164,c.phone_e164)=p_destination
        where d.id=p_delivery and d.channel='whatsapp' and d.destination=p_destination
            and d.status in ('claimed','recorded')
            and (r.member_id=sm.id or (r.member_id is null and exists (
                select from public.club_registration_manual_reviews review
                where review.submission_id=r.id and review.organisation_id=p_org
                  and review.guardian_contact_id=c.id and review.resolution in ('retain','update')
            )))
            and exists(select from public.registration_outcome_destinations(e.id,'whatsapp') a
                where a.destination=p_destination)
    )
    select * from eligible where (select count(*) from eligible)=1
$$;

create function public.verify_managed_whatsapp_registration_claim()
returns trigger language plpgsql security definer set search_path='' as $$
declare
    message public.communication_messages;
begin
    select m.* into strict message from public.communication_deliveries d
    join public.communication_messages m on m.id=d.message_id and m.organisation_id=d.organisation_id
    where d.id=new.delivery_id and d.organisation_id=new.organisation_id;
    if message.source_type is distinct from 'registration_outcome' then return new; end if;
    if not exists(
        select from public.club_registration_outcome_deliveries d
        join public.club_registration_outcome_events e on e.id=d.event_id and e.organisation_id=new.organisation_id
            and e.submission_id=message.source_id
        join public.communication_deliveries outbound on outbound.id=new.delivery_id
        join public.communication_recipients r on r.id=outbound.recipient_id and r.message_id=message.id
            and r.organisation_id=new.organisation_id
        cross join lateral public.managed_registration_outcome_contact(new.organisation_id,d.id,d.destination) eligible
        where d.id=new.operation_id and d.status='recorded' and d.message_id=message.id and d.channel='whatsapp'
          and coalesce(r.whatsapp_e164,r.phone_e164)=d.destination and eligible.contact_id=new.contact_id
          and eligible.player_id=r.player_id and eligible.team_id=r.team_id
    ) then raise exception 'Registration WhatsApp permission changed' using errcode='42501'; end if;
    return new;
end;
$$;
create trigger managed_whatsapp_registration_eligibility
before insert on public.managed_whatsapp_dispatch_claims
for each row execute function public.verify_managed_whatsapp_registration_claim();

revoke all on function public.managed_registration_outcome_contact(uuid,uuid,text),
    public.verify_managed_whatsapp_registration_claim() from public,anon,authenticated,service_role;
grant execute on function public.managed_registration_outcome_contact(uuid,uuid,text) to service_role;

-- A shared worker may use an existing private correction capability only.
-- Randomly issued links cannot be reconstructed from their stored hashes.
create function public.managed_registration_correction_link(p_org uuid,p_delivery uuid,p_hash text)
returns uuid language sql stable security definer set search_path='' as $$
    select l.id
    from public.club_registration_outcome_deliveries d
    join public.club_registration_outcome_events e on e.id=d.event_id and e.organisation_id=p_org
    join public.club_registration_links l on l.id=e.correction_link_id and l.organisation_id=p_org
        and l.corrects_submission_id=e.submission_id
    join public.club_registration_private_corrections c on c.link_id=l.id and c.submission_id=e.submission_id
    where d.id=p_delivery and d.channel='whatsapp' and d.status='claimed' and e.outcome='correction_requested'
      and c.submitted_at is null and l.revoked_at is null and l.used_at is null and l.expires_at>now()
      and encode(l.token_hash,'hex')=p_hash and public.validate_registration_outcome_delivery(d.id)
$$;
revoke all on function public.managed_registration_correction_link(uuid,uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.managed_registration_correction_link(uuid,uuid,text) to service_role;
commit;
