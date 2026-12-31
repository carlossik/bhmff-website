begin;

alter table public.communication_contacts add column adult_operational_link boolean not null default false;
create unique index communication_adult_operational_identity
    on public.communication_contacts(organisation_id,team_id,subject_type,subject_id)
    where adult_operational_link;

create function public.guard_adult_operational_contact() returns trigger
language plpgsql set search_path='' as $$
begin
    if current_user <> 'postgres' then
        if tg_op='UPDATE' and old.subject_type='guardian' and new.subject_type<>'guardian' then
            raise exception 'Guardian contacts cannot be relabelled' using errcode='42501';
        end if;
        if tg_op <> 'INSERT' and old.adult_operational_link then
            if tg_op='UPDATE' and (new.organisation_id,new.team_id,new.subject_type,new.subject_id,
                new.adult_operational_link,new.active,new.phone_e164,new.whatsapp_e164,new.operational_whatsapp_enabled)
                is not distinct from (old.organisation_id,old.team_id,old.subject_type,old.subject_id,
                old.adult_operational_link,old.active,old.phone_e164,old.whatsapp_e164,old.operational_whatsapp_enabled) then
                return new;
            end if;
            raise exception 'Manage this contact through Link adult contact' using errcode='42501';
        end if;
        if tg_op <> 'DELETE' and new.adult_operational_link then
            raise exception 'Use Link adult contact' using errcode='42501';
        end if;
    end if;
    if tg_op='DELETE' then return old; end if;
    return new;
end $$;
create trigger guard_adult_operational_contact before insert or update or delete
    on public.communication_contacts for each row execute function public.guard_adult_operational_contact();

create function public.adult_operational_team_identities(p_org uuid,p_team uuid,p_season uuid)
returns table(kind text, person_id uuid, label text) language sql stable set search_path='' as $$
    select 'official'::text, cc.user_id, coalesce(nullif(btrim(p.full_name),''),'Team staff')
    from public.club_calendar_coaches cc
    join public.profiles p on p.id=cc.user_id and p.active
    join public.organisation_memberships m on m.user_id=cc.user_id and m.organisation_id=p_org
        and m.active and m.role='match_official'
    where cc.organisation_id=p_org and cc.team_id=p_team
    union
    select 'player'::text, p.id, concat_ws(' ',p.first_name,p.last_name)
    from public.club_squad_members sm
    join public.club_players p on p.id=sm.player_id and p.organisation_id=p_org and p.active
        and p.squad_age_classification='adult'
    where sm.organisation_id=p_org and sm.team_id=p_team and sm.season_id=p_season
        and sm.active and sm.registration_status<>'inactive'
$$;

create function public.can_link_adult_operational_contacts(p_org uuid,p_team uuid,p_season uuid)
returns boolean language sql stable set search_path='' as $$
    select exists (
        select from public.organisation_memberships m
        join public.profiles p on p.id=m.user_id and p.active
        join public.club_team_seasons ts on ts.organisation_id=m.organisation_id
            and ts.team_id=p_team and ts.season_id=p_season and ts.status='active'
        where m.organisation_id=p_org and m.user_id=auth.uid() and m.active
            and m.role in ('super_admin','competition_manager')
    ) and public.calendar_can_manage(p_org,p_team)
$$;

create function public.list_adult_operational_contacts(p_org uuid,p_team uuid,p_season uuid)
returns table(kind text,person_id uuid,label text,phone text,consent boolean)
language plpgsql stable security definer set search_path='' as $$
begin
    if not public.can_link_adult_operational_contacts(p_org,p_team,p_season) then
        raise exception 'You cannot manage contacts for this team and season' using errcode='42501';
    end if;
    return query
    select i.kind,i.person_id,i.label,coalesce(c.whatsapp_e164,c.phone_e164),c.operational_whatsapp_enabled
    from public.adult_operational_team_identities(p_org,p_team,p_season) i
    left join public.communication_contacts c on c.organisation_id=p_org and c.team_id=p_team
        and c.subject_type=i.kind and c.subject_id=i.person_id and c.adult_operational_link
    order by i.label,i.person_id;
end $$;

create function public.save_adult_operational_contact(
    p_org uuid,p_team uuid,p_season uuid,p_kind text,p_person uuid,p_phone text,p_consent text,p_staff_adult boolean
) returns uuid language plpgsql security definer set search_path='' as $$
declare
    linked_contact_id uuid;
    contact_count integer;
    contact_label text;
    previous_phone text;
    enabled boolean;
    consent_time timestamptz;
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
    if exists(select from public.communication_contacts c where c.organisation_id=p_org and c.active
        and c.id is distinct from linked_contact_id and p_phone in (c.whatsapp_e164,c.phone_e164)) then
        raise exception 'That number is already associated with another contact. Review the directory first.';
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

