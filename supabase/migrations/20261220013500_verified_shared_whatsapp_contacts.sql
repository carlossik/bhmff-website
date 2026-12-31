begin;

-- An attestation covers a pair of existing identities at an exact destination.
-- It never changes either contact's consent or relationship to a participant.
create table public.verified_whatsapp_contact_pairs (
    organisation_id uuid not null,
    recipient text not null check (recipient ~ '^\+[1-9][0-9]{7,14}$'),
    first_contact uuid not null,
    second_contact uuid not null,
    first_snapshot text not null,
    second_snapshot text not null,
    arrangement text not null check (arrangement in ('same_adult','shared_number')),
    evidence_reference text not null check (length(btrim(evidence_reference)) between 8 and 200),
    verified_by uuid not null,
    verified_at timestamptz not null default clock_timestamp(),
    primary key (organisation_id,recipient,first_contact,second_contact),
    check (first_contact < second_contact),
    foreign key (organisation_id,first_contact) references public.communication_contacts(organisation_id,id) on delete cascade,
    foreign key (organisation_id,second_contact) references public.communication_contacts(organisation_id,id) on delete cascade
);
alter table public.verified_whatsapp_contact_pairs enable row level security;
revoke all on public.verified_whatsapp_contact_pairs from public,anon,authenticated,service_role;

create function public.whatsapp_contact_identity_snapshot(p_org uuid,p_contact uuid)
returns text language sql stable set search_path='' as $$
    select encode(sha256(convert_to(jsonb_build_array(c.id,c.active,c.subject_type,c.subject_id,c.team_id,
        c.email,c.phone_e164,c.whatsapp_e164,
        coalesce((select jsonb_agg(jsonb_build_array(g.player_id,g.whatsapp_phone,g.email,g.verified_at,g.verified_by)
            order by g.player_id) from public.club_calendar_guardians g where g.contact_id=c.id and g.revoked_at is null),
            '[]'::jsonb))::text,'UTF8')),'hex')
    from public.communication_contacts c where c.organisation_id=p_org and c.id=p_contact
$$;

create function public.whatsapp_contact_pair_verified(p_org uuid,p_contact uuid,p_other uuid,p_number text)
returns boolean language sql stable set search_path='' as $$
    select exists(select from public.verified_whatsapp_contact_pairs pair
        where pair.organisation_id=p_org and pair.recipient=p_number
          and pair.first_contact=least(p_contact,p_other) and pair.second_contact=greatest(p_contact,p_other)
          and pair.first_snapshot=public.whatsapp_contact_identity_snapshot(p_org,pair.first_contact)
          and pair.second_snapshot=public.whatsapp_contact_identity_snapshot(p_org,pair.second_contact))
$$;

create function public.can_verify_shared_whatsapp_contact(p_org uuid)
returns boolean language sql stable set search_path='' as $$
    select exists(select from public.organisation_memberships m
        join public.profiles p on p.id=m.user_id and p.active
        where m.organisation_id=p_org and m.user_id=auth.uid() and m.active and m.role='super_admin')
$$;

create function public.shared_whatsapp_contact_review(
    p_org uuid,p_contact uuid,p_number text,p_team uuid,p_season uuid,p_kind text,p_person uuid
)
returns jsonb language sql stable set search_path='' as $$
    select jsonb_build_object(
        'token',encode(sha256(convert_to(jsonb_build_array(auth.uid(),p_org,p_team,p_season,p_kind,p_person,p_number,
            public.whatsapp_contact_identity_snapshot(p_org,p_contact),coalesce(jsonb_agg(jsonb_build_array(c.id,
            public.whatsapp_contact_identity_snapshot(p_org,c.id),c.operational_whatsapp_enabled)
            order by c.id),'[]'::jsonb))::text,'UTF8')),'hex'),
        'associations',coalesce(jsonb_agg(jsonb_build_object('id',c.id,'label',c.display_name,
            'role',c.subject_type,'whatsappEnabled',c.operational_whatsapp_enabled,
            'guardianLinks',(select count(*) from public.club_calendar_guardians g
                where g.contact_id=c.id and g.revoked_at is null)) order by c.id),'[]'::jsonb))
    from public.communication_contacts c
    where c.organisation_id=p_org and c.active and c.id is distinct from p_contact
      and p_number in (c.whatsapp_e164,c.phone_e164)
      and not public.whatsapp_contact_pair_verified(p_org,p_contact,c.id,p_number)
$$;

