begin;

-- Age-policy discrepancies are admissible at intake. Approval and competition
-- eligibility still enforce their existing rules.
do $migration$
declare
    definition text;
    start_at integer;
    stop_at integer;
    auto_marker constant text := 'if registration_link.auto_register and not exists(';
    public_rpc constant regprocedure := 'public.submit_public_club_registration(text,uuid,uuid,text,text,date,text,text,text,text,text,boolean,boolean,boolean,boolean,text,text,jsonb)'::regprocedure;
    individual_rpc constant regprocedure := 'public.submit_club_registration(text,uuid,uuid,text,text,date,text,text,text,text,boolean,boolean,boolean,boolean,text,text)'::regprocedure;
begin
    definition := replace(pg_get_functiondef(public_rpc),chr(13),'');
    start_at := strpos(definition,'    if link.minimum_age is not null or link.maximum_age is not null then');
    stop_at := strpos(definition,'    if jsonb_typeof(p_details) is distinct from');
    if start_at=0 or stop_at<=start_at then raise exception 'Public intake age block has changed'; end if;
    definition := overlay(definition placing $patch$
    if public.registration_link_requires_dob(link.id) and p_dob is null then
        raise exception 'Enter a date of birth for the age check.' using errcode='22023';
    end if;
$patch$ from start_at for stop_at-start_at);
    execute definition;

    definition := replace(pg_get_functiondef(individual_rpc),chr(13),'');
    start_at := strpos(definition,'    if registration_link.minimum_age is not null or registration_link.maximum_age is not null then');
    stop_at := strpos(definition,'    perform pg_advisory_xact_lock(');
    if start_at=0 or stop_at<=start_at or strpos(definition,auto_marker)=0 then
        raise exception 'Individual intake age checks have changed';
    end if;
    definition := overlay(definition placing $patch$
    if public.registration_link_requires_dob(registration_link.id) and p_dob is null then
        raise exception 'Enter a date of birth for the age check.' using errcode='22023';
    end if;
$patch$ from start_at for stop_at-start_at);
    execute replace(definition, auto_marker, $patch$
    if registration_link.auto_register and (
        (registration_link.minimum_age is null and registration_link.maximum_age is null)
        or (p_dob<=registration_link.age_cutoff
            and (registration_link.minimum_age is null or extract(year from age(registration_link.age_cutoff,p_dob))>=registration_link.minimum_age)
            and (registration_link.maximum_age is null or extract(year from age(registration_link.age_cutoff,p_dob))<=registration_link.maximum_age))
    ) and not exists($patch$);
end
$migration$;

create function public.registration_review_age_policy(p_org uuid,p_submission uuid)
returns jsonb language sql stable security definer set search_path='' as $$
    select jsonb_build_object('minimumAge',l.minimum_age,'maximumAge',l.maximum_age,'ageCutoff',l.age_cutoff)
    from public.club_registration_submissions r
    join public.club_registration_links l on l.id=r.link_id
    where r.id=p_submission and l.organisation_id=p_org
      and public.club_registration_pilot_enabled(p_org)
      and public.has_customer_communications_membership(p_org,true)
      and public.calendar_can_manage(p_org,l.team_id);
$$;
revoke all on function public.registration_review_age_policy(uuid,uuid) from public,anon;
grant execute on function public.registration_review_age_policy(uuid,uuid) to authenticated;


create table public.club_registration_team_age_policies (
    team_id uuid primary key references public.teams(id) on delete cascade,
    minimum_age integer check (minimum_age between 0 and 110),
    maximum_age integer check (maximum_age between 0 and 110),
    reference_date date not null,
    check (minimum_age is not null or maximum_age is not null),
    check (maximum_age >= minimum_age)
);
create table public.club_registration_active_declarations (
    organisation_id uuid primary key references public.organisations(id) on delete cascade,
    declaration_id uuid not null references public.club_registration_declarations(id)
);
alter table public.club_registration_team_age_policies enable row level security;
alter table public.club_registration_active_declarations enable row level security;
revoke all on public.club_registration_team_age_policies,public.club_registration_active_declarations from public,anon,authenticated;

create function public.set_registration_team_age_policy(p_org uuid,p_team uuid,p_min integer,p_max integer,p_reference date)
returns void language plpgsql security definer set search_path='' as $$
begin
    if not public.club_registration_pilot_enabled(p_org) or not public.has_customer_communications_membership(p_org,true)
        or not public.calendar_can_manage(p_org,p_team) then
        raise exception 'Team registration administrator access required.' using errcode='42501';
    end if;
    if p_min is null and p_max is null then
        delete from public.club_registration_team_age_policies where team_id=p_team;
    else
        if p_reference is null or p_min not between 0 and 110 or p_max not between 0 and 110 or p_min>p_max then
            raise exception 'Enter valid age limits and a reference date.' using errcode='22023';
        end if;
        insert into public.club_registration_team_age_policies values(p_team,p_min,p_max,p_reference)
        on conflict(team_id) do update set minimum_age=excluded.minimum_age,maximum_age=excluded.maximum_age,reference_date=excluded.reference_date;
    end if;
end;
$$;

create function public.set_active_registration_declaration(p_org uuid,p_declaration uuid)
returns void language plpgsql security definer set search_path='' as $$
begin
    if not public.club_registration_pilot_enabled(p_org) or not public.has_customer_communications_membership(p_org,true)
        or not exists(select from public.club_registration_declarations d where d.organisation_id=p_org and d.id=p_declaration) then
        raise exception 'Club declaration access required.' using errcode='42501';
    end if;
    insert into public.club_registration_active_declarations values(p_org,p_declaration)
    on conflict(organisation_id) do update set declaration_id=excluded.declaration_id;
end;
$$;

create function public.registration_link_setup(p_org uuid,p_team uuid)
returns jsonb language sql stable security definer set search_path='' as $$
    select jsonb_build_object('mode',case when lower(btrim(t.age_group)) in ('adult','adults','senior','seniors','vets','veterans','open age','open-age') then 'adult' else 'youth' end,
        'minimumAge',a.minimum_age,'maximumAge',a.maximum_age,'ageCutoff',a.reference_date,'declaration',d.id,'declarationVersion',d.version)
    from public.teams t left join public.club_registration_team_age_policies a on a.team_id=t.id
    left join public.club_registration_declarations d on d.organisation_id=p_org and d.id=coalesce(
        (select declaration_id from public.club_registration_active_declarations where organisation_id=p_org),
        (select (array_agg(d1.id))[1] from public.club_registration_declarations d1 where d1.organisation_id=p_org having count(*)=1))
    where t.id=p_team and t.organisation_id=p_org
      and public.club_registration_pilot_enabled(p_org) and public.has_customer_communications_membership(p_org,true)
      and public.calendar_can_manage(p_org,p_team);
$$;

create function public.issue_configured_registration_link(p_org uuid,p_team uuid,p_season uuid,p_expires_at timestamptz,p_mode text,p_email text default null,p_auto boolean default false)
returns table(link_id uuid,secret text) language plpgsql security invoker set search_path='' as $$
declare setup jsonb;
begin
    setup:=public.registration_link_setup(p_org,p_team);
    if setup is null then raise exception 'Team registration access required.' using errcode='42501'; end if;
    if setup->>'declaration' is null then
        raise exception 'Set an active club declaration in Registrations before creating a link.' using errcode='22023';
    end if;
    return query select i.link_id,i.secret from public.issue_club_registration_with_eligibility(
        p_org,p_team,p_season,(setup->>'declaration')::uuid,p_expires_at,p_email,
        coalesce(p_auto,false) and nullif(btrim(p_email),'') is not null and p_mode='youth'
            and public.club_registration_approval_default(p_org)='verified_individual',
        p_mode,
        (setup->>'minimumAge')::integer,(setup->>'maximumAge')::integer,(setup->>'ageCutoff')::date) i;
end;
$$;
revoke all on function public.set_registration_team_age_policy(uuid,uuid,integer,integer,date),
    public.set_active_registration_declaration(uuid,uuid),public.registration_link_setup(uuid,uuid),
    public.issue_configured_registration_link(uuid,uuid,uuid,timestamptz,text,text,boolean) from public,anon;
grant execute on function public.set_registration_team_age_policy(uuid,uuid,integer,integer,date),
    public.set_active_registration_declaration(uuid,uuid),public.registration_link_setup(uuid,uuid),
    public.issue_configured_registration_link(uuid,uuid,uuid,timestamptz,text,text,boolean) to authenticated;


-- Reuse a capability still in the composer's memory after checking its hashed
-- token and source. No historical token is recoverable.
do $migration$
declare definition text;
    marker constant text := '    if source.invite_email is null then';
begin
    definition:=replace(pg_get_functiondef('public.prepare_registration_distribution(uuid,uuid,text,text,text,boolean,uuid,boolean)'::regprocedure),chr(13),'');
    if strpos(definition,marker)=0 then raise exception 'Registration distribution has changed'; end if;
    execute replace(definition,marker,$patch$
    if source.invite_email is null and p_secret ~ '^[a-f0-9]{64}$' then
        select l.id into invitation_id from public.club_registration_links l
        where l.organisation_id=p_org and l.team_id=source.team_id and l.season_id=source.season_id
          and l.token_hash=extensions.digest(p_secret,'sha256') and l.revoked_at is null
          and l.used_at is null and l.expires_at>now()
          and (l.id=source.id or exists(select from public.club_registration_distribution d
               where d.organisation_id=p_org and d.source_link_id=source.id
                 and d.invitation_link_id=l.id and d.actor_id=auth.uid()));
        if invitation_id is null then
            raise exception 'This previously prepared registration link is unavailable.' using errcode='22023';
        end if;
        secret:=p_secret;
    elsif source.invite_email is null then$patch$);
end;
$migration$;

create function public.list_registration_distribution_history(p_org uuid,p_source uuid)
returns table(id uuid,channel text,recipient text,staff_name text,status text,created_at timestamptz,completed boolean)
language sql stable security definer set search_path='' as $$
    select d.id,d.channel,d.recipient,coalesce(nullif(btrim(p.full_name),''),'Club staff'),d.status,d.created_at,d.completed
    from public.list_registration_distributions(p_org,p_source) d
    left join public.profiles p on p.id=d.actor_id;
$$;
revoke all on function public.list_registration_distribution_history(uuid,uuid) from public,anon;
grant execute on function public.list_registration_distribution_history(uuid,uuid) to authenticated;


create or replace function public.get_registration_context_with_category(p_secret text)
returns jsonb language sql stable security definer set search_path='' as $$
    select public.get_public_registration_context(p_secret) ||
        jsonb_build_object('eligibilityCategory',t.eligibility_category,
            'theme',jsonb_build_object('primary_colour',o.primary_colour,'accent_colour',o.accent_colour,
                'secondary_colour',o.secondary_colour),
            'dateOfBirthRequired',public.registration_link_requires_dob(l.id))
    from public.club_registration_links l
    join public.teams t on t.id=l.team_id and t.organisation_id=l.organisation_id
    join public.organisations o on o.id=l.organisation_id
    where p_secret ~ '^[a-f0-9]{64}$' and l.token_hash=extensions.digest(p_secret,'sha256')
$$;

commit;
