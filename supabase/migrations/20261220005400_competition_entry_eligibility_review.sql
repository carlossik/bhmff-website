begin;

create table public.competition_entry_eligibility_cases (
    id uuid primary key default gen_random_uuid(),
    competition_id uuid not null references public.competitions(id),
    team_id uuid not null references public.teams(id),
    member_id uuid not null references public.club_squad_members(id),
    consent_version text not null check(length(btrim(consent_version)) between 1 and 80),
    consent_reference text not null check(length(btrim(consent_reference)) between 1 and 160),
    consent_recorded_at timestamptz not null,
    submitted_by uuid not null,
    submitted_at timestamptz not null default now(),
    rules_snapshot jsonb not null,
    withdrawn_at timestamptz
);
create unique index competition_entry_eligibility_active_case
    on public.competition_entry_eligibility_cases(competition_id,member_id) where withdrawn_at is null;
create table public.competition_entry_eligibility_decisions (
    id bigint generated always as identity primary key,
    case_id uuid not null references public.competition_entry_eligibility_cases(id),
    outcome text not null check(outcome in ('approved','exception_approved','correction_required','declined')),
    reason text not null check(length(btrim(reason)) between 1 and 500),
    decided_by uuid not null,
    decided_at timestamptz not null default now()
);
create index competition_entry_eligibility_decisions_case on public.competition_entry_eligibility_decisions(case_id,id desc);
alter table public.competition_entry_eligibility_cases enable row level security;
alter table public.competition_entry_eligibility_decisions enable row level security;
revoke all on public.competition_entry_eligibility_cases,public.competition_entry_eligibility_decisions from public,anon,authenticated,service_role;

create function public.competition_entry_eligibility_rules(p_competition uuid)
returns jsonb language sql stable security definer set search_path='' as $$
    select jsonb_build_object('category',eligibility_category,'sexCriterion',eligibility_sex_rule,
        'bornFrom',eligibility_born_from,'bornThrough',eligibility_born_through)
    from public.competitions where id=p_competition
$$;
revoke all on function public.competition_entry_eligibility_rules(uuid) from public,anon,authenticated,service_role;

-- Staff attest that independently obtained consent covers this entry and limited disclosure.
-- The consent reference stays in the source record and is omitted from all organiser output.
create function public.submit_competition_entry_eligibility(p_competition uuid,p_org uuid,p_member uuid,
    p_consent_version text,p_consent_reference text,p_consent_recorded_at timestamptz,p_attested boolean)
returns uuid language plpgsql security definer set search_path='' as $$
declare
    member_team uuid; result uuid;
begin
    if public.squad_participant_sex_scope(p_org,p_member) is null then
        raise exception 'Authorised club access required.' using errcode='42501';
    end if;
    if p_attested is distinct from true or p_consent_recorded_at is null or p_consent_recorded_at>now()
        or coalesce(length(btrim(p_consent_version)),0) not between 1 and 80
        or coalesce(length(btrim(p_consent_reference)),0) not between 1 and 160 then
        raise exception 'Attest to consent and record its version, reference and date.' using errcode='22023';
    end if;
    select team_id into strict member_team from public.club_squad_members where id=p_member and organisation_id=p_org;
    perform 1 from public.competition_teams where competition_id=p_competition and team_id=member_team for share;
    if not found then raise exception 'This team is not entered in the competition.' using errcode='22023'; end if;
    insert into public.competition_entry_eligibility_cases(competition_id,team_id,member_id,consent_version,consent_reference,
        consent_recorded_at,submitted_by,rules_snapshot)
    values(p_competition,member_team,p_member,btrim(p_consent_version),btrim(p_consent_reference),
        p_consent_recorded_at,auth.uid(),public.competition_entry_eligibility_rules(p_competition))
    returning id into result;
    return result;
end;
$$;

create function public.withdraw_competition_entry_eligibility(p_org uuid,p_case uuid)
returns boolean language plpgsql security definer set search_path='' as $$
begin
    update public.competition_entry_eligibility_cases c set withdrawn_at=clock_timestamp()
    where c.id=p_case and c.withdrawn_at is null and public.squad_participant_sex_scope(p_org,c.member_id) is not null;
    return found;
end;
$$;

