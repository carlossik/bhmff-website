begin;

create table public.player_identifier_schemes (
    code text primary key,
    sport text not null,
    governing_body text not null,
    label text not null,
    guidance_url text
);
insert into public.player_identifier_schemes values
    ('fa-fan','football','The Football Association','FA Number (FAN)','https://myaccount.thefa.com');

create table public.club_player_identifier_settings (
    organisation_id uuid primary key references public.organisations(id),
    scheme text not null references public.player_identifier_schemes(code),
    enabled boolean not null default false
);
create table public.team_player_identifier_overrides (
    team_id uuid primary key references public.teams(id),
    enabled boolean not null
);
create table public.registration_player_identifiers (
    submission_id uuid primary key references public.club_registration_submissions(id),
    scheme text not null references public.player_identifier_schemes(code),
    value text not null check (value ~ '^[A-Za-z0-9][A-Za-z0-9 ._/-]{0,63}$')
);
create table public.player_external_identifiers (
    organisation_id uuid not null references public.organisations(id),
    player_id uuid not null references public.club_players(id),
    scheme text not null references public.player_identifier_schemes(code),
    value text not null check (value ~ '^[A-Za-z0-9][A-Za-z0-9 ._/-]{0,63}$'),
    checked_by uuid references auth.users(id),
    checked_at timestamptz,
    primary key (organisation_id,player_id,scheme)
);
create unique index player_external_identifier_unique
    on public.player_external_identifiers (organisation_id,scheme,lower(value));
create table public.player_external_identifier_history (
    id bigint generated always as identity primary key,
    organisation_id uuid not null references public.organisations(id),
    player_id uuid not null references public.club_players(id),
    scheme text not null references public.player_identifier_schemes(code),
    previous_value text,
    new_value text,
    checked boolean not null,
    actor uuid,
    changed_at timestamptz not null default clock_timestamp()
);

alter table public.player_identifier_schemes enable row level security;
alter table public.club_player_identifier_settings enable row level security;
alter table public.team_player_identifier_overrides enable row level security;
alter table public.registration_player_identifiers enable row level security;
alter table public.player_external_identifiers enable row level security;
alter table public.player_external_identifier_history enable row level security;
revoke all on public.player_identifier_schemes, public.club_player_identifier_settings, public.team_player_identifier_overrides,
    public.registration_player_identifiers, public.player_external_identifiers,
    public.player_external_identifier_history from public, anon, authenticated, service_role;

create function public.can_manage_player_identifiers(p_org uuid)
returns boolean language sql stable security definer set search_path='' as $$
    select exists (
        select 1 from public.organisation_memberships m
        join public.profiles p on p.id=m.user_id and p.active
        where m.organisation_id=p_org and m.user_id=auth.uid() and m.active
          and m.role in ('super_admin','competition_manager')
    )
$$;

create function public.effective_player_identifier_scheme(p_org uuid,p_team uuid)
returns text language sql stable security definer set search_path='' as $$
    select s.code
    from public.organisations o
    join public.teams t on t.organisation_id=o.id and t.id=p_team
    join public.club_player_identifier_settings cfg on cfg.organisation_id=o.id
    join public.player_identifier_schemes s on s.code=cfg.scheme
    left join public.team_player_identifier_overrides team on team.team_id=t.id
    where o.id=p_org and coalesce(nullif(lower(btrim(o.sport)),''),s.sport)=s.sport
      and coalesce(team.enabled,cfg.enabled)
$$;

create function public.can_configure_player_identifiers(p_org uuid)
returns boolean language sql stable security definer set search_path='' as $$
    select exists (
        select 1 from public.organisation_memberships m
        join public.profiles p on p.id=m.user_id and p.active
        join public.organisations o on o.id=m.organisation_id and o.organisation_type='club'
        where m.organisation_id=p_org and m.user_id=auth.uid() and m.active and m.role='super_admin'
    )
$$;

create function public.player_identifier_settings(p_org uuid)
returns jsonb language sql stable security definer set search_path='' as $$
    select jsonb_build_object(
        'scheme',cfg.scheme,'enabled',coalesce(cfg.enabled,false),
        'schemes',coalesce((
            select jsonb_agg(jsonb_build_object('code',s.code,'label',s.label,'sport',s.sport) order by s.label)
            from public.player_identifier_schemes s
            where coalesce(nullif(lower(btrim(o.sport)),''),s.sport)=s.sport
        ),'[]'::jsonb),
        'teams',coalesce((
            select jsonb_agg(jsonb_build_object('id',t.id,'name',t.name,'enabled',team.enabled) order by t.name,t.id)
            from public.teams t left join public.team_player_identifier_overrides team on team.team_id=t.id
            where t.organisation_id=o.id
        ),'[]'::jsonb)
    )
    from public.organisations o
    left join public.club_player_identifier_settings cfg on cfg.organisation_id=o.id
    where o.id=p_org and public.can_configure_player_identifiers(p_org)
