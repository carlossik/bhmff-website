BEGIN;

CREATE FUNCTION public.can_manage_legacy_player_records(p_organisation uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.organisation_memberships m
    JOIN public.profiles p ON p.id = m.user_id
    JOIN public.organisations o ON o.id = m.organisation_id
    WHERE m.organisation_id = p_organisation AND m.user_id = (SELECT auth.uid())
      AND m.active AND p.active AND o.status = 'active'
      AND m.role IN ('super_admin', 'competition_manager')
  );
$$;
REVOKE ALL ON FUNCTION public.can_manage_legacy_player_records(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.can_manage_legacy_player_records(uuid) TO anon, authenticated;

DO $$
DECLARE
  relation text;
  columns text;
BEGIN
  FOREACH relation IN ARRAY ARRAY['players', 'coaches'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', relation);
    EXECUTE format(
      'CREATE POLICY legacy_staff_privacy ON public.%I AS RESTRICTIVE FOR ALL TO anon, authenticated
       USING (public.can_manage_legacy_player_records(organisation_id))
       WITH CHECK (public.can_manage_legacy_player_records(organisation_id))', relation);
    EXECUTE format(
      'CREATE POLICY legacy_staff_management ON public.%I FOR ALL TO authenticated
       USING (public.can_manage_legacy_player_records(organisation_id))
       WITH CHECK (public.can_manage_legacy_player_records(organisation_id))', relation);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', relation);
    SELECT string_agg(quote_ident(column_name), ', ') INTO columns
      FROM information_schema.columns WHERE table_schema = 'public' AND table_name = relation;
    EXECUTE format(
      'REVOKE ALL (%s) ON public.%I FROM PUBLIC, anon, authenticated', columns, relation);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO authenticated', relation);
  END LOOP;
END;
$$;

DROP POLICY IF EXISTS "Players are viewable" ON public.players;
DROP POLICY IF EXISTS "Admins manage players" ON public.players;
DROP POLICY IF EXISTS "Admins can manage players" ON public.players;
DROP POLICY IF EXISTS "Coaches are viewable" ON public.coaches;
DROP POLICY IF EXISTS "Admins manage coaches" ON public.coaches;
DROP POLICY IF EXISTS players_emergency_tenant_guard ON public.players;

-- Keep the deployed helper and its existing callers intact. Apply the stronger
-- condition as a companion policy on the reviewed private relations.
CREATE FUNCTION public.can_access_private_club_records(p_org uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.platform_admins WHERE user_id = (SELECT auth.uid()) AND active
  ) OR EXISTS (
    SELECT 1 FROM public.organisation_memberships m
    JOIN public.profiles p ON p.id = m.user_id
    JOIN public.organisations o ON o.id = m.organisation_id
    WHERE m.user_id = (SELECT auth.uid()) AND m.organisation_id = p_org
      AND m.active AND p.active AND o.status = 'active' AND m.role <> 'delegated_admin'
  );
$$;

REVOKE ALL ON FUNCTION public.can_access_private_club_records(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.can_access_private_club_records(uuid) TO anon, authenticated;

DO $$
DECLARE relation text;
BEGIN
  FOREACH relation IN ARRAY ARRAY['club_players', 'club_squad_members', 'club_results', 'club_goals'] LOOP
    EXECUTE format(
      'CREATE POLICY private_club_staff_access ON public.%I AS RESTRICTIVE FOR ALL TO anon, authenticated
       USING (public.can_access_private_club_records(organisation_id))
       WITH CHECK (public.can_access_private_club_records(organisation_id))', relation);
  END LOOP;
END;
$$;

-- Keep the existing Club Management policies and narrow broad trial access.
DO $$
DECLARE relation text;
BEGIN
  FOREACH relation IN ARRAY ARRAY['club_trialists', 'club_trial_assessments', 'club_trial_invitations'] LOOP
    IF to_regclass(format('public.%I', relation)) IS NOT NULL THEN
      EXECUTE format(
        'CREATE POLICY trial_staff_privacy ON public.%I AS RESTRICTIVE FOR ALL TO anon, authenticated
         USING (public.can_access_private_club_records(organisation_id))
         WITH CHECK (public.can_access_private_club_records(organisation_id))', relation);
    END IF;
  END LOOP;
END;
$$;

COMMIT;
