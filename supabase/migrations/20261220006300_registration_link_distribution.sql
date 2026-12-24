begin;

create table public.club_registration_distribution (
    id uuid primary key default gen_random_uuid(),
    organisation_id uuid not null references public.organisations(id),
    team_id uuid not null references public.teams(id),
    source_link_id uuid not null references public.club_registration_links(id),
    invitation_link_id uuid not null references public.club_registration_links(id),
    actor_id uuid not null,
    request_id uuid not null,
    channel text not null check (channel in ('email','whatsapp','sms','copy','share')),
    recipient text,
    automated boolean not null default false,
    consent_confirmed_at timestamptz,
    status text not null default 'prepared' check (status in ('prepared','sending','accepted','unconfirmed','unavailable')),
    provider_message_id text,
    created_at timestamptz not null default now(),
    unique (organisation_id,request_id)
);
create index registration_distribution_scope on public.club_registration_distribution(organisation_id,source_link_id,created_at desc);
create index registration_distribution_destination on public.club_registration_distribution(organisation_id,channel,recipient,created_at desc);
alter table public.club_registration_distribution enable row level security;
revoke all on public.club_registration_distribution from public,anon,authenticated,service_role;

-- The source remains reusable. Each distribution gets a separately trackable,
-- account-free child link. Individual capabilities retain their original binding.
create function public.prepare_registration_distribution(p_org uuid,p_link uuid,p_secret text,
    p_channel text,p_recipient text,p_consent boolean,p_request uuid,p_automated boolean default false)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
    source public.club_registration_links;
    v_recipient text := nullif(btrim(p_recipient),'');
    secret text;
    invitation_id uuid;
    distribution_id uuid;