create function public.review_adult_contact_phone(
    p_org uuid,p_team uuid,p_season uuid,p_kind text,p_person uuid,p_phone text
) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
    existing_contact uuid;
    review jsonb;
begin
    if not public.can_link_adult_operational_contacts(p_org,p_team,p_season)
        or not exists(select from public.adult_operational_team_identities(p_org,p_team,p_season) i
            where i.kind=p_kind and i.person_id=p_person) then
        raise exception 'This person is not eligible for contact management here' using errcode='42501';
    end if;
    if not coalesce(p_phone ~ '^\+[1-9][0-9]{7,14}$',false) then
        raise exception 'Enter a valid international WhatsApp number' using errcode='22023';
    end if;
    select c.id into existing_contact from public.communication_contacts c
        where (c.organisation_id,c.team_id,c.subject_type,c.subject_id)=(p_org,p_team,p_kind,p_person)
        order by c.id limit 1;
    review := public.shared_whatsapp_contact_review(p_org,existing_contact,p_phone,p_team,p_season,p_kind,p_person);
    if jsonb_array_length(review->'associations')>0 and not public.can_verify_shared_whatsapp_contact(p_org) then
        return jsonb_build_object('requiresClubAdmin',true);
    end if;
    return review;
end $$;

create function public.save_reviewed_adult_operational_contact(
    p_org uuid,p_team uuid,p_season uuid,p_kind text,p_person uuid,p_phone text,p_consent text,p_staff_adult boolean,
    p_review_token text,p_arrangement text,p_evidence text
) returns uuid language plpgsql security definer set search_path='' as $$
declare
    linked_contact_id uuid;
    contact_count integer;
    contact_label text;
    previous_phone text;
    enabled boolean;
    consent_time timestamptz;
    review jsonb;
