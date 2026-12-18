begin;

-- Tenant finance never derives permission from platform or support roles.
create function public.club_finance_is_active_member(p_organisation_id uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
    select exists (
        select 1 from public.organisation_memberships m
        join public.profiles p on p.id = m.user_id
        join public.organisations o on o.id = m.organisation_id
        where m.organisation_id = p_organisation_id and m.user_id = (select auth.uid())
          and m.active and p.active and o.status = 'active' and o.organisation_type = 'club'
    );
$$;
revoke all on function public.club_finance_is_active_member(uuid) from public, anon, authenticated;
grant execute on function public.club_finance_is_active_member(uuid) to authenticated;

create or replace function public.club_finance_is_org_super_admin(p_organisation_id uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
    select public.club_finance_is_active_member(p_organisation_id) and exists (
        select 1 from public.organisation_memberships m
        where m.organisation_id = p_organisation_id and m.user_id = (select auth.uid())
          and m.active and m.role = 'super_admin'
    );
$$;

create or replace function public.club_finance_has_full_access(p_organisation_id uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
    select public.club_finance_is_org_super_admin(p_organisation_id)
        or (public.club_finance_is_active_member(p_organisation_id) and exists (
            select 1 from public.club_finance_access a
            where a.organisation_id = p_organisation_id and a.user_id = (select auth.uid())
              and a.active and a.role in ('treasurer', 'finance_admin')
        ));
$$;

create or replace function public.club_finance_has_team_access(p_organisation_id uuid, p_team_id uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
    select public.club_finance_has_full_access(p_organisation_id)
        or (public.club_finance_is_active_member(p_organisation_id) and exists (
            select 1 from public.club_finance_access a
            where a.organisation_id = p_organisation_id and a.user_id = (select auth.uid())
              and a.active and a.role = 'team_manager' and a.team_id = p_team_id
        ));
$$;

create or replace function public.club_finance_can_read_budget(p_organisation_id uuid, p_team_id uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
    select public.club_finance_has_team_access(p_organisation_id, p_team_id)
        or (public.club_finance_is_active_member(p_organisation_id) and exists (
            select 1 from public.club_finance_access a
            where a.organisation_id = p_organisation_id and a.user_id = (select auth.uid())
              and a.active and a.role = 'committee_viewer'
        ));
$$;

alter policy club_finance_access_select on public.club_finance_access
using ((user_id = (select auth.uid()) and public.club_finance_is_active_member(organisation_id))
       or public.club_finance_is_org_super_admin(organisation_id));
alter policy club_finance_access_insert on public.club_finance_access
with check (public.club_finance_is_org_super_admin(organisation_id));
alter policy club_finance_access_update on public.club_finance_access
using (public.club_finance_is_org_super_admin(organisation_id))
with check (public.club_finance_is_org_super_admin(organisation_id));
alter policy club_finance_access_delete on public.club_finance_access
using (public.club_finance_is_org_super_admin(organisation_id));

revoke execute on function public.club_finance_is_platform_admin() from public, anon, authenticated;
revoke execute on function public.club_finance_is_org_super_admin(uuid),
    public.club_finance_has_full_access(uuid), public.club_finance_has_team_access(uuid,uuid),
    public.club_finance_can_read_budget(uuid,uuid) from public, anon;
grant execute on function public.club_finance_is_org_super_admin(uuid),
    public.club_finance_has_full_access(uuid), public.club_finance_has_team_access(uuid,uuid),
    public.club_finance_can_read_budget(uuid,uuid) to authenticated, service_role;

-- Legacy charge policies also had a direct platform override. A restrictive
-- boundary limits every existing permissive path, including legacy callers.
-- Replace known legacy policies that queried private membership tables as the caller.
drop policy if exists club_player_charges_member_select on public.club_player_charges;
create policy club_player_charges_member_select on public.club_player_charges
for select to authenticated
using (public.club_finance_has_team_access(organisation_id, team_id));

drop policy if exists club_player_charges_member_write on public.club_player_charges;
create policy club_player_charges_member_write on public.club_player_charges
for all to authenticated
using (public.club_finance_has_full_access(organisation_id))
with check (public.club_finance_has_full_access(organisation_id));

create policy club_player_charges_require_finance_scope
on public.club_player_charges as restrictive for all to authenticated
using (public.club_finance_has_team_access(organisation_id, team_id))
with check (public.club_finance_has_team_access(organisation_id, team_id));

create policy club_player_charges_require_full_finance_delete
on public.club_player_charges as restrictive for delete to authenticated
using (public.club_finance_has_full_access(organisation_id));

commit;