revoke all on function public.guard_adult_operational_contact(),
    public.adult_operational_team_identities(uuid,uuid,uuid),
    public.can_link_adult_operational_contacts(uuid,uuid,uuid),
    public.list_adult_operational_contacts(uuid,uuid,uuid),
    public.save_adult_operational_contact(uuid,uuid,uuid,text,uuid,text,text,boolean)
    from public,anon,authenticated,service_role;
grant execute on function public.list_adult_operational_contacts(uuid,uuid,uuid),
    public.save_adult_operational_contact(uuid,uuid,uuid,text,uuid,text,text,boolean) to authenticated;

create or replace function public.managed_whatsapp_club_fixture(p_org uuid,p_fixture uuid,p_contact uuid,p_player uuid,p_destination text)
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
        and (
            (c.adult_operational_link and c.team_id=f.team_id
                and (c.subject_type<>'player' or p_player is null or p_player=c.subject_id)
                and exists(select from public.club_team_seasons ts
                    where (ts.organisation_id,ts.team_id,ts.season_id)=(p_org,f.team_id,f.season_id) and ts.status='active')
                and exists(select from public.adult_operational_team_identities(p_org,f.team_id,f.season_id) i
                    where i.kind=c.subject_type and i.person_id=c.subject_id)
                and not exists(select from public.communication_contacts other
                    where other.organisation_id=p_org and other.id<>c.id and other.active
                    and p_destination in (other.whatsapp_e164,other.phone_e164)))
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

create function public.managed_whatsapp_contact_allowed(
    p_org uuid,p_contact uuid,p_waba text,p_phone text,p_recipient text
) returns boolean language sql stable set search_path='' as $$
    select exists (
        select from public.managed_whatsapp_recipient_permissions consent
        where consent.organisation_id=p_org and consent.waba_id=p_waba and consent.phone_number_id=p_phone
            and consent.contact_id=p_contact and consent.recipient=p_recipient
            and consent.revoked_at is null and consent.consent_at<=now()
            and not exists(select from public.managed_whatsapp_stop_events stop
                where stop.phone_number_id=p_phone and stop.recipient=p_recipient and stop.received_at>=consent.consent_at)
    ) and not exists(select from public.communication_contacts denied
        where denied.organisation_id=p_org and denied.active and not denied.operational_whatsapp_enabled
            and p_recipient in (denied.whatsapp_e164,denied.phone_e164))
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
            select from public.managed_whatsapp_club_fixture(p_org,msg.source_id,p_contact,r.player_id,p_recipient))
        when c.adult_operational_link then false
        else (c.subject_type in ('official','administrator','team_secretary') or
           (c.subject_type='guardian' and exists (
               select from public.club_calendar_guardians g
               join public.club_players pl on pl.id=g.player_id and pl.organisation_id=o.id
               join public.club_squad_members sm on sm.player_id=pl.id and sm.organisation_id=o.id and sm.active
               where g.contact_id=c.id and g.player_id=r.player_id and g.verified_at is not null and g.verified_by is not null
                 and g.revoked_at is null and g.whatsapp_phone=p_recipient))) end)
      and public.managed_whatsapp_contact_allowed(p_org,p_contact,p_waba,p_phone,p_recipient)
    on conflict do nothing;
    return found;
end;
$$;


create function public.review_adult_operational_fixture(
    p_org uuid,p_fixture uuid,p_contact uuid,p_player uuid,p_destination text,p_shared boolean
) returns boolean language sql stable security definer set search_path='' as $$
    select exists (
        select from public.club_fixtures f
        where f.id=p_fixture and f.organisation_id=p_org
            and exists(select from public.organisation_memberships m
                join public.profiles p on p.id=m.user_id and p.active
                where m.organisation_id=p_org and m.user_id=auth.uid() and m.active
                    and m.role in ('super_admin','competition_manager'))
            and exists(select from public.managed_whatsapp_club_fixture(
                p_org,p_fixture,p_contact,p_player,p_destination))
            and (not p_shared or exists(select from public.managed_whatsapp_inbound_bindings b
                where b.organisation_id=p_org and b.outbound_active
                    and public.managed_whatsapp_contact_allowed(p_org,p_contact,b.waba_id,b.phone_number_id,p_destination)))
    )
$$;
revoke all on function public.review_adult_operational_fixture(uuid,uuid,uuid,uuid,text,boolean)
    from public,anon,authenticated,service_role;
grant execute on function public.review_adult_operational_fixture(uuid,uuid,uuid,uuid,text,boolean) to authenticated;

notify pgrst,'reload schema';
commit;
