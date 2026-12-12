-- Phase 2A: independent, organisation-scoped assignment foundation.
-- Does not change existing admin roles, match-official assignments or player access.
BEGIN;

-- A composite FK prevents a representative from being linked to a club
-- belonging to another organisation, even via privileged server code.
CREATE UNIQUE INDEX IF NOT EXISTS clubs_organisation_id_id_unique
  ON public.clubs (organisation_id, id);

CREATE TABLE IF NOT EXISTS public.participant_representative_assignments (
  organisation_id uuid NOT NULL,
  club_id uuid NOT NULL,
  user_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  PRIMARY KEY (organisation_id, club_id, user_id),
  CONSTRAINT representative_club_same_organisation
    FOREIGN KEY (organisation_id, club_id)
    REFERENCES public.clubs (organisation_id, id) ON DELETE CASCADE,
  CONSTRAINT representative_organisation_member
    FOREIGN KEY (organisation_id, user_id)
    REFERENCES public.organisation_memberships (organisation_id, user_id)
    ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS participant_representative_assignments_user_idx
  ON public.participant_representative_assignments (user_id, organisation_id);

ALTER TABLE public.participant_representative_assignments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.participant_representative_assignments FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.participant_representative_assignments TO authenticated;
GRANT ALL ON public.participant_representative_assignments TO service_role;

CREATE OR REPLACE FUNCTION public.can_administer_participant_representatives(p_organisation uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1
      FROM public.organisation_memberships m
      JOIN public.profiles p ON p.id = m.user_id
      JOIN public.organisations o ON o.id = m.organisation_id
     WHERE m.organisation_id = p_organisation
       AND m.user_id = (SELECT auth.uid())
       AND m.active AND p.active AND o.status = 'active'
       AND m.role = 'super_admin'
  );
$$;
REVOKE ALL ON FUNCTION public.can_administer_participant_representatives(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_administer_participant_representatives(uuid) TO authenticated;

DROP POLICY IF EXISTS "Representatives view their assignments" ON public.participant_representative_assignments;
CREATE POLICY "Representatives view their assignments"
ON public.participant_representative_assignments FOR SELECT TO authenticated
USING (
  (
    user_id = (SELECT auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.organisation_memberships m
      JOIN public.profiles p ON p.id = m.user_id
      WHERE m.organisation_id = participant_representative_assignments.organisation_id
        AND m.user_id = (SELECT auth.uid()) AND m.active AND p.active
    )
  )
  OR public.can_administer_participant_representatives(organisation_id)
);

-- This function is the *only* authenticated write API to assignments.
-- It grants no access to player records or other participants' private data.
CREATE OR REPLACE FUNCTION public.set_participant_representative_assignment(
    p_organisation uuid,
    p_user uuid,
    p_club uuid,
    p_assigned boolean DEFAULT true
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT public.can_administer_participant_representatives(p_organisation) THEN
    RAISE EXCEPTION 'Only active organisation administrators can assign representatives'
      USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.organisations o
    JOIN public.clubs c ON c.organisation_id = o.id
    WHERE o.id = p_organisation AND o.status = 'active' AND c.id = p_club
  ) THEN
    RAISE EXCEPTION 'Participant does not belong to this organisation'
      USING ERRCODE = '23503';
  END IF;

  IF p_assigned THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.organisation_memberships m
      JOIN public.profiles p ON p.id = m.user_id
      WHERE m.organisation_id = p_organisation
        AND m.user_id = p_user AND m.active AND p.active
    ) THEN
      RAISE EXCEPTION 'Representative must be an active organisation member'
        USING ERRCODE = '42501';
    END IF;
    INSERT INTO public.participant_representative_assignments
      (organisation_id, club_id, user_id, created_by)
    VALUES (p_organisation, p_club, p_user, (SELECT auth.uid()))
    ON CONFLICT (organisation_id, club_id, user_id) DO NOTHING;
  ELSE
    DELETE FROM public.participant_representative_assignments
      WHERE organisation_id = p_organisation AND club_id = p_club AND user_id = p_user;
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.set_participant_representative_assignment(uuid,uuid,uuid,boolean)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_participant_representative_assignment(uuid,uuid,uuid,boolean)
  TO authenticated;

-- A read-only helper for future team-scoped RLS policies. No team/player
-- policy is changed as part of this migration.
CREATE OR REPLACE FUNCTION public.is_assigned_participant_representative(
  p_organisation uuid,
  p_club uuid
) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1
      FROM public.participant_representative_assignments a
      JOIN public.organisation_memberships m
        ON m.organisation_id = a.organisation_id AND m.user_id = a.user_id
      JOIN public.profiles p ON p.id = a.user_id
     WHERE a.organisation_id = p_organisation
       AND a.club_id = p_club
       AND a.user_id = (SELECT auth.uid())
       AND m.active AND p.active
  );
$$;
REVOKE ALL ON FUNCTION public.is_assigned_participant_representative(uuid,uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_assigned_participant_representative(uuid,uuid) TO authenticated;

COMMIT;