$$;

create function public.set_player_identifier_settings(p_org uuid,p_scheme text,p_enabled boolean,p_overrides jsonb)
returns void language plpgsql security definer set search_path='' as $$
begin
    if not public.can_configure_player_identifiers(p_org) then
        raise exception 'Only an authorised club administrator can manage identifier settings.' using errcode='42501';
    end if;
    perform 1 from public.organisations where id=p_org for update;
    if p_enabled is null or jsonb_typeof(p_overrides) is distinct from 'array'
        or not exists (
            select 1 from public.player_identifier_schemes s
            join public.organisations o on o.id=p_org
            where s.code=p_scheme and coalesce(nullif(lower(btrim(o.sport)),''),s.sport)=s.sport
        ) or exists (
            select 1 from jsonb_to_recordset(p_overrides) as input(id uuid,enabled boolean)
            where input.enabled is null or not exists (
                select 1 from public.teams t where t.id=input.id and t.organisation_id=p_org
            )
        ) then
        raise exception 'Select a compatible scheme and valid teams in this club.' using errcode='22023';
    end if;
    insert into public.club_player_identifier_settings values(p_org,p_scheme,p_enabled)
    on conflict(organisation_id) do update set scheme=excluded.scheme,enabled=excluded.enabled;
    delete from public.team_player_identifier_overrides x using public.teams t
        where x.team_id=t.id and t.organisation_id=p_org;
    insert into public.team_player_identifier_overrides(team_id,enabled)
        select input.id,input.enabled from jsonb_to_recordset(p_overrides) as input(id uuid,enabled boolean);
end
$$;

create function public.team_player_identifier_scheme(p_org uuid,p_team uuid)
returns jsonb language sql stable security definer set search_path='' as $$
    select to_jsonb(s)
    from public.player_identifier_schemes s
    where s.code=public.effective_player_identifier_scheme(p_org,p_team)
      and public.can_manage_player_identifiers(p_org)
$$;

create function public.registration_player_identifier_scheme(p_secret text)
returns jsonb language sql stable security definer set search_path='' as $$
    select to_jsonb(s)
    from public.club_registration_links l
    join public.player_identifier_schemes s on s.code=public.effective_player_identifier_scheme(l.organisation_id,l.team_id)
    where p_secret ~ '^[a-f0-9]{64}$' and l.token_hash=extensions.digest(p_secret,'sha256')
      and l.revoked_at is null and l.expires_at>now()
      and public.club_registration_pilot_enabled(l.organisation_id)
      and public.club_registration_scope_active(l.organisation_id,l.team_id,l.season_id)
$$;

create function public.capture_registration_external_identifier(p_submission uuid,p_secret text,p_value text)
returns void language plpgsql security definer set search_path='' as $$
declare v_scheme text;
begin
    if nullif(btrim(p_value),'') is null then return; end if;
    select public.effective_player_identifier_scheme(l.organisation_id,l.team_id) into strict v_scheme
    from public.club_registration_submissions r
    join public.club_registration_links l on l.id=r.link_id
    where r.id=p_submission and l.token_hash=extensions.digest(p_secret,'sha256');
    -- Replaying a previous submission must not attach a newly provided identifier.
    if not exists (select 1 from public.club_registration_submissions r
        where r.id=p_submission and r.xmin=pg_current_xact_id()::xid) then return; end if;
    if v_scheme is null then return; end if;
    insert into public.registration_player_identifiers values(p_submission,v_scheme,btrim(p_value))
    on conflict (submission_id) do nothing;
    if not found and not exists (
        select 1 from public.registration_player_identifiers i
        where i.submission_id=p_submission and i.scheme=v_scheme and i.value=btrim(p_value)
    ) then raise exception 'This application already has a different identifier. Use the correction workflow.'; end if;
end
$$;

create function public.read_registration_external_identifier(p_org uuid,p_submission uuid)
returns jsonb language sql stable security definer set search_path='' as $$
    select jsonb_build_object('label',s.label,'value',i.value,'conflict',exists(
        select 1 from public.player_external_identifiers x
        where x.organisation_id=p_org and x.scheme=i.scheme and lower(x.value)=lower(i.value)
          and x.player_id is distinct from m.player_id
    ))
    from public.registration_player_identifiers i
    join public.player_identifier_schemes s on s.code=i.scheme
    join public.club_registration_submissions r on r.id=i.submission_id
    join public.club_registration_links l on l.id=r.link_id and l.organisation_id=p_org
    left join public.club_squad_members m on m.id=r.member_id and m.organisation_id=p_org
    where r.id=p_submission and public.can_manage_player_identifiers(p_org)