begin
    if auth.uid() is null or not public.club_registration_pilot_enabled(p_org)
       or not public.has_customer_communications_membership(p_org,true) then
        raise exception 'Registration distribution is unavailable.' using errcode='42501';
    end if;
    select l.* into source from public.club_registration_links l
    where l.id=p_link and l.organisation_id=p_org and public.calendar_can_manage(p_org,l.team_id)
        and l.revoked_at is null and l.used_at is null and l.expires_at>now()
        and l.corrects_submission_id is null
        and not exists(select from public.club_registration_distribution d
            where d.invitation_link_id=l.id and d.source_link_id<>l.id)
    for update;
    if not found or not public.club_registration_scope_active(p_org,source.team_id,source.season_id) then
        raise exception 'This registration link is unavailable.' using errcode='42501';
    end if;
    if p_request is null or p_channel is null or p_channel not in ('email','whatsapp','sms','copy','share')
       or p_automated is null or (p_automated and p_channel not in ('email','whatsapp','sms')) then
        raise exception 'Choose a supported delivery channel.' using errcode='22023';
    end if;
    if p_channel in ('email','whatsapp','sms') and p_consent is distinct from true then
        raise exception 'Confirm that the recipient agreed to this invitation.' using errcode='22023';
    end if;
    if p_channel='email' then
        v_recipient := lower(v_recipient);
        if v_recipient is null or length(v_recipient)>254 or v_recipient !~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$'
           or (source.invite_email is not null and v_recipient<>source.invite_email) then
            raise exception 'Enter a valid address matching any individual invitation.' using errcode='22023';
        end if;
    elsif p_channel in ('whatsapp','sms') then
        if v_recipient is null or v_recipient !~ public.international_telephone_pattern() then
            raise exception 'Enter a valid international telephone number.' using errcode='22023';
        end if;
    else
        v_recipient:=null;
    end if;
    if v_recipient is not null and exists (
        select from public.communication_contacts c where c.organisation_id=p_org
        and case p_channel
          when 'email' then lower(btrim(c.email)) = v_recipient and not c.operational_email_enabled
          when 'whatsapp' then coalesce(c.whatsapp_e164,c.phone_e164) = v_recipient and not c.operational_whatsapp_enabled
          when 'sms' then c.phone_e164 = v_recipient and not c.operational_sms_enabled
          else false end
    ) then raise exception 'This destination has opted out of the selected channel.' using errcode='22023'; end if;

    perform pg_advisory_xact_lock(hashtextextended('registration-distribution:'||p_org::text,0));
    if exists(select from public.club_registration_distribution where organisation_id=p_org and request_id=p_request)
       or (v_recipient is not null and exists(select from public.club_registration_distribution
           where organisation_id=p_org and source_link_id=p_link and channel=p_channel
             and club_registration_distribution.recipient=v_recipient and status<>'unavailable'
             and (created_at>now()-interval '5 minutes' or (p_automated and status in ('sending','unconfirmed'))))) then
        raise exception 'An invitation already exists for this destination. Check its delivery status before resending.' using errcode='23505';
    end if;
    if (select count(*) from public.club_registration_distribution where organisation_id=p_org and created_at>now()-interval '1 hour')>=30 then
        raise exception 'The hourly invitation limit has been reached.' using errcode='22023';
    end if;

    if source.invite_email is null then
        secret:=encode(extensions.gen_random_bytes(32),'hex');
        insert into public.club_registration_links(organisation_id,team_id,season_id,declaration_id,token_hash,
            auto_register,expires_at,created_by,registration_mode,minimum_age,maximum_age,age_cutoff)
        values(p_org,source.team_id,source.season_id,source.declaration_id,extensions.digest(secret,'sha256'),
            false,source.expires_at,auth.uid(),source.registration_mode,source.minimum_age,source.maximum_age,source.age_cutoff)
        returning id into invitation_id;
    else
        if p_secret is null or p_secret !~ '^[a-f0-9]{64}$' or source.token_hash<>extensions.digest(p_secret,'sha256') then
            raise exception 'Supply the original private invitation link.' using errcode='22023';
        end if;
        secret:=p_secret;
        invitation_id:=source.id;
    end if;
    insert into public.club_registration_distribution(organisation_id,team_id,source_link_id,invitation_link_id,
        actor_id,request_id,channel,recipient,automated,consent_confirmed_at)
    values(p_org,source.team_id,source.id,invitation_id,auth.uid(),p_request,p_channel,v_recipient,p_automated,case when v_recipient is not null then clock_timestamp() end)
    returning id into distribution_id;
    return jsonb_build_object('id',distribution_id,'linkId',invitation_id,'secret',secret,'individual',source.invite_email is not null,
        'recipient',v_recipient,'club',(select name from public.organisations where id=p_org),
        'crest',(select logo_url from public.organisations where id=p_org),
        'primaryColour',(select primary_colour from public.organisations where id=p_org),
        'team',(select name from public.teams where id=source.team_id and organisation_id=p_org));
end;
$$;
revoke all on function public.prepare_registration_distribution(uuid,uuid,text,text,text,boolean,uuid,boolean) from public,anon,service_role;
grant execute on function public.prepare_registration_distribution(uuid,uuid,text,text,text,boolean,uuid,boolean) to authenticated;

create function public.list_registration_distributions(p_org uuid,p_source uuid)
returns table(id uuid,channel text,recipient text,actor_id uuid,status text,created_at timestamptz,completed boolean)
language sql stable security definer set search_path='' as $$
    select d.id,d.channel,d.recipient,d.actor_id,d.status,d.created_at,
        exists(select from public.club_registration_submissions s where s.link_id=d.invitation_link_id and s.member_id is not null)
    from public.club_registration_distribution d
    where d.organisation_id=p_org and d.source_link_id=p_source
        and auth.uid() is not null and public.club_registration_pilot_enabled(p_org)
        and public.has_customer_communications_membership(p_org,true)
        and public.calendar_can_manage(p_org,d.team_id)
    order by d.created_at desc limit 50;
$$;
revoke all on function public.list_registration_distributions(uuid,uuid) from public,anon,service_role;
grant execute on function public.list_registration_distributions(uuid,uuid) to authenticated;

