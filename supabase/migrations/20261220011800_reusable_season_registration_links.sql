begin;

-- Serialize creation even across repeatable-read transactions. Historical rows
-- are untouched. Only a new active reusable link is subject to this guard.
create table public.club_registration_reusable_slots (
    organisation_id uuid not null,
    team_id uuid not null,
    season_id uuid not null,
    revision bigint not null default 0,
    primary key (organisation_id,team_id,season_id)
);
alter table public.club_registration_reusable_slots enable row level security;
revoke all on public.club_registration_reusable_slots from public,anon,authenticated,service_role;

create table public.club_registration_reusable_tokens (
    link_id uuid primary key references public.club_registration_links(id),
    vault_id uuid not null unique references vault.secrets(id),
    saved_by uuid not null references auth.users(id),
    saved_at timestamptz not null default now()
);
alter table public.club_registration_reusable_tokens enable row level security;
revoke all on public.club_registration_reusable_tokens from public,anon,authenticated,service_role;

create function public.guard_reusable_registration_link()
returns trigger language plpgsql security definer set search_path='' as $$
begin
    if new.invite_email is not null or new.corrects_submission_id is not null then return new; end if;
    if tg_op='UPDATE' then
        if old.revoked_at is not null and new.revoked_at is null then
            raise exception 'A revoked registration link cannot be reactivated.' using errcode='22023';
        end if;
        if (new.organisation_id,new.team_id,new.season_id,new.invite_email,new.corrects_submission_id)
                is not distinct from (old.organisation_id,old.team_id,old.season_id,old.invite_email,old.corrects_submission_id)
            and old.revoked_at is null and old.used_at is null and old.expires_at>now() then return new; end if;
    end if;
    if new.revoked_at is not null or new.used_at is not null or new.expires_at<=now() then return new; end if;
    insert into public.club_registration_reusable_slots as slot(organisation_id,team_id,season_id)
        values(new.organisation_id,new.team_id,new.season_id)
        on conflict(organisation_id,team_id,season_id) do update set revision=slot.revision+1;
    if exists(select from public.club_registration_links l
        where (l.organisation_id,l.team_id,l.season_id)=(new.organisation_id,new.team_id,new.season_id)
          and l.id<>new.id and l.invite_email is null and l.corrects_submission_id is null
          and l.revoked_at is null and l.used_at is null and l.expires_at>now()) then
        raise exception 'An active reusable link already exists. Copy the original link.' using errcode='23505';
    end if;
    return new;
end;
$$;
revoke all on function public.guard_reusable_registration_link() from public,anon,authenticated,service_role;
create trigger guard_reusable_registration_link before insert or update of organisation_id,team_id,season_id,
    invite_email,corrects_submission_id,expires_at,used_at,revoked_at on public.club_registration_links
for each row execute function public.guard_reusable_registration_link();

create function public.read_reusable_registration_link(p_org uuid,p_link uuid,p_original_secret text default null)
returns table(link_id uuid,secret text)
language plpgsql security definer set search_path='' as $$
declare link public.club_registration_links; token text; stored uuid;
begin
    if auth.uid() is null or not public.club_registration_pilot_enabled(p_org)
       or not public.has_customer_communications_membership(p_org,true) then
        raise insufficient_privilege using message='Club registration access is required.';
    end if;
    select l.* into link from public.club_registration_links l where l.id=p_link and l.organisation_id=p_org
      and l.invite_email is null and l.corrects_submission_id is null and l.revoked_at is null and l.used_at is null
      and l.expires_at>now() and public.calendar_can_manage(p_org,l.team_id)
      and public.club_registration_scope_active(p_org,l.team_id,l.season_id) for update;
    if not found then raise insufficient_privilege using message='Reusable registration link is unavailable.'; end if;
    if p_original_secret is not null and
        (p_original_secret !~ '^[a-f0-9]{64}$' or link.token_hash<>extensions.digest(p_original_secret,'sha256')) then
        raise exception 'The original URL does not match this registration link.' using errcode='22023';
    end if;
    select t.vault_id into stored from public.club_registration_reusable_tokens t where t.link_id=link.id;
    if stored is null and p_original_secret is not null then
        stored:=vault.create_secret(p_original_secret,null,'Reusable club registration capability');
        insert into public.club_registration_reusable_tokens(link_id,vault_id,saved_by) values(link.id,stored,auth.uid());
    end if;
    if stored is not null then
        select s.decrypted_secret into token from vault.decrypted_secrets s where s.id=stored;
        if token is null or link.token_hash<>extensions.digest(token,'sha256') then
            raise exception 'Saved registration link could not be read.' using errcode='22023';
        end if;
    end if;
    return query select link.id,token;
end;
$$;

create function public.get_or_create_reusable_registration_link(p_org uuid,p_team uuid,p_season uuid,p_mode text)
returns table(link_id uuid,secret text)
language plpgsql security definer set search_path='' as $$
declare active_links uuid[]; expiry timestamptz; issued record;
begin
    if auth.uid() is null or not public.club_registration_pilot_enabled(p_org)
       or not public.has_customer_communications_membership(p_org,true)
       or not public.calendar_can_manage(p_org,p_team)
       or not public.club_registration_scope_active(p_org,p_team,p_season) then
        raise insufficient_privilege using message='Club registration access is required.';
    end if;
    insert into public.club_registration_reusable_slots as slot(organisation_id,team_id,season_id)
        values(p_org,p_team,p_season)
        on conflict(organisation_id,team_id,season_id) do update set revision=slot.revision+1;
    select array_agg(l.id) into active_links from public.club_registration_links l
    where (l.organisation_id,l.team_id,l.season_id)=(p_org,p_team,p_season)
      and l.invite_email is null and l.corrects_submission_id is null
      and l.revoked_at is null and l.used_at is null and l.expires_at>now();
    if cardinality(active_links)>1 then
        raise exception 'Multiple existing links are active. Review distributed links before revoking any.' using errcode='22023';
    end if;
    if cardinality(active_links)=1 then
        return query select i.link_id,i.secret from public.read_reusable_registration_link(p_org,active_links[1]) i;
        return;
    end if;
    select (s.end_date+1)::timestamp at time zone 'Europe/London'
        into strict expiry from public.club_seasons s where s.id=p_season and s.organisation_id=p_org;
    if expiry is null or expiry<=now() then
        raise exception 'Set a future season end date before creating a reusable registration link.' using errcode='22023';
    end if;
    -- Keep the older issuer's 30-day cap for individual invitations and
    -- extend only this newly created reusable link in the same transaction.
    select * into strict issued from public.issue_configured_registration_link(
        p_org,p_team,p_season,least(expiry,now()+interval '30 days'),p_mode);
    update public.club_registration_links l set expires_at=expiry
    where l.id=issued.link_id and l.invite_email is null and l.corrects_submission_id is null;
    return query select i.link_id,i.secret from public.read_reusable_registration_link(p_org,issued.link_id,issued.secret) i;
end;
$$;
revoke all on function public.read_reusable_registration_link(uuid,uuid,text),
    public.get_or_create_reusable_registration_link(uuid,uuid,uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.read_reusable_registration_link(uuid,uuid,text),
    public.get_or_create_reusable_registration_link(uuid,uuid,uuid,text) to authenticated;

commit;
