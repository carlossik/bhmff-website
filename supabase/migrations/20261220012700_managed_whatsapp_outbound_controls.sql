begin;

alter table public.managed_whatsapp_inbound_bindings
    add column outbound_active boolean not null default false;
grant select (outbound_active) on public.managed_whatsapp_inbound_bindings to service_role;

create table public.managed_whatsapp_template_authorisations (
    organisation_id uuid not null,
    waba_id text not null,
    phone_number_id text not null,
    template_id uuid not null references public.whatsapp_workspace_templates(id),
    template_revision integer not null check (template_revision > 0),
    approved_by uuid not null,
    approved_at timestamptz not null default now(),
    revoked_at timestamptz,
    primary key (organisation_id,waba_id,phone_number_id,template_id),
    foreign key (phone_number_id,waba_id,organisation_id)
      references public.managed_whatsapp_inbound_bindings(phone_number_id,waba_id,organisation_id)
);

create table public.managed_whatsapp_recipient_permissions (
    organisation_id uuid not null,
    waba_id text not null,
    phone_number_id text not null,
    contact_id uuid not null references public.communication_contacts(id),
    recipient text not null check (recipient ~ '^\+[1-9][0-9]{7,14}$'),
    consent_at timestamptz not null,
    evidence_reference uuid not null,
    recorded_by uuid not null,
    revoked_at timestamptz,
    primary key (organisation_id,waba_id,phone_number_id,contact_id),
    foreign key (phone_number_id,waba_id,organisation_id)
      references public.managed_whatsapp_inbound_bindings(phone_number_id,waba_id,organisation_id)
);

create table public.managed_whatsapp_stop_events (
    phone_number_id text not null,
    provider_id text not null check (length(provider_id) between 1 and 512),
    waba_id text not null,
    recipient text not null,
    received_at timestamptz not null,
    primary key (phone_number_id,provider_id)
);
create index managed_whatsapp_stop_recipient
    on public.managed_whatsapp_stop_events(phone_number_id,recipient,received_at desc);

create table public.managed_whatsapp_dispatch_claims (
    organisation_id uuid not null references public.organisations(id),
    operation_id uuid not null,
    contact_id uuid not null references public.communication_contacts(id),
    delivery_id uuid not null unique references public.communication_deliveries(id),
    template_id uuid not null references public.whatsapp_workspace_templates(id),
    template_revision integer not null,
    actor_id uuid not null,
    claimed_at timestamptz not null default now(),
    primary key (organisation_id,operation_id,contact_id)
);

alter table public.managed_whatsapp_template_authorisations enable row level security;
alter table public.managed_whatsapp_recipient_permissions enable row level security;
alter table public.managed_whatsapp_stop_events enable row level security;
alter table public.managed_whatsapp_dispatch_claims enable row level security;
revoke all on public.managed_whatsapp_template_authorisations, public.managed_whatsapp_recipient_permissions,
    public.managed_whatsapp_stop_events, public.managed_whatsapp_dispatch_claims from public, anon, authenticated, service_role;
grant select on public.managed_whatsapp_template_authorisations to service_role;

create function public.record_managed_whatsapp_stop(
    p_waba text,p_phone text,p_event text,p_recipient text,p_provider_at timestamptz
) returns boolean language plpgsql security definer set search_path='' as $$
begin
    if not coalesce(length(p_event) between 1 and 512 and p_recipient ~ '^\+[1-9][0-9]{7,14}$',false)
       or not exists(select from public.managed_whatsapp_inbound_bindings b
          where b.waba_id=p_waba and b.phone_number_id=p_phone) then return false; end if;
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_phone||':'||p_recipient,127));
    insert into public.managed_whatsapp_stop_events(phone_number_id,provider_id,waba_id,recipient,received_at)
    values(p_phone,p_event,p_waba,p_recipient,least(coalesce(p_provider_at,now()),now())) on conflict do nothing;
    return found;
end;
$$;