begin
    if not public.can_link_adult_operational_contacts(p_org,p_team,p_season) then
        raise exception 'You cannot manage contacts for this team and season' using errcode='42501';
    end if;
    if not coalesce(p_phone ~ '^\+[1-9][0-9]{7,14}$',false)
        or p_consent is null or p_consent not in ('unchanged','grant','withdraw') then
        raise exception 'Enter an international number and choose a consent action' using errcode='22023';
    end if;
    if p_kind='official' and p_consent<>'withdraw' and p_staff_adult is not true then
        raise exception 'Confirm the team staff member is an adult' using errcode='22023';
    end if;
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_org::text,133));
    if p_consent='grant' and (select count(*) from public.managed_whatsapp_inbound_bindings b
        where b.organisation_id=p_org)>1 then
        raise exception 'More than one managed sender is configured for this club. Review the sender configuration first.';
    end if;
    select i.label into contact_label from public.adult_operational_team_identities(p_org,p_team,p_season) i
        where i.kind=p_kind and i.person_id=p_person;
    if not found then raise exception 'This person is no longer eligible for this team and season' using errcode='42501'; end if;
    select count(*) into contact_count from public.communication_contacts
        where organisation_id=p_org and team_id=p_team and subject_type=p_kind and subject_id=p_person;
    if contact_count > 1 then raise exception 'More than one contact matches this identity. Review the directory first.'; end if;
    select c.id,coalesce(c.whatsapp_e164,c.phone_e164),
        c.adult_operational_link and c.active and c.operational_whatsapp_enabled
        into linked_contact_id,previous_phone,enabled
        from public.communication_contacts c
        where c.organisation_id=p_org and c.team_id=p_team and c.subject_type=p_kind and c.subject_id=p_person
        for update;
    if p_consent='withdraw' and linked_contact_id is not null and previous_phone=p_phone then
        update public.communication_contacts set operational_whatsapp_enabled=false,updated_at=now()
            where id=linked_contact_id;
        update public.managed_whatsapp_recipient_permissions rp set revoked_at=now()
            where rp.organisation_id=p_org and rp.contact_id=linked_contact_id and rp.revoked_at is null;
        return linked_contact_id;
    end if;
    review := public.shared_whatsapp_contact_review(p_org,linked_contact_id,p_phone,p_team,p_season,p_kind,p_person);
    if jsonb_array_length(review->'associations')>0 then
        if not public.can_verify_shared_whatsapp_contact(p_org) then
            raise exception 'An active Club Admin must review the existing number associations' using errcode='42501';
        end if;
        if p_review_token is distinct from (review->>'token') then
            raise exception 'Review the current number associations before saving' using errcode='22023';
        end if;
        if p_arrangement is null or p_arrangement not in ('same_adult','shared_number')
            or not coalesce(length(btrim(p_evidence)) between 8 and 200,false) then
            raise exception 'Record the verified sharing arrangement and evidence reference' using errcode='22023';
        end if;
    end if;
    enabled := p_consent='grant' or (p_consent='unchanged' and coalesce(enabled,false) and previous_phone=p_phone);
    if linked_contact_id is null then
        insert into public.communication_contacts(organisation_id,team_id,subject_type,subject_id,display_name,
            whatsapp_e164,adult_operational_link,operational_whatsapp_enabled,operational_email_enabled,operational_sms_enabled)
        values(p_org,p_team,p_kind,p_person,contact_label,p_phone,true,enabled,false,false)
        returning id into linked_contact_id;
    else
        update public.communication_contacts set whatsapp_e164=p_phone,adult_operational_link=true,
            operational_whatsapp_enabled=enabled,active=true,updated_at=now() where id=linked_contact_id;
    end if;
    insert into public.verified_whatsapp_contact_pairs(organisation_id,recipient,first_contact,second_contact,
        first_snapshot,second_snapshot,arrangement,evidence_reference,verified_by)
    select p_org,p_phone,pair.first_contact,pair.second_contact,
        public.whatsapp_contact_identity_snapshot(p_org,pair.first_contact),
        public.whatsapp_contact_identity_snapshot(p_org,pair.second_contact),p_arrangement,btrim(p_evidence),auth.uid()
    from jsonb_array_elements(review->'associations') item
    cross join lateral (select least(linked_contact_id,(item->>'id')::uuid) first_contact,
        greatest(linked_contact_id,(item->>'id')::uuid) second_contact) pair
    on conflict (organisation_id,recipient,first_contact,second_contact) do update
        set first_snapshot=excluded.first_snapshot,second_snapshot=excluded.second_snapshot,
            arrangement=excluded.arrangement,evidence_reference=excluded.evidence_reference,
            verified_by=excluded.verified_by,verified_at=excluded.verified_at;
    if not enabled or previous_phone is distinct from p_phone then
        update public.managed_whatsapp_recipient_permissions rp set revoked_at=now()
        where rp.organisation_id=p_org and rp.contact_id=linked_contact_id and rp.revoked_at is null;
    end if;
    if p_consent='grant' then
        consent_time := clock_timestamp();
        insert into public.managed_whatsapp_recipient_permissions(organisation_id,waba_id,phone_number_id,
            contact_id,recipient,consent_at,evidence_reference,recorded_by)
        select p_org,b.waba_id,b.phone_number_id,linked_contact_id,p_phone,consent_time,gen_random_uuid(),auth.uid()
        from public.managed_whatsapp_inbound_bindings b where b.organisation_id=p_org
        on conflict on constraint managed_whatsapp_recipient_permissions_pkey do update
          set recipient=excluded.recipient,consent_at=excluded.consent_at,evidence_reference=excluded.evidence_reference,
              recorded_by=excluded.recorded_by,revoked_at=null;
    end if;
    return linked_contact_id;
end $$;

create or replace function public.save_adult_operational_contact(
    p_org uuid,p_team uuid,p_season uuid,p_kind text,p_person uuid,p_phone text,p_consent text,p_staff_adult boolean
) returns uuid language sql security definer set search_path='' as $$
    select public.save_reviewed_adult_operational_contact(
        p_org,p_team,p_season,p_kind,p_person,p_phone,p_consent,p_staff_adult,null,null,null)
$$;