$$;

create function public.assign_registration_external_identifier(p_submission uuid)
returns void language plpgsql security definer set search_path='' as $$
declare target record;
begin
    select i.scheme,i.value,m.organisation_id,m.player_id into target
    from public.registration_player_identifiers i
    join public.club_registration_submissions r on r.id=i.submission_id
    join public.club_registration_links l on l.id=r.link_id
    join public.club_squad_members m on m.id=r.member_id and m.organisation_id=l.organisation_id
    where r.id=p_submission;
    if not found then return; end if;
    insert into public.player_external_identifiers(organisation_id,player_id,scheme,value)
    values(target.organisation_id,target.player_id,target.scheme,target.value) on conflict do nothing;
    if found then
        insert into public.player_external_identifier_history(organisation_id,player_id,scheme,new_value,checked,actor)
        values(target.organisation_id,target.player_id,target.scheme,target.value,false,auth.uid());
    end if;
end
$$;

create function public.attach_registration_external_identifier()
returns trigger language plpgsql security definer set search_path='' as $$
begin
    perform public.assign_registration_external_identifier(new.id);
    return new;
end
$$;
create trigger attach_registration_external_identifier
after update of member_id on public.club_registration_submissions
for each row when(old.member_id is null and new.member_id is not null)
execute function public.attach_registration_external_identifier();

-- Verified-guardian enrolment can precede identifier capture in the same transaction.
create function public.attach_already_enrolled_external_identifier()
returns trigger language plpgsql security definer set search_path='' as $$
begin
    perform public.assign_registration_external_identifier(new.submission_id);
    return new;
end
$$;
create trigger attach_already_enrolled_external_identifier
after insert on public.registration_player_identifiers for each row
execute function public.attach_already_enrolled_external_identifier();

create function public.read_squad_external_identifier(p_org uuid,p_member uuid)
returns jsonb language sql stable security definer set search_path='' as $$
    select to_jsonb(s) || jsonb_build_object('value',i.value,'checked',i.checked_at is not null)
    from public.club_squad_members m
    join public.player_identifier_schemes s on s.code=public.effective_player_identifier_scheme(m.organisation_id,m.team_id)
    left join public.player_external_identifiers i on i.organisation_id=m.organisation_id and i.player_id=m.player_id and i.scheme=s.code
    where m.id=p_member and m.organisation_id=p_org and public.can_manage_player_identifiers(p_org)
$$;

create function public.save_squad_external_identifier(p_org uuid,p_member uuid,p_value text,p_checked boolean)
returns void language plpgsql security definer set search_path='' as $$
declare
    m public.club_squad_members;
    v_scheme text;
    v_previous text;
    v_value text:=nullif(btrim(p_value),'');
begin
    select * into strict m from public.club_squad_members where id=p_member and organisation_id=p_org
        and public.can_manage_player_identifiers(p_org) for update;
    v_scheme:=public.effective_player_identifier_scheme(p_org,m.team_id);
    if v_scheme is null then raise exception 'No identifier scheme is enabled for this team.' using errcode='22023'; end if;
    perform pg_advisory_xact_lock(hashtextextended(m.player_id::text,0));
    select value into v_previous from public.player_external_identifiers
        where organisation_id=p_org and player_id=m.player_id and scheme=v_scheme;
    if v_value is null then
        delete from public.player_external_identifiers where organisation_id=p_org and player_id=m.player_id and scheme=v_scheme;
    else
        insert into public.player_external_identifiers values (p_org,m.player_id,v_scheme,v_value,
            case when p_checked then auth.uid() end,case when p_checked then now() end)
        on conflict (organisation_id,player_id,scheme) do update set
            value=excluded.value,checked_by=excluded.checked_by,checked_at=excluded.checked_at;
    end if;
    insert into public.player_external_identifier_history(organisation_id,player_id,scheme,previous_value,new_value,checked,actor)
    values(p_org,m.player_id,v_scheme,v_previous,v_value,coalesce(p_checked,false) and v_value is not null,auth.uid());
exception when unique_violation then
    raise exception 'This identifier is already assigned to a player in this club. Review the records before changing it.' using errcode='23505';
end
$$;

revoke all on function public.effective_player_identifier_scheme(uuid,uuid),public.can_configure_player_identifiers(uuid),
    public.player_identifier_settings(uuid),public.set_player_identifier_settings(uuid,text,boolean,jsonb),public.can_manage_player_identifiers(uuid),public.team_player_identifier_scheme(uuid,uuid),
    public.registration_player_identifier_scheme(text),public.capture_registration_external_identifier(uuid,text,text),
    public.read_registration_external_identifier(uuid,uuid),public.attach_registration_external_identifier(),
    public.attach_already_enrolled_external_identifier(),public.assign_registration_external_identifier(uuid),public.read_squad_external_identifier(uuid,uuid),
    public.save_squad_external_identifier(uuid,uuid,text,boolean) from public,anon,authenticated,service_role;
