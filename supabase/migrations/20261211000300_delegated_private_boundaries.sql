BEGIN;

-- These relations have broad membership-based reads in tracked migrations.
-- Leave existing policy decisions in place for other roles and public callers.
CREATE FUNCTION public.has_only_delegated_membership(p_organisation uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.organisation_memberships m
    WHERE m.organisation_id = p_organisation AND m.user_id = (SELECT auth.uid())
      AND m.role = 'delegated_admin'
  ) AND NOT EXISTS (
    SELECT 1 FROM public.platform_admins p WHERE p.user_id = (SELECT auth.uid()) AND p.active
  );
$$;
REVOKE ALL ON FUNCTION public.has_only_delegated_membership(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.has_only_delegated_membership(uuid) TO authenticated;

DO $$
DECLARE relation text;
BEGIN
  FOREACH relation IN ARRAY ARRAY[
    'clubs', 'venues', 'organisation_acquisition', 'communication_settings', 'communication_contacts', 'communication_templates',
    'communication_messages', 'communication_recipients', 'communication_deliveries'
  ] LOOP
    EXECUTE format('CREATE POLICY exclude_delegated_private_access ON public.%I AS RESTRICTIVE
      FOR ALL TO authenticated USING (NOT public.has_only_delegated_membership(organisation_id))
      WITH CHECK (NOT public.has_only_delegated_membership(organisation_id))', relation);
  END LOOP;
END;
$$;

-- Published sport data follows the existing public filters.
CREATE POLICY delegated_competition_reads ON public.competitions AS RESTRICTIVE FOR SELECT TO authenticated
USING (NOT public.has_only_delegated_membership(organisation_id) OR (
  published AND status = 'ACTIVE' AND EXISTS (
    SELECT 1 FROM public.organisations o
    WHERE o.id = competitions.organisation_id AND o.status = 'active' AND o.public_site_enabled
  )
));
CREATE POLICY delegated_team_reads ON public.teams AS RESTRICTIVE FOR SELECT TO authenticated
USING (NOT public.has_only_delegated_membership(organisation_id) OR (
  published AND EXISTS (
    SELECT 1 FROM public.organisations o
    WHERE o.id = teams.organisation_id AND o.status = 'active' AND o.public_site_enabled
  )
));
CREATE POLICY delegated_membership_reads ON public.organisation_memberships AS RESTRICTIVE FOR SELECT TO authenticated
USING (user_id = (SELECT auth.uid()) OR NOT public.has_only_delegated_membership(organisation_id));

DO $$
DECLARE relation text;
BEGIN
  FOREACH relation IN ARRAY ARRAY['teams', 'competitions', 'organisation_memberships'] LOOP
    EXECUTE format('CREATE POLICY delegated_no_insert ON public.%I AS RESTRICTIVE FOR INSERT TO authenticated
      WITH CHECK (NOT public.has_only_delegated_membership(organisation_id))', relation);
    EXECUTE format('CREATE POLICY delegated_no_update ON public.%I AS RESTRICTIVE FOR UPDATE TO authenticated
      USING (NOT public.has_only_delegated_membership(organisation_id))
      WITH CHECK (NOT public.has_only_delegated_membership(organisation_id))', relation);
    EXECUTE format('CREATE POLICY delegated_no_delete ON public.%I AS RESTRICTIVE FOR DELETE TO authenticated
      USING (NOT public.has_only_delegated_membership(organisation_id))', relation);
  END LOOP;
END;
$$;

CREATE FUNCTION public.guard_delegated_membership_write()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF current_setting('role', true) NOT IN ('anon', 'authenticated') THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.role = 'delegated_admin'
     AND NOT public.can_administer_participant_representatives(OLD.organisation_id)
     AND NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'Only an authorised administrator can change delegated access' USING ERRCODE = '42501';
  END IF;
  IF NEW.role = 'delegated_admin'
     AND NOT public.can_administer_participant_representatives(NEW.organisation_id)
     AND NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'Only an authorised administrator can grant delegated access' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_delegated_membership_write() FROM PUBLIC;
CREATE TRIGGER guard_delegated_membership_write BEFORE INSERT OR UPDATE ON public.organisation_memberships
  FOR EACH ROW EXECUTE FUNCTION public.guard_delegated_membership_write();
create or replace function public.mark_onboarding_complete(
    p_organisation_id uuid
)
returns void
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
    v_user_id uuid := auth.uid();
    v_organisation_created_at timestamptz;
    v_subscription_plan text;
    v_subscription_status text;
begin
    if v_user_id is null then
        raise exception
            'Authentication is required.'
            using errcode = '42501';
    end if;

    if public.has_only_delegated_membership(p_organisation_id) OR not (
        public.is_active_organisation_member(
            p_organisation_id
        )
        or public.is_platform_admin(v_user_id)
    ) then
        raise exception
            'You do not have access to this organisation.'
            using errcode = '42501';
    end if;

    select
        organisation.created_at,
        organisation.subscription_plan,
        organisation.subscription_status
    into
        v_organisation_created_at,
        v_subscription_plan,
        v_subscription_status
    from public.organisations organisation
    where organisation.id = p_organisation_id;

    if not found then
        raise exception
            'Organisation not found.'
            using errcode = 'P0002';
    end if;

    insert into public.organisation_acquisition (
        organisation_id,
        user_id,
        requested_organisation_type,
        requested_plan,
        organisation_created_at,
        onboarding_completed_at,
        current_subscription_plan,
        current_subscription_status
    )
    select
        organisation.id,
        v_user_id,
        organisation.organisation_type::text,
        organisation.subscription_plan,
        coalesce(v_organisation_created_at, now()),
        now(),
        v_subscription_plan,
        v_subscription_status
    from public.organisations organisation
    where organisation.id = p_organisation_id
    on conflict (organisation_id)
    do update set
        onboarding_completed_at = coalesce(
            public.organisation_acquisition.onboarding_completed_at,
            excluded.onboarding_completed_at
        ),
        current_subscription_plan = excluded.current_subscription_plan,
        current_subscription_status = excluded.current_subscription_status,
        updated_at = now();
end;
$$;

revoke all
on function public.mark_onboarding_complete(uuid)
from public;

revoke all
on function public.mark_onboarding_complete(uuid)
from anon;

grant execute
on function public.mark_onboarding_complete(uuid)
to authenticated;

COMMIT;