create function public.update_registration_distribution_delivery(p_id uuid,p_status text,p_provider_id text default null)
returns boolean language plpgsql security definer set search_path='' as $$
begin
    update public.club_registration_distribution d
    set status=p_status, provider_message_id=p_provider_id
    where d.id=p_id and d.automated and public.club_registration_pilot_enabled(d.organisation_id)
      and ((p_status='sending' and d.status='prepared' and d.created_at>now()-interval '5 minutes'
            and exists(select from public.club_registration_links l where l.id=d.invitation_link_id
               and l.revoked_at is null and l.used_at is null and l.expires_at>now()))
           or (p_status='unavailable' and d.status='prepared')
           or (p_status in ('accepted','unconfirmed') and d.status='sending'));
    return found;
end;
$$;
revoke all on function public.update_registration_distribution_delivery(uuid,text,text) from public,anon,authenticated;
grant execute on function public.update_registration_distribution_delivery(uuid,text,text) to service_role;

create function public.revoke_distributed_registration_links()
returns trigger language plpgsql security definer set search_path='' as $$
begin
    if new.revoked_at is not null and old.revoked_at is null then
        update public.club_registration_links l set revoked_at=new.revoked_at
        from public.club_registration_distribution d
        where d.source_link_id=new.id and d.invitation_link_id=l.id and l.id<>new.id
            and l.organisation_id=new.organisation_id and l.revoked_at is null;
    end if;
    return new;
end;
$$;
revoke all on function public.revoke_distributed_registration_links() from public,anon,authenticated,service_role;
create trigger revoke_distributed_registration_links after update of revoked_at on public.club_registration_links
for each row execute function public.revoke_distributed_registration_links();

create function public.list_registration_link_management(p_org uuid)
returns table(id uuid,club text,crest text,primary_colour text,team text,season text,created_at timestamptz,expires_at timestamptz,revoked_at timestamptz,used_at timestamptz,
    individual boolean,recipient text,distributable boolean)
language sql stable security definer set search_path='' as $$
    select l.id,o.name,o.logo_url,o.primary_colour,t.name,s.season_label,l.created_at,l.expires_at,l.revoked_at,l.used_at,l.invite_email is not null,
        coalesce(l.invite_email,(select d.recipient from public.club_registration_distribution d where d.invitation_link_id=l.id
          and d.source_link_id<>l.id and d.organisation_id=p_org order by d.created_at desc limit 1)),
        l.corrects_submission_id is null and not exists(select from public.club_registration_distribution d
            where d.invitation_link_id=l.id and d.source_link_id<>l.id)
    from public.club_registration_links l
    join public.organisations o on o.id=l.organisation_id
    join public.teams t on t.id=l.team_id and t.organisation_id=l.organisation_id
    join public.club_seasons s on s.id=l.season_id and s.organisation_id=l.organisation_id
    where l.organisation_id=p_org and auth.uid() is not null and public.club_registration_pilot_enabled(p_org)
        and public.has_customer_communications_membership(p_org,true) and public.calendar_can_manage(p_org,l.team_id)
    order by l.created_at desc,l.id desc;
$$;
revoke all on function public.list_registration_link_management(uuid) from public,anon,service_role;
grant execute on function public.list_registration_link_management(uuid) to authenticated;

create function public.replace_registration_distribution_link(p_org uuid,p_link uuid)
returns table(link_id uuid,secret text) language plpgsql security definer set search_path='' as $$
declare source public.club_registration_links; replacement record;
begin
    if auth.uid() is null or not public.club_registration_pilot_enabled(p_org)
       or not public.has_customer_communications_membership(p_org,true) then
        raise exception 'Registration link management is unavailable.' using errcode='42501';
    end if;
    select l.* into source from public.club_registration_links l
    where l.id=p_link and l.organisation_id=p_org and public.calendar_can_manage(p_org,l.team_id)
      and l.revoked_at is null and l.used_at is null and l.expires_at>now() and l.corrects_submission_id is null
      and not exists(select from public.club_registration_distribution d where d.invitation_link_id=l.id and d.source_link_id<>l.id)
    for update;
    if not found then raise exception 'This link cannot be replaced.' using errcode='22023'; end if;
    select * into strict replacement from public.issue_club_registration_with_eligibility(p_org,source.team_id,source.season_id,
        source.declaration_id,source.expires_at,source.invite_email,source.auto_register,source.registration_mode,
        source.minimum_age,source.maximum_age,source.age_cutoff);
    perform public.revoke_club_registration_link(p_org,source.id);
    return query select replacement.link_id,replacement.secret;
