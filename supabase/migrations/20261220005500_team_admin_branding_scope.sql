begin;

create function public.can_manage_team_branding(p_org uuid)
returns boolean language sql stable security definer set search_path='' as $$
    select auth.uid() is not null and exists (
        select from public.organisation_memberships m join public.profiles p on p.id=m.user_id and p.active
        where m.organisation_id=p_org and m.user_id=auth.uid() and m.active and m.role in ('super_admin','competition_manager')
    )
$$;
revoke all on function public.can_manage_team_branding(uuid) from public,anon,service_role;
grant execute on function public.can_manage_team_branding(uuid) to authenticated;

-- Existing permissive team policies are constrained for all authenticated writers.
create policy scoped_team_admin_insert on public.teams as restrictive for insert to authenticated
with check (public.can_manage_team_branding(organisation_id));
create policy scoped_team_admin_update on public.teams as restrictive for update to authenticated
using (public.can_manage_team_branding(organisation_id)) with check (public.can_manage_team_branding(organisation_id));
create policy scoped_team_admin_delete on public.teams as restrictive for delete to authenticated
using (public.can_manage_team_branding(organisation_id));

create function public.can_write_team_logo(p_name text)
returns boolean language sql stable security definer set search_path='' as $$
    select case when p_name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f-]{36}\.(png|jpg|webp)$'
        then public.can_manage_team_branding(split_part(p_name,'/',1)::uuid) else false end
$$;
revoke all on function public.can_write_team_logo(text) from public,anon,service_role;
grant execute on function public.can_write_team_logo(text) to authenticated;

drop policy if exists "Authenticated admins can upload team logos" on storage.objects;
drop policy if exists "Authenticated admins can update team logos" on storage.objects;
drop policy if exists "Authenticated admins can delete team logos" on storage.objects;
create policy tenant_team_logo_upload on storage.objects for insert to authenticated
with check (bucket_id='team-logos' and public.can_write_team_logo(name));
create policy tenant_team_logo_delete on storage.objects for delete to authenticated
using (bucket_id='team-logos' and public.can_write_team_logo(name));

create function public.can_write_organisation_crest(p_name text)
returns boolean language sql stable security definer set search_path='' as $$
    select case when split_part(p_name,'/',1) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        then public.is_organisation_super_admin(split_part(p_name,'/',1)::uuid) else false end
$$;
revoke all on function public.can_write_organisation_crest(text) from public,anon,service_role;
grant execute on function public.can_write_organisation_crest(text) to authenticated;

create policy tenant_crest_insert on storage.objects as restrictive for insert to authenticated
with check (bucket_id<>'organisation-assets' or split_part(name,'/',2)<>'organisation-branding' or public.can_write_organisation_crest(name));
create policy tenant_crest_update on storage.objects as restrictive for update to authenticated
using (bucket_id<>'organisation-assets' or split_part(name,'/',2)<>'organisation-branding' or public.can_write_organisation_crest(name))
with check (bucket_id<>'organisation-assets' or split_part(name,'/',2)<>'organisation-branding' or public.can_write_organisation_crest(name));
create policy tenant_crest_delete on storage.objects as restrictive for delete to authenticated
using (bucket_id<>'organisation-assets' or split_part(name,'/',2)<>'organisation-branding' or public.can_write_organisation_crest(name));

create function public.save_team_setup(p_org uuid,p_team uuid,p_season uuid,p_data jsonb,p_new_venue text)
returns uuid language plpgsql security invoker set search_path='' as $$
declare
    row_data public.teams:=jsonb_populate_record(null::public.teams,p_data);
    venue_id uuid:=row_data.primary_home_venue_id;
    saved uuid;
begin
    if not public.can_manage_team_branding(p_org) then raise exception 'Team administrator access required.' using errcode='42501'; end if;
    if row_data.club_id is not null and not exists(select from public.clubs where id=row_data.club_id and organisation_id=p_org) then
        raise exception 'Choose a club in this organisation.' using errcode='22023'; end if;
    if nullif(btrim(p_new_venue),'') is not null then
        perform pg_advisory_xact_lock(hashtextextended(p_org::text||':venue:'||lower(btrim(p_new_venue)),0));
        select id into venue_id from public.venues where organisation_id=p_org and competition_id is null and lower(name)=lower(btrim(p_new_venue))
        order by id limit 1;
        if venue_id is null then
            insert into public.venues(organisation_id,name) values(p_org,btrim(p_new_venue)) returning id into venue_id;
        end if;
    end if;
    if not exists(select from public.venues where id=venue_id and organisation_id=p_org) then
        raise exception 'Choose a home venue in this organisation.' using errcode='22023'; end if;
    if p_team is null then
        insert into public.teams(organisation_id,club_id,name,age_group,show_public_player_names,year_group,eligibility_category,gender,
            division,home_kit_colour,away_kit_colour,notes,logo_url,participation_status,published,primary_home_venue_id)
        values(p_org,row_data.club_id,row_data.name,row_data.age_group,row_data.show_public_player_names,row_data.year_group,
            row_data.eligibility_category,row_data.gender,row_data.division,row_data.home_kit_colour,row_data.away_kit_colour,
            row_data.notes,row_data.logo_url,row_data.participation_status,row_data.published,venue_id) returning id into saved;
    else
        update public.teams set (club_id,name,age_group,show_public_player_names,year_group,eligibility_category,gender,division,
            home_kit_colour,away_kit_colour,notes,logo_url,participation_status,published,primary_home_venue_id)=
            (row_data.club_id,row_data.name,row_data.age_group,row_data.show_public_player_names,row_data.year_group,
            row_data.eligibility_category,row_data.gender,row_data.division,row_data.home_kit_colour,row_data.away_kit_colour,
            row_data.notes,row_data.logo_url,row_data.participation_status,row_data.published,venue_id)
        where id=p_team and organisation_id=p_org returning id into saved;
        if saved is null then raise exception 'Team is unavailable to this organisation.' using errcode='42501'; end if;
    end if;
    if p_team is null and p_season is not null then
        if not exists(select from public.club_seasons where id=p_season and organisation_id=p_org) then
            raise exception 'Choose a season in this organisation.' using errcode='22023';
        end if;
        insert into public.club_team_seasons(organisation_id,season_id,team_id) values(p_org,p_season,saved);
    end if;
    return saved;
end;
$$;
revoke all on function public.save_team_setup(uuid,uuid,uuid,jsonb,text) from public,anon,service_role;
grant execute on function public.save_team_setup(uuid,uuid,uuid,jsonb,text) to authenticated;

commit;