grant execute on function public.registration_player_identifier_scheme(text) to anon,authenticated;
grant execute on function public.player_identifier_settings(uuid),public.set_player_identifier_settings(uuid,text,boolean,jsonb),
    public.team_player_identifier_scheme(uuid,uuid),
    public.read_registration_external_identifier(uuid,uuid),public.read_squad_external_identifier(uuid,uuid),
    public.save_squad_external_identifier(uuid,uuid,text,boolean) to authenticated;

create function public.submit_public_registration_with_external_identifier(
    p_sex text,p_secret text,p_request uuid,p_declaration uuid,p_first text,p_last text,p_dob date,
    p_guardian text,p_applicant_email text,p_mobile text,p_relationship text,p_signature text,p_authority boolean,
    p_email_consent boolean,p_whatsapp_consent boolean,p_publicity boolean,p_preferred_channel text,p_alternative_whatsapp text,p_details jsonb,p_identifier text default null
) returns uuid language plpgsql security definer set search_path='' as $$
declare receipt uuid;
begin
    receipt:=public.submit_public_registration_with_participant_sex(p_sex,p_secret,p_request,p_declaration,p_first,p_last,p_dob,p_guardian,p_applicant_email,p_mobile,p_relationship,p_signature,p_authority,p_email_consent,p_whatsapp_consent,p_publicity,p_preferred_channel,p_alternative_whatsapp,p_details);
    perform public.capture_registration_external_identifier(receipt,p_secret,p_identifier);
    return receipt;
end
$$;
revoke all on function public.submit_public_registration_with_external_identifier(text,text,uuid,uuid,text,text,date,text,text,text,text,text,boolean,boolean,boolean,boolean,text,text,jsonb,text) from public,anon,authenticated,service_role;
grant execute on function public.submit_public_registration_with_external_identifier(text,text,uuid,uuid,text,text,date,text,text,text,text,text,boolean,boolean,boolean,boolean,text,text,jsonb,text) to anon,authenticated;

create function public.submit_individual_registration_with_external_identifier(
    p_sex text,p_applicant_email text,p_secret text,p_request uuid,p_declaration uuid,p_first text,p_last text,p_dob date,
    p_guardian text,p_mobile text,p_relationship text,p_signature text,p_authority boolean,
    p_email_consent boolean,p_whatsapp_consent boolean,p_publicity boolean,p_preferred_channel text,p_alternative_whatsapp text,p_identifier text default null
) returns uuid language plpgsql security definer set search_path='' as $$
declare receipt uuid;
begin
    receipt:=public.submit_individual_registration_with_participant_sex(p_sex,p_applicant_email,p_secret,p_request,p_declaration,p_first,p_last,p_dob,p_guardian,p_mobile,p_relationship,p_signature,p_authority,p_email_consent,p_whatsapp_consent,p_publicity,p_preferred_channel,p_alternative_whatsapp);
    perform public.capture_registration_external_identifier(receipt,p_secret,p_identifier);
    return receipt;
end
$$;
revoke all on function public.submit_individual_registration_with_external_identifier(text,text,text,uuid,uuid,text,text,date,text,text,text,text,boolean,boolean,boolean,boolean,text,text,text) from public,anon,authenticated,service_role;
grant execute on function public.submit_individual_registration_with_external_identifier(text,text,text,uuid,uuid,text,text,date,text,text,text,text,boolean,boolean,boolean,boolean,text,text,text) to authenticated;

create function public.save_squad_registration_with_external_identifier(
    p_org uuid,p_season uuid,p_team uuid,p_member uuid,p_player jsonb,p_age text,p_guardians jsonb,p_sex text,p_identifier text
) returns uuid language plpgsql security invoker set search_path='' as $$
declare member_id uuid;
begin
    member_id:=public.save_squad_registration_with_participant_sex(p_org,p_season,p_team,p_member,p_player,p_age,p_guardians,p_sex);
    if nullif(btrim(p_identifier),'') is not null then
        perform public.save_squad_external_identifier(p_org,member_id,p_identifier,false);
    end if;
    return member_id;
end
$$;
revoke all on function public.save_squad_registration_with_external_identifier(uuid,uuid,uuid,uuid,jsonb,text,jsonb,text,text)
    from public,anon,authenticated,service_role;
grant execute on function public.save_squad_registration_with_external_identifier(uuid,uuid,uuid,uuid,jsonb,text,jsonb,text,text)
    to authenticated;

commit;