end;
$$;
revoke all on function public.replace_registration_distribution_link(uuid,uuid) from public,anon,service_role;
grant execute on function public.replace_registration_distribution_link(uuid,uuid) to authenticated;

create function public.count_pending_club_registrations(p_org uuid,p_team uuid default null,p_season uuid default null)
returns integer language sql stable security definer set search_path='' as $$
    select case when auth.uid() is not null
        and public.club_registration_pilot_enabled(p_org)
        and public.has_customer_communications_membership(p_org,true)
        then (select count(*)::integer
            from public.club_registration_submissions r
            join public.club_registration_links l on l.id=r.link_id
            where l.organisation_id=p_org
              and (p_team is null or l.team_id=p_team)
              and (p_season is null or l.season_id=p_season)
              and public.calendar_can_manage(p_org,l.team_id)
              and r.approved_at is null and r.review_state is null)
        end;
$$;
revoke all on function public.count_pending_club_registrations(uuid,uuid,uuid) from public,anon;
grant execute on function public.count_pending_club_registrations(uuid,uuid,uuid) to authenticated;

create function public.registration_link_requires_dob(p_link uuid)
returns boolean language sql stable security definer set search_path='' as $$
    select l.registration_mode <> 'adult' or l.minimum_age is not null or l.maximum_age is not null
        or lower(btrim(coalesce(t.age_group,''))) ~ '^(vets|veterans)([^a-z]|$)'
    from public.club_registration_links l
    join public.teams t on t.id=l.team_id and t.organisation_id=l.organisation_id
    where l.id=p_link;
$$;
revoke all on function public.registration_link_requires_dob(uuid) from public,anon,authenticated,service_role;

create function public.registration_review_requires_dob(p_org uuid,p_submission uuid)
returns boolean language sql stable security definer set search_path='' as $$
    select public.registration_link_requires_dob(l.id) or r.guardian_user_id is not null
    from public.club_registration_submissions r
    join public.club_registration_links l on l.id=r.link_id
    where r.id=p_submission and l.organisation_id=p_org
      and public.club_registration_pilot_enabled(p_org)
      and public.has_customer_communications_membership(p_org,true)
      and public.calendar_can_manage(p_org,l.team_id);
$$;
revoke all on function public.registration_review_requires_dob(uuid,uuid) from public,anon;
grant execute on function public.registration_review_requires_dob(uuid,uuid) to authenticated;

create or replace function public.require_registration_age_before_enrolment()
returns trigger language plpgsql security definer set search_path='' as $$
declare
    link public.club_registration_links;
    eligibility_age integer;
begin
    if new.member_id is null or old.member_id is not null then return new; end if;
    select * into strict link from public.club_registration_links where id=new.link_id;
    if new.date_of_birth is null then
        if public.registration_link_requires_dob(link.id) then
            raise exception 'Record the player''s date of birth to check the registration age requirements.' using errcode='22023';
        end if;
        if new.relationship_type is distinct from 'self'
            or new.public_authority_reviewed_by is distinct from auth.uid()
            or not exists(select from public.club_registration_manual_reviews m
                where m.submission_id=new.id and m.organisation_id=link.organisation_id
                  and m.reviewed_by=auth.uid() and m.resolution='new') then
            raise exception 'Authorised staff must confirm the player is 18 or over before approval.' using errcode='22023';
        end if;
    elsif link.registration_mode='adult' and new.date_of_birth>(current_date-interval '18 years')::date then
        raise exception 'For a player under 18, use a guardian registration link.' using errcode='22023';
    end if;
    if link.minimum_age is not null or link.maximum_age is not null then
        if new.date_of_birth>link.age_cutoff then
            raise exception 'The date of birth is after the eligibility cutoff.' using errcode='22023';
        end if;
        eligibility_age:=extract(year from age(link.age_cutoff,new.date_of_birth))::integer;
        if eligibility_age<link.minimum_age or eligibility_age>link.maximum_age then
            raise exception 'The player is outside the age range for this team.' using errcode='22023';
        end if;
    end if;
    return new;
end;
$$;

