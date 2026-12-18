begin;

create function public.import_club_squad_players(p_org uuid, p_season uuid, p_team uuid, p_rows jsonb)
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
    item jsonb;
    player uuid;
    v_first_name text;
    v_last_name text;
    v_email text;
begin
    if not exists (
        select 1 from public.organisation_memberships m
        join public.profiles p on p.id=m.user_id
        join public.organisations o on o.id=m.organisation_id
        join public.teams t on t.organisation_id=o.id and t.id=p_team
        join public.club_seasons s on s.organisation_id=o.id and s.id=p_season
        where o.id=p_org and m.user_id=(select auth.uid()) and m.active and p.active
          and o.status='active' and o.organisation_type='club'
          and o.subscription_status in ('active','trial','past_due')
          and (o.subscription_status <> 'trial' or o.trial_end > now())
          and m.role in ('super_admin','competition_manager')
    ) then raise insufficient_privilege using message='Active club, season, team and squad permission are required.'; end if;

    if jsonb_typeof(p_rows) is distinct from 'array' or octet_length(p_rows::text)>1048576 then
        raise exception 'Invalid squad import.' using errcode='22023';
    end if;
    if jsonb_array_length(p_rows) not between 1 and 500 then
        raise exception 'Import requires between 1 and 500 players.' using errcode='22023';
    end if;
    perform pg_advisory_xact_lock(hashtextextended('squad-import:'||p_org||':'||p_season||':'||p_team,0));

    for item in select value from jsonb_array_elements(p_rows) loop
        v_first_name := btrim(item->>'first_name');
        v_last_name := coalesce(btrim(item->>'last_name'),'');
        v_email := nullif(lower(btrim(item->>'email')),'');
        if jsonb_typeof(item)<>'object' or v_first_name is null or length(v_first_name) not between 1 and 100
           or length(v_last_name)>100 or (
                v_email is not null and (length(v_email)>254 or v_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$')
           ) or nullif(btrim(item->>'guardian_email'),'') is not null
             or nullif(btrim(item->>'guardian_phone'),'') is not null
             or nullif(btrim(item->>'guardian_name'),'') is not null then
            raise exception 'A player row is invalid or contains unverified guardian information.' using errcode='22023';
        end if;
        if exists (
            select 1 from public.club_squad_members m
            join public.club_players p on p.id=m.player_id and p.organisation_id=p_org
            where m.organisation_id=p_org and m.season_id=p_season and m.team_id=p_team
            and ((lower(btrim(p.first_name))=lower(v_first_name) and lower(btrim(p.last_name))=lower(v_last_name))
                or (v_email is not null and lower(btrim(p.email))=v_email))
        ) then raise exception 'A player already exists in this squad. Review the CSV again.' using errcode='23505'; end if;
        insert into public.club_players(organisation_id,first_name,last_name,public_name_enabled,email,phone,active)
        values(p_org,v_first_name,v_last_name,false,v_email,nullif(btrim(item->>'phone'),''),true)
        returning id into player;
        insert into public.club_squad_members(
            organisation_id,season_id,team_id,player_id,squad_number,position,registration_status,
            sign_on_fee_amount,sign_on_fee_status,notes,active
        ) values (
            p_org,p_season,p_team,player,nullif(item->>'squad_number','')::integer,nullif(btrim(item->>'position'),''),
            item->>'registration_status',coalesce(nullif(item->>'sign_on_fee_amount','')::numeric,0),
            item->>'sign_on_fee_status',nullif(btrim(item->>'notes'),''),true
        );
    end loop;
    return jsonb_array_length(p_rows);
end;
$$;
revoke all on function public.import_club_squad_players(uuid,uuid,uuid,jsonb) from public, anon, authenticated;
grant execute on function public.import_club_squad_players(uuid,uuid,uuid,jsonb) to authenticated;
commit;
