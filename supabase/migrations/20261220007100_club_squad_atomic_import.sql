begin;

create function public.import_club_squad_players(p_org uuid, p_season uuid, p_team uuid, p_rows jsonb)
returns integer
language plpgsql security invoker set search_path = ''
as $$
declare
    item jsonb;
    row_number integer := 1;
    v_first_name text;
    v_last_name text;
    v_email text;
begin
    if auth.uid() is null or not public.calendar_can_manage(p_org,p_team)
        or not public.has_customer_communications_membership(p_org,true)
        or not exists(select from public.club_team_seasons s where s.organisation_id=p_org
            and s.season_id=p_season and s.team_id=p_team and s.status<>'archived') then
        raise insufficient_privilege using message='Active club, season, team and squad permission are required.';
    end if;

    if jsonb_typeof(p_rows) is distinct from 'array' or octet_length(p_rows::text)>1048576 then
        raise exception 'Invalid squad import.' using errcode='22023';
    end if;
    if jsonb_array_length(p_rows) not between 1 and 500 then
        raise exception 'Import requires between 1 and 500 players.' using errcode='22023';
    end if;
    perform pg_advisory_xact_lock(hashtextextended('squad-import:'||p_org||':'||p_season||':'||p_team,0));

    for item in select value from jsonb_array_elements(p_rows) loop
        row_number := row_number + 1;
        v_first_name := btrim(item->>'first_name');
        v_last_name := coalesce(btrim(item->>'last_name'),'');
        v_email := nullif(lower(btrim(item->>'email')),'');
        if jsonb_typeof(item)<>'object' or v_first_name is null or length(v_first_name) not between 1 and 100
           or length(v_last_name)>100 or (
                v_email is not null and (length(v_email)>254 or v_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$')
           ) or nullif(btrim(item->>'guardian_email'),'') is not null
             or nullif(btrim(item->>'guardian_phone'),'') is not null
             or nullif(btrim(item->>'guardian_name'),'') is not null then
            raise exception 'CSV row % is invalid or contains unverified guardian information.',row_number using errcode='22023';
        end if;
        if exists (
            select 1 from public.club_squad_members m
            join public.club_players p on p.id=m.player_id and p.organisation_id=p_org
            where m.organisation_id=p_org and m.season_id=p_season and m.team_id=p_team
            and ((lower(btrim(p.first_name))=lower(v_first_name) and lower(btrim(p.last_name))=lower(v_last_name))
                or (v_email is not null and lower(btrim(p.email))=v_email))
        ) then raise exception 'CSV row % matches an existing player in this squad.',row_number using errcode='23505'; end if;
        perform public.import_squad_participant(
            p_org,p_season,p_team,
            item || jsonb_build_object(
                'first_name',v_first_name,'last_name',v_last_name,'email',v_email,
                'phone',nullif(btrim(item->>'phone'),''),
                'public_name_enabled',false,'photo_url',null,'active',true,
                'squad_number',nullif(item->>'squad_number','')::integer,
                'sign_on_fee_amount',coalesce(nullif(item->>'sign_on_fee_amount','')::numeric,0)
            ),nullif(item->>'sex','')
        );
    end loop;
    return jsonb_array_length(p_rows);
end;
$$;
revoke all on function public.import_club_squad_players(uuid,uuid,uuid,jsonb) from public, anon, authenticated;
grant execute on function public.import_club_squad_players(uuid,uuid,uuid,jsonb) to authenticated;
commit;
