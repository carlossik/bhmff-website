begin;
create or replace function public.save_squad_registration_with_participant_sex(
    p_org uuid,p_season uuid,p_team uuid,p_member uuid,p_player jsonb,p_age text,p_guardians jsonb,p_sex text
) returns uuid language plpgsql security invoker set search_path='' as $$
declare member uuid;
begin
    if p_member is not null and p_sex is not null then
        perform public.set_squad_participant_sex(p_org,p_member,p_sex);
    end if;
    member:=public.save_squad_player_registration(p_org,p_season,p_team,p_member,p_player,p_age,p_guardians);
    if p_member is null and p_sex is not null and p_sex<>'not_specified' then
        perform public.set_squad_participant_sex(p_org,member,p_sex);
    end if;
    return member;
end;
$$;
commit;
