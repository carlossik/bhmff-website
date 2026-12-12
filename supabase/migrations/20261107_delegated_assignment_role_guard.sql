-- Phase 2C: tighten Phase 2A assignments to the delegated_admin role.
-- Safe only after Phase 2A and Phase 2B migrations have been reviewed/applied.
-- No player, team, or private record permissions are granted here.
BEGIN;

CREATE OR REPLACE FUNCTION public.set_participant_representative_assignment(
    p_organisation uuid,
    p_user uuid,
    p_club uuid,
    p_assigned boolean DEFAULT true
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT public.can_administer_participant_representatives(p_organisation) THEN
    RAISE EXCEPTION 'Only active organisation administrators can assign delegates' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.clubs c
    JOIN public.organisations o ON o.id = c.organisation_id
    WHERE c.id = p_club AND c.organisation_id = p_organisation AND o.status = 'active'
  ) THEN
    RAISE EXCEPTION 'Participant does not belong to this organisation' USING ERRCODE = '23503';
  END IF;
  IF p_assigned THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.organisation_memberships m
      JOIN public.profiles p ON p.id = m.user_id
      WHERE m.organisation_id = p_organisation AND m.user_id = p_user
        AND m.role = 'delegated_admin' AND m.active AND p.active
    ) THEN
      RAISE EXCEPTION 'Assignee must be an active delegated administrator in this organisation' USING ERRCODE = '42501';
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
REVOKE ALL ON FUNCTION public.set_participant_representative_assignment(uuid,uuid,uuid,boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_participant_representative_assignment(uuid,uuid,uuid,boolean) TO authenticated;

CREATE OR REPLACE FUNCTION public.is_assigned_participant_representative(
  p_organisation uuid, p_club uuid
) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.participant_representative_assignments a
    JOIN public.organisation_memberships m
      ON m.organisation_id = a.organisation_id AND m.user_id = a.user_id
    JOIN public.profiles p ON p.id = a.user_id
    JOIN public.organisations o ON o.id = a.organisation_id
    WHERE a.organisation_id = p_organisation AND a.club_id = p_club
      AND a.user_id = (SELECT auth.uid())
      AND m.role = 'delegated_admin' AND m.active AND p.active AND o.status = 'active'
  );
$$;
REVOKE ALL ON FUNCTION public.is_assigned_participant_representative(uuid,uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_assigned_participant_representative(uuid,uuid) TO authenticated;
COMMIT;