create table public.registration_review_email_outbox (
    submission_id uuid not null references public.club_registration_submissions(id) on delete cascade,
    recipient_id uuid not null references auth.users(id) on delete cascade,
    claimed_at timestamptz,
    sent_at timestamptz,
    primary key(submission_id,recipient_id)
);
alter table public.registration_review_email_outbox enable row level security;
revoke all on public.registration_review_email_outbox from public,anon,authenticated,service_role;

create function public.queue_registration_review_email()
returns trigger language plpgsql security definer set search_path='' as $$
begin
    if new.approved_at is null then
        insert into public.registration_review_email_outbox(submission_id,recipient_id)
        select new.id,m.user_id from public.club_registration_links l
        join public.communication_settings settings on settings.organisation_id=l.organisation_id and settings.email_enabled
        join public.organisation_memberships m on m.organisation_id=l.organisation_id and m.active and m.role='super_admin'
        join public.profiles p on p.id=m.user_id and p.active
        join auth.users u on u.id=m.user_id and u.email_confirmed_at is not null
        where l.id=new.link_id and public.club_registration_pilot_enabled(l.organisation_id)
        on conflict do nothing;
    end if;
    return new;
end;
$$;
revoke all on function public.queue_registration_review_email() from public,anon,authenticated,service_role;
create trigger queue_registration_review_email after insert on public.club_registration_submissions
for each row execute function public.queue_registration_review_email();

create function public.claim_registration_review_emails(p_submission uuid)
returns table (recipient_id uuid,email text,club text)
language sql security definer set search_path='' as $$
    update public.registration_review_email_outbox q set claimed_at=now()
    from public.club_registration_submissions r
    join public.club_registration_links l on l.id=r.link_id
    join public.organisations o on o.id=l.organisation_id and o.status='active'
    join public.communication_settings settings on settings.organisation_id=o.id and settings.email_enabled
    join public.organisation_memberships m on m.organisation_id=o.id and m.active and m.role='super_admin'
    join public.profiles p on p.id=m.user_id and p.active
    join auth.users u on u.id=m.user_id and u.email_confirmed_at is not null and u.email is not null
    where r.id=p_submission and q.submission_id=r.id and q.recipient_id=m.user_id
      and q.claimed_at is null and r.approved_at is null and r.review_state is null
      and r.submitted_at>now()-interval '24 hours'
      and public.club_registration_pilot_enabled(o.id)
    returning q.recipient_id,u.email::text,o.name::text;
$$;

create function public.list_pending_registration_review_emails()
returns setof uuid language sql stable security definer set search_path='' as $$
    select r.id
    from public.club_registration_submissions r
    join public.club_registration_links l on l.id=r.link_id
    join public.communication_settings settings on settings.organisation_id=l.organisation_id and settings.email_enabled
    where r.approved_at is null and r.review_state is null
      and r.submitted_at>now()-interval '24 hours'
      and public.club_registration_pilot_enabled(l.organisation_id)
      and exists (select from public.registration_review_email_outbox q
          join public.organisation_memberships m on m.user_id=q.recipient_id
            and m.organisation_id=l.organisation_id and m.active and m.role='super_admin'
          join public.profiles p on p.id=m.user_id and p.active
          join auth.users u on u.id=m.user_id and u.email_confirmed_at is not null and u.email is not null
          where q.submission_id=r.id and q.claimed_at is null)
    order by r.submitted_at
    limit 10;
$$;
revoke all on function public.list_pending_registration_review_emails() from public,anon,authenticated;
grant execute on function public.list_pending_registration_review_emails() to service_role;

create function public.finish_registration_review_email(p_submission uuid,p_recipient uuid)
returns void language sql security definer set search_path='' as $$
    update public.registration_review_email_outbox set sent_at=now()
    where submission_id=p_submission and recipient_id=p_recipient and claimed_at is not null and sent_at is null;
$$;
revoke all on function public.claim_registration_review_emails(uuid),public.finish_registration_review_email(uuid,uuid) from public,anon,authenticated;
grant execute on function public.claim_registration_review_emails(uuid),public.finish_registration_review_email(uuid,uuid) to service_role;

commit;
