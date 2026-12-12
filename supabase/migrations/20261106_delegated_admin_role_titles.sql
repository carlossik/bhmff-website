-- Phase 2B: safe role identity + organisation-configurable display title.
-- This migration DOES NOT grant delegated administrators access to teams or players.
BEGIN;

ALTER TABLE public.organisation_memberships
  DROP CONSTRAINT IF EXISTS organisation_memberships_role_check;
ALTER TABLE public.organisation_memberships
  ADD CONSTRAINT organisation_memberships_role_check
  CHECK (role IN ('content_editor', 'match_official', 'competition_manager', 'super_admin', 'delegated_admin'));

ALTER TABLE public.organisations
  ADD COLUMN IF NOT EXISTS delegated_admin_title text NOT NULL DEFAULT 'Delegated Administrator';

ALTER TABLE public.organisations
  DROP CONSTRAINT IF EXISTS organisations_delegated_admin_title_check;
ALTER TABLE public.organisations
  ADD CONSTRAINT organisations_delegated_admin_title_check
  CHECK (
    char_length(btrim(delegated_admin_title)) BETWEEN 3 AND 60
    AND delegated_admin_title = btrim(delegated_admin_title)
  );

-- Do NOT allow ordinary members to update the title by manipulating the client.
CREATE OR REPLACE FUNCTION public.set_delegated_admin_title(
  p_organisation uuid,
  p_title text
) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_title text := btrim(coalesce(p_title, ''));
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.organisation_memberships m
    JOIN public.profiles p ON p.id = m.user_id
    JOIN public.organisations o ON o.id = m.organisation_id
    WHERE m.organisation_id = p_organisation
      AND m.user_id = (SELECT auth.uid())
      AND m.role = 'super_admin'
      AND m.active AND p.active AND o.status = 'active'
  ) THEN
    RAISE EXCEPTION 'Only an active organisation administrator can set the delegated role title'
      USING ERRCODE = '42501';
  END IF;
  IF char_length(v_title) NOT BETWEEN 3 AND 60 THEN
    RAISE EXCEPTION 'Role title must be between 3 and 60 characters'
      USING ERRCODE = '22023';
  END IF;
  UPDATE public.organisations
     SET delegated_admin_title = v_title, updated_at = now()
   WHERE id = p_organisation;
  RETURN v_title;
END;
$$;
REVOKE ALL ON FUNCTION public.set_delegated_admin_title(uuid,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_delegated_admin_title(uuid,text) TO authenticated;
COMMIT;