create function public.resolve_club_whatsapp_fixture(p_org uuid,p_fixture uuid,p_contact uuid,p_player uuid,p_destination text,p_shared boolean)
returns table(id uuid,fixture_date date,kickoff_time time,home_away text,venue_name text,venue_address text,
    team_name text,opponent_name text) language sql stable security definer set search_path='' as $$
    select f.id,f.fixture_date,f.kickoff_time,f.home_away,f.venue_name,f.venue_address,t.name,opponent.name
    from public.club_fixtures f
    join public.teams t on t.id=f.team_id and t.organisation_id=p_org
    join public.club_opponents opponent on opponent.id=f.opponent_id and opponent.organisation_id=p_org
    join public.communication_contacts c on c.id=p_contact and c.organisation_id=p_org and c.active
        and c.operational_whatsapp_enabled and coalesce(c.whatsapp_e164,c.phone_e164)=p_destination
    where f.id=p_fixture and f.organisation_id=p_org and f.published and f.status in ('scheduled','confirmed')
        and f.fixture_date>= (now() at time zone 'Europe/London')::date
        and (p_shared or not exists(select from public.verified_whatsapp_contact_pairs pair
            where pair.organisation_id=p_org and pair.recipient=p_destination
              and c.id in (pair.first_contact,pair.second_contact)))
        and (
            (c.adult_operational_link and c.team_id=f.team_id
                and (c.subject_type<>'player' or p_player is null or p_player=c.subject_id)
                and exists(select from public.club_team_seasons ts
                    where (ts.organisation_id,ts.team_id,ts.season_id)=(p_org,f.team_id,f.season_id) and ts.status='active')
                and exists(select from public.adult_operational_team_identities(p_org,f.team_id,f.season_id) i
                    where i.kind=c.subject_type and i.person_id=c.subject_id)
                and not exists(select from public.communication_contacts other
                    where other.organisation_id=p_org and other.id<>c.id and other.active
                    and p_destination in (other.whatsapp_e164,other.phone_e164)
                    and (not p_shared or not public.whatsapp_contact_pair_verified(p_org,c.id,other.id,p_destination))))
            or (not c.adult_operational_link
                and c.subject_type in ('official','administrator','team_secretary') and c.team_id=f.team_id
                and not exists(select from public.communication_contacts linked
                    where linked.organisation_id=p_org and linked.adult_operational_link
                    and ((linked.team_id=c.team_id and linked.subject_id=c.subject_id)
                        or p_destination in (linked.whatsapp_e164,linked.phone_e164))))
            or (c.subject_type='guardian' and exists (
                select from public.club_calendar_guardians g
                join public.club_players p on p.id=g.player_id and p.organisation_id=p_org and p.active
                join public.club_squad_members sm on sm.player_id=p.id and sm.organisation_id=p_org and sm.active
                    and sm.team_id=f.team_id and sm.season_id=f.season_id and sm.registration_status<>'inactive'
                where g.contact_id=c.id and g.player_id=p_player and g.revoked_at is null
                    and g.verified_at is not null and g.verified_by is not null and g.whatsapp_phone=p_destination
            ))
        )
$$;

create or replace function public.managed_whatsapp_club_fixture(p_org uuid,p_fixture uuid,p_contact uuid,p_player uuid,p_destination text)
returns table(id uuid,fixture_date date,kickoff_time time,home_away text,venue_name text,venue_address text,
    team_name text,opponent_name text) language sql stable security definer set search_path='' as $$
    select * from public.resolve_club_whatsapp_fixture(p_org,p_fixture,p_contact,p_player,p_destination,false)
$$;

create or replace function public.managed_whatsapp_contact_allowed(
    p_org uuid,p_contact uuid,p_waba text,p_phone text,p_recipient text
) returns boolean language sql stable set search_path='' as $$
    select exists (
        select from public.managed_whatsapp_recipient_permissions consent
        where consent.organisation_id=p_org and consent.waba_id=p_waba and consent.phone_number_id=p_phone
            and consent.contact_id=p_contact and consent.recipient=p_recipient
            and consent.revoked_at is null and consent.consent_at<=now()
            and not exists(select from public.managed_whatsapp_stop_events stop
                where stop.phone_number_id=p_phone and stop.recipient=p_recipient and (stop.received_at>=consent.consent_at or exists(
                    select from public.verified_whatsapp_contact_pairs pair where pair.organisation_id=p_org
                    and pair.recipient=p_recipient and p_contact in (pair.first_contact,pair.second_contact))))
    ) and not exists(select from public.communication_contacts denied
        where denied.organisation_id=p_org and denied.active and not denied.operational_whatsapp_enabled
            and p_recipient in (denied.whatsapp_e164,denied.phone_e164)
        and (denied.id=p_contact or not public.whatsapp_contact_pair_verified(p_org,p_contact,denied.id,p_recipient)))
$$;
revoke all on function public.managed_whatsapp_contact_allowed(uuid,uuid,text,text,text)
    from public,anon,authenticated,service_role;

