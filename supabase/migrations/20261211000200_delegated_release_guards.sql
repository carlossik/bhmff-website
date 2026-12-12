BEGIN;

-- The generated key and foreign key enforce both sides of the invariant,
-- including concurrent membership writes and organisation type changes.
ALTER TABLE public.organisations ADD CONSTRAINT delegated_organisation_type_key
  UNIQUE (id, organisation_type);
ALTER TABLE public.organisation_memberships ADD COLUMN delegated_organisation_type public.organisation_type
  GENERATED ALWAYS AS (CASE WHEN role = 'delegated_admin' THEN 'competition_organiser'::public.organisation_type END) STORED;
ALTER TABLE public.organisation_memberships ADD CONSTRAINT delegated_organisation_type_fkey
  FOREIGN KEY (organisation_id, delegated_organisation_type)
  REFERENCES public.organisations (id, organisation_type);

CREATE OR REPLACE FUNCTION public.can_administer_participant_representatives(p_organisation uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.organisation_memberships m
    JOIN public.profiles p ON p.id = m.user_id
    JOIN public.organisations o ON o.id = m.organisation_id
    WHERE m.organisation_id = p_organisation AND m.user_id = (SELECT auth.uid())
      AND m.active AND p.active AND m.role = 'super_admin'
      AND o.status = 'active' AND o.organisation_type = 'competition_organiser'
  );
$$;

CREATE FUNCTION public.can_read_own_delegated_assignments(p_organisation uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.organisation_memberships m
    JOIN public.profiles p ON p.id = m.user_id
    JOIN public.organisations o ON o.id = m.organisation_id
    WHERE m.organisation_id = p_organisation AND m.user_id = (SELECT auth.uid())
      AND m.active AND p.active AND m.role = 'delegated_admin'
      AND o.status = 'active' AND o.organisation_type = 'competition_organiser'
  );
