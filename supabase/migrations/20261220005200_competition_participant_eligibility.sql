begin;

alter table public.competitions
    add column eligibility_sex_rule text check (eligibility_sex_rule in ('male','female')),
    add column eligibility_born_from date,
    add column eligibility_born_through date,
    add constraint competition_eligibility_birth_range check (eligibility_born_from<=eligibility_born_through);

-- This check requires authority for both the competition and the source club.
-- An organiser-only cross-club consent and evidence workflow is a separate entry workstream.
create function public.check_competition_participant_eligibility(p_competition uuid,p_org uuid,p_member uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
    player uuid := public.squad_participant_sex_scope(p_org,p_member);
    rules public.competitions;
    entered_team uuid;
    participant_sex text;
    birth date;
    reasons text[] := array[]::text[];
begin
    if player is null or not public.can_manage_competition_fixture(p_competition) then
        raise exception 'Competition and club staff access required.' using errcode='42501';
    end if;
    select * into strict rules from public.competitions where id=p_competition;
    select team_id into entered_team from public.club_squad_members where id=p_member and organisation_id=p_org;
    if not exists (select from public.competition_teams ct where ct.competition_id=p_competition and ct.team_id=entered_team) then
        raise exception 'Choose a participant from an entered team.' using errcode='22023';
    end if;
    select sex into participant_sex from public.club_player_sex where player_id=player;
    select r.date_of_birth into birth
        from public.club_registration_submissions r where r.member_id=p_member and r.approved_at is not null
        order by r.approved_at desc,r.id limit 1;
    if rules.eligibility_sex_rule is not null and participant_sex is distinct from rules.eligibility_sex_rule then
        reasons:=array_append(reasons,case when participant_sex is null or participant_sex='prefer_not_to_say'
            then 'Competition information requires review.' else 'Review the configured competition requirement and any applicable exception.' end);
    end if;
    if rules.eligibility_born_from is not null or rules.eligibility_born_through is not null then
        if birth is null then
            reasons:=array_append(reasons,'Review age eligibility. No approved date of birth is recorded.');
        elsif birth<rules.eligibility_born_from or birth>rules.eligibility_born_through then
            reasons:=array_append(reasons,'Review the configured age range and any applicable exception.');
        end if;
    end if;
    return jsonb_build_object('status',case when cardinality(reasons)>0 then 'review_required'
        when rules.eligibility_sex_rule is null and rules.eligibility_born_from is null and rules.eligibility_born_through is null
        then 'no_checks_configured' else 'configured_checks_met' end,
        'category',rules.eligibility_category,'reasons',to_jsonb(reasons));
end;
$$;
revoke all on function public.check_competition_participant_eligibility(uuid,uuid,uuid) from public,anon,service_role;
grant execute on function public.check_competition_participant_eligibility(uuid,uuid,uuid) to authenticated;

create function public.list_squad_participant_eligibility_competitions(p_org uuid,p_member uuid)
returns table(id uuid,name text)
language sql stable security definer set search_path='' as $$
    select c.id,c.name
    from public.club_squad_members m
    join public.competition_teams ct on ct.team_id=m.team_id
    join public.competitions c on c.id=ct.competition_id
    where m.id=p_member and m.organisation_id=p_org and m.player_id=public.squad_participant_sex_scope(p_org,p_member)
        and public.can_manage_competition_fixture(c.id)
    order by c.name,c.id
$$;
revoke all on function public.list_squad_participant_eligibility_competitions(uuid,uuid) from public,anon,service_role;
grant execute on function public.list_squad_participant_eligibility_competitions(uuid,uuid) to authenticated;
commit;