create or replace function public.claim_managed_whatsapp_dispatch(
    p_org uuid,p_actor uuid,p_operation uuid,p_delivery uuid,p_contact uuid,
    p_waba text,p_phone text,p_recipient text,p_template uuid,p_revision integer,p_language text
) returns boolean language plpgsql security definer set search_path='' as $$
begin
    if not coalesce(p_recipient ~ '^\+[1-9][0-9]{7,14}$',false) or p_operation is null then return false; end if;
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_phone||':'||p_recipient,127));
    -- Serialize equivalent notifications across managed sender assignments as well as roles.
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_org::text||':'||p_recipient,135));
    perform 1 from public.communication_contacts
        where id=p_contact and organisation_id=p_org for update;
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
      and (case
        when msg.source_type='club_fixture_whatsapp_reminder' then t.name='fixture_update' and exists(
            select from public.resolve_club_whatsapp_fixture(p_org,msg.source_id,p_contact,r.player_id,p_recipient,true))
        when c.adult_operational_link then false
        else (c.subject_type in ('official','administrator','team_secretary') or
           (c.subject_type='guardian' and exists (
               select from public.club_calendar_guardians g
               join public.club_players pl on pl.id=g.player_id and pl.organisation_id=o.id
               join public.club_squad_members sm on sm.player_id=pl.id and sm.organisation_id=o.id and sm.active
               where g.contact_id=c.id and g.player_id=r.player_id and g.verified_at is not null and g.verified_by is not null
                 and g.revoked_at is null and g.whatsapp_phone=p_recipient))) end)
      and public.managed_whatsapp_contact_allowed(p_org,p_contact,p_waba,p_phone,p_recipient)
      and (msg.source_type is distinct from 'club_fixture_whatsapp_reminder' or not exists (
          select from public.communication_deliveries prior
          join public.communication_recipients pr on (pr.id,pr.organisation_id,pr.message_id)=
              (prior.recipient_id,prior.organisation_id,prior.message_id)
          join public.communication_messages pm on (pm.id,pm.organisation_id)=(prior.message_id,prior.organisation_id)
          where prior.organisation_id=p_org and prior.provider='meta' and prior.channel='whatsapp'
            and prior.whatsapp_template_name=d.whatsapp_template_name
            and prior.whatsapp_template_language=d.whatsapp_template_language
            and coalesce(pr.whatsapp_e164,pr.phone_e164)=p_recipient
            and pr.contact_id is distinct from p_contact
            and (pm.source_type,pm.source_id,pm.body_template)=(msg.source_type,msg.source_id,msg.body_template)
            and (prior.provider_message_id is not null or exists(select from public.managed_whatsapp_dispatch_claims claim
                where claim.delivery_id=prior.id and claim.organisation_id=p_org))
      ))
    on conflict do nothing;
    return found;
end;
$$;


create or replace function public.review_adult_operational_fixture(
    p_org uuid,p_fixture uuid,p_contact uuid,p_player uuid,p_destination text,p_shared boolean
) returns boolean language sql stable security definer set search_path='' as $$
    select exists (
        select from public.club_fixtures f
        where f.id=p_fixture and f.organisation_id=p_org
            and exists(select from public.organisation_memberships m
                join public.profiles p on p.id=m.user_id and p.active
                where m.organisation_id=p_org and m.user_id=auth.uid() and m.active
                    and m.role in ('super_admin','competition_manager'))
            and exists(select from public.resolve_club_whatsapp_fixture(
                p_org,p_fixture,p_contact,p_player,p_destination,p_shared))
            and (not p_shared or exists(select from public.managed_whatsapp_inbound_bindings b
                where b.organisation_id=p_org and b.outbound_active
                    and public.managed_whatsapp_contact_allowed(p_org,p_contact,b.waba_id,b.phone_number_id,p_destination)))
    )
$$;
revoke all on function public.review_adult_operational_fixture(uuid,uuid,uuid,uuid,text,boolean)
    from public,anon,authenticated,service_role;
grant execute on function public.review_adult_operational_fixture(uuid,uuid,uuid,uuid,text,boolean) to authenticated;

revoke all on function public.whatsapp_contact_identity_snapshot(uuid,uuid),
    public.whatsapp_contact_pair_verified(uuid,uuid,uuid,text),
    public.can_verify_shared_whatsapp_contact(uuid),
    public.shared_whatsapp_contact_review(uuid,uuid,text,uuid,uuid,text,uuid),
    public.review_adult_contact_phone(uuid,uuid,uuid,text,uuid,text),
    public.save_reviewed_adult_operational_contact(uuid,uuid,uuid,text,uuid,text,text,boolean,text,text,text),
    public.resolve_club_whatsapp_fixture(uuid,uuid,uuid,uuid,text,boolean)
    from public,anon,authenticated,service_role;
grant execute on function public.review_adult_contact_phone(uuid,uuid,uuid,text,uuid,text),
    public.save_reviewed_adult_operational_contact(uuid,uuid,uuid,text,uuid,text,text,boolean,text,text,text)
    to authenticated;
grant execute on function public.resolve_club_whatsapp_fixture(uuid,uuid,uuid,uuid,text,boolean) to service_role;
notify pgrst,'reload schema';
commit;