create function public.review_competition_entry_eligibility(p_competition uuid,p_case uuid,p_outcome text,p_reason text)
returns void language plpgsql security definer set search_path='' as $$
declare entry public.competition_entry_eligibility_cases;
begin
    if not public.can_manage_competition_fixture(p_competition) then
        raise exception 'Competition organiser access required.' using errcode='42501';
    end if;
    if p_outcome is null or p_outcome not in ('approved','exception_approved','correction_required','declined')
       or coalesce(length(btrim(p_reason)),0) not between 1 and 500 then
        raise exception 'Choose an outcome and record the reason.' using errcode='22023';
    end if;
    select * into entry from public.competition_entry_eligibility_cases
    where id=p_case and competition_id=p_competition and withdrawn_at is null for update;
    if not found then raise exception 'The eligibility case is unavailable.' using errcode='42501'; end if;
    if entry.rules_snapshot is distinct from public.competition_entry_eligibility_rules(p_competition)
       or not exists(select from public.competition_teams where competition_id=p_competition and team_id=entry.team_id)
       or not exists(select from public.club_squad_members where id=entry.member_id and team_id=entry.team_id and active) then
        raise exception 'Entry or rules changed. Request a new club submission before deciding.' using errcode='22023';
    end if;
    insert into public.competition_entry_eligibility_decisions(case_id,outcome,reason,decided_by)
    values(p_case,p_outcome,btrim(p_reason),auth.uid());
end;
$$;

create function public.list_competition_entry_eligibility(p_competition uuid)
returns table(case_id uuid,team text,participant_reference text,submitted_at timestamptz,consent_version text,
    status text,decided_at timestamptz)
language plpgsql stable security definer set search_path='' as $$
begin
    if not public.can_manage_competition_fixture(p_competition) then
        raise exception 'Competition organiser access required.' using errcode='42501';
    end if;
    return query select c.id,t.name,left(c.member_id::text,8),c.submitted_at,c.consent_version,
        case when c.rules_snapshot is distinct from public.competition_entry_eligibility_rules(p_competition) then 'rules_changed'
            else coalesce(d.outcome,'awaiting_review') end,d.decided_at
    from public.competition_entry_eligibility_cases c
    join public.competition_teams ct on ct.competition_id=c.competition_id and ct.team_id=c.team_id
    join public.teams t on t.id=c.team_id
    join public.club_squad_members sm on sm.id=c.member_id and sm.team_id=c.team_id and sm.active
    left join lateral (select x.outcome,x.decided_at from public.competition_entry_eligibility_decisions x
        where x.case_id=c.id order by x.id desc limit 1) d on true
    where c.competition_id=p_competition and c.withdrawn_at is null
    order by t.name,c.submitted_at,c.id;
end;
$$;

revoke all on function public.submit_competition_entry_eligibility(uuid,uuid,uuid,text,text,timestamptz,boolean),
    public.withdraw_competition_entry_eligibility(uuid,uuid),public.review_competition_entry_eligibility(uuid,uuid,text,text),
    public.list_competition_entry_eligibility(uuid) from public,anon,service_role;
grant execute on function public.submit_competition_entry_eligibility(uuid,uuid,uuid,text,text,timestamptz,boolean),
    public.withdraw_competition_entry_eligibility(uuid,uuid),public.review_competition_entry_eligibility(uuid,uuid,text,text),
    public.list_competition_entry_eligibility(uuid) to authenticated;

create function public.list_club_competition_entry_eligibility(p_org uuid,p_member uuid)
returns table(competition_id uuid, competition_name text, case_id uuid)
language sql stable security definer set search_path='' as $$
    select c.id,c.name,e.id from public.club_squad_members m
    join public.competition_teams ct on ct.team_id=m.team_id
    join public.competitions c on c.id=ct.competition_id
    left join public.competition_entry_eligibility_cases e on e.competition_id=c.id and e.member_id=m.id and e.withdrawn_at is null
    where m.id=p_member and m.organisation_id=p_org and m.player_id=public.squad_participant_sex_scope(p_org,p_member)
      and c.status not in ('ARCHIVED','COMPLETED')
    order by c.name,c.id
$$;
revoke all on function public.list_club_competition_entry_eligibility(uuid,uuid) from public,anon,service_role;
grant execute on function public.list_club_competition_entry_eligibility(uuid,uuid) to authenticated;
commit;