create function public.claim_managed_whatsapp_dispatch(
    p_org uuid,p_actor uuid,p_operation uuid,p_delivery uuid,p_contact uuid,
    p_waba text,p_phone text,p_recipient text,p_template uuid,p_revision integer,p_language text
) returns boolean language plpgsql security definer set search_path='' as $$
begin
    if not coalesce(p_recipient ~ '^\+[1-9][0-9]{7,14}$',false) or p_operation is null then return false; end if;
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_phone||':'||p_recipient,127));
    insert into public.managed_whatsapp_dispatch_claims
      (organisation_id,operation_id,contact_id,delivery_id,template_id,template_revision,actor_id)
    select p_org,p_operation,p_contact,d.id,t.id,t.revision,p_actor
    from public.communication_deliveries d
    join public.communication_recipients r on r.id=d.recipient_id and r.organisation_id=d.organisation_id
         and r.message_id=d.message_id and r.contact_id=p_contact
    join public.communication_messages msg on msg.id=d.message_id and msg.organisation_id=d.organisation_id
    join public.organisations o on o.id=d.organisation_id and o.status='active'
    join public.organisation_memberships m on m.organisation_id=o.id and m.user_id=p_actor and m.active
         and m.role in ('super_admin','competition_manager')
    join public.profiles actor on actor.id=m.user_id and actor.active
    join public.managed_whatsapp_inbound_bindings b on b.organisation_id=o.id and b.waba_id=p_waba
         and b.phone_number_id=p_phone and b.outbound_active
    join public.managed_whatsapp_template_authorisations a on a.organisation_id=o.id and a.waba_id=b.waba_id
         and a.phone_number_id=b.phone_number_id and a.template_id=p_template and a.revoked_at is null
    join public.whatsapp_workspace_templates t on t.id=a.template_id and t.organisation_id=o.id and t.waba_id=b.waba_id
         and t.revision=a.template_revision and t.revision=p_revision
    join public.managed_whatsapp_recipient_permissions consent on consent.organisation_id=o.id and consent.waba_id=b.waba_id
         and consent.phone_number_id=b.phone_number_id and consent.contact_id=p_contact and consent.recipient=p_recipient
         and consent.revoked_at is null and consent.consent_at<=now()
    join public.communication_contacts c on c.id=p_contact and c.organisation_id=o.id
         and c.active and c.operational_whatsapp_enabled and coalesce(c.whatsapp_e164,c.phone_e164)=p_recipient
    where d.id=p_delivery and d.organisation_id=p_org and d.status='queued' and d.provider='meta' and d.channel='whatsapp'
      and d.provider_message_id is null and d.whatsapp_phone_number_id=p_phone and d.whatsapp_waba_id=p_waba
      and d.whatsapp_template_name=t.name and d.whatsapp_template_language=p_language and t.locale=p_language
      and (not exists(select from public.organisation_whatsapp_connections x where x.phone_number_id=p_phone))
      and (not exists(select from public.managed_whatsapp_inbound_bindings x where x.phone_number_id=p_phone and x.waba_id<>p_waba))
      and coalesce(r.whatsapp_e164,r.phone_e164)=p_recipient
      and msg.message_class='service'
      and (coalesce(cardinality(o.enabled_modules),0)=0 or 'Communications'=any(o.enabled_modules))
      and t.local_state='submitted' and t.provider_id is not null and t.provider_state='APPROVED'
      and t.provider_category='UTILITY' and not t.needs_sync and t.synced_at between now()-interval '24 hours' and now()
      and (c.subject_type in ('official','administrator','team_secretary') or
           (c.subject_type='guardian' and exists (
               select from public.club_calendar_guardians g
               join public.club_players pl on pl.id=g.player_id and pl.organisation_id=o.id
               join public.club_squad_members sm on sm.player_id=pl.id and sm.organisation_id=o.id and sm.active
               where g.contact_id=c.id and g.player_id=r.player_id and g.verified_at is not null and g.verified_by is not null
                 and g.revoked_at is null and g.whatsapp_phone=p_recipient)))
      and not exists(select from public.communication_contacts denied
          where denied.organisation_id=o.id and denied.active and not denied.operational_whatsapp_enabled
            and p_recipient in (denied.whatsapp_e164,denied.phone_e164))
      and not exists(select from public.managed_whatsapp_stop_events stop
          where stop.phone_number_id=p_phone and stop.recipient=p_recipient and stop.received_at>=consent.consent_at)
    on conflict do nothing;
    return found;
end;
$$;

revoke all on function public.record_managed_whatsapp_stop(text,text,text,text,timestamptz),
    public.claim_managed_whatsapp_dispatch(uuid,uuid,uuid,uuid,uuid,text,text,text,uuid,integer,text)
    from public, anon, authenticated, service_role;
grant execute on function public.record_managed_whatsapp_stop(text,text,text,text,timestamptz),
    public.claim_managed_whatsapp_dispatch(uuid,uuid,uuid,uuid,uuid,text,text,text,uuid,integer,text)
    to service_role;

commit;