$$;
REVOKE ALL ON FUNCTION public.can_read_own_delegated_assignments(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.can_read_own_delegated_assignments(uuid) TO authenticated;

DROP POLICY "Representatives view their assignments" ON public.participant_representative_assignments;
CREATE POLICY delegated_assignment_visibility
ON public.participant_representative_assignments AS RESTRICTIVE FOR SELECT TO authenticated USING (
  (user_id = (SELECT auth.uid()) AND public.can_read_own_delegated_assignments(organisation_id))
  OR public.can_administer_participant_representatives(organisation_id)
);
CREATE POLICY "Representatives view their assignments"
ON public.participant_representative_assignments FOR SELECT TO authenticated USING (
  (user_id = (SELECT auth.uid()) AND public.can_read_own_delegated_assignments(organisation_id))
  OR public.can_administer_participant_representatives(organisation_id)
);

CREATE OR REPLACE FUNCTION public.set_participant_representative_assignment(
  p_organisation uuid, p_user uuid, p_club uuid, p_assigned boolean DEFAULT true
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM 1 FROM public.organisation_memberships m
  JOIN public.profiles p ON p.id = m.user_id
  JOIN public.organisations o ON o.id = m.organisation_id
  WHERE m.organisation_id = p_organisation AND m.user_id = (SELECT auth.uid())
    AND m.active AND p.active AND m.role = 'super_admin'
    AND o.status = 'active' AND o.organisation_type = 'competition_organiser'
  FOR SHARE OF o, m, p;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Only active organisation administrators can assign delegates' USING ERRCODE = '42501';
  END IF;

  IF p_assigned THEN
    INSERT INTO public.participant_representative_assignments (organisation_id, club_id, user_id, created_by)
      VALUES (p_organisation, p_club, p_user, (SELECT auth.uid()))
      ON CONFLICT (organisation_id, club_id, user_id) DO NOTHING;
  ELSE
    DELETE FROM public.participant_representative_assignments
    WHERE organisation_id = p_organisation AND club_id = p_club AND user_id = p_user;
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.is_assigned_participant_representative(p_organisation uuid, p_club uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.can_read_own_delegated_assignments(p_organisation) AND EXISTS (
    SELECT 1 FROM public.participant_representative_assignments a
    WHERE a.organisation_id = p_organisation AND a.club_id = p_club AND a.user_id = (SELECT auth.uid())
  );
$$;

CREATE FUNCTION public.list_my_delegated_assignments(p_organisation uuid)
RETURNS TABLE (club_id uuid, participant_name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT a.club_id, c.name
  FROM public.participant_representative_assignments a
  JOIN public.clubs c ON c.organisation_id = a.organisation_id AND c.id = a.club_id
  WHERE a.organisation_id = p_organisation AND a.user_id = (SELECT auth.uid())
    AND public.can_read_own_delegated_assignments(p_organisation)
  ORDER BY c.name, a.club_id;
$$;
REVOKE ALL ON FUNCTION public.list_my_delegated_assignments(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.list_my_delegated_assignments(uuid) TO authenticated;

CREATE FUNCTION public.guard_delegated_assignment()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM 1 FROM public.organisation_memberships m
  JOIN public.profiles p ON p.id = m.user_id
  JOIN public.organisations o ON o.id = m.organisation_id
  WHERE m.organisation_id = NEW.organisation_id AND m.user_id = NEW.user_id
    AND m.active AND p.active AND m.role = 'delegated_admin'
    AND o.status = 'active' AND o.organisation_type = 'competition_organiser'
  FOR UPDATE OF m FOR SHARE OF p, o;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Assignee must be an active delegate in an active competition organiser' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER guard_delegated_assignment BEFORE INSERT OR UPDATE
  ON public.participant_representative_assignments FOR EACH ROW EXECUTE FUNCTION public.guard_delegated_assignment();

CREATE FUNCTION public.clear_revoked_delegated_assignments()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF TG_TABLE_NAME = 'profiles' THEN
    DELETE FROM public.participant_representative_assignments WHERE user_id = OLD.id;
  ELSE
    DELETE FROM public.participant_representative_assignments
    WHERE organisation_id = OLD.organisation_id AND user_id = OLD.user_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER clear_revoked_delegated_membership AFTER UPDATE ON public.organisation_memberships
  FOR EACH ROW WHEN (OLD.role = 'delegated_admin' AND (
    NEW.role IS DISTINCT FROM OLD.role OR NEW.active IS DISTINCT FROM true
    OR NEW.organisation_id IS DISTINCT FROM OLD.organisation_id OR NEW.user_id IS DISTINCT FROM OLD.user_id
  )) EXECUTE FUNCTION public.clear_revoked_delegated_assignments();
CREATE TRIGGER clear_inactive_delegated_profile AFTER UPDATE ON public.profiles
  FOR EACH ROW WHEN (OLD.active AND NEW.active IS DISTINCT FROM true)
  EXECUTE FUNCTION public.clear_revoked_delegated_assignments();

-- Historical rows cannot prove continuous delegated membership.
DELETE FROM public.participant_representative_assignments;

CREATE FUNCTION public.guard_delegated_admin_title()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.delegated_admin_title = 'Delegated Administrator' THEN RETURN NEW; END IF;
  ELSIF NEW.delegated_admin_title IS NOT DISTINCT FROM OLD.delegated_admin_title THEN
    RETURN NEW;
  END IF;
  IF NEW.organisation_type IS DISTINCT FROM 'competition_organiser'
     OR NEW.status IS DISTINCT FROM 'active'
     OR ((SELECT auth.uid()) IS NOT NULL AND NOT public.can_administer_participant_representatives(NEW.id))
     OR ((SELECT auth.uid()) IS NULL AND current_setting('role', true) IN ('anon', 'authenticated')) THEN
    RAISE EXCEPTION 'Only an active competition organiser administrator can set the delegated role title' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER guard_delegated_admin_title BEFORE INSERT OR UPDATE ON public.organisations
  FOR EACH ROW EXECUTE FUNCTION public.guard_delegated_admin_title();

CREATE OR REPLACE FUNCTION public.set_delegated_admin_title(p_organisation uuid, p_title text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_title text := btrim(coalesce(p_title, ''));
BEGIN
  IF NOT public.can_administer_participant_representatives(p_organisation) THEN
    RAISE EXCEPTION 'Only an active competition organiser administrator can set the delegated role title' USING ERRCODE = '42501';
  END IF;
  IF char_length(v_title) NOT BETWEEN 3 AND 60 THEN
    RAISE EXCEPTION 'Role title must be between 3 and 60 characters' USING ERRCODE = '22023';
  END IF;
  UPDATE public.organisations SET delegated_admin_title = v_title, updated_at = now() WHERE id = p_organisation;
  RETURN v_title;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_delegated_assignment(), public.clear_revoked_delegated_assignments(),
  public.guard_delegated_admin_title() FROM PUBLIC;

COMMIT;
