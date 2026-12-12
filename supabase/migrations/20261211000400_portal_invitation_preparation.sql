BEGIN;

ALTER TABLE public.portal_invitations DROP CONSTRAINT portal_invitations_send_count_check;
ALTER TABLE public.portal_invitations ADD CONSTRAINT portal_invitations_send_count_check CHECK (send_count >= 0);
ALTER TABLE public.portal_invitations ALTER COLUMN last_sent_at DROP NOT NULL;

CREATE FUNCTION public.find_portal_invitee(p_email text)
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT (SELECT u.id FROM auth.users u WHERE lower(u.email) = lower(p_email));
$$;

CREATE FUNCTION public.prepare_portal_invitation(
  p_actor uuid, p_organisation uuid, p_user uuid, p_name text,
  p_role text, p_resend boolean, p_competition uuid, p_team uuid
) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_type public.organisation_type;
  v_role text;
  v_pending_organisation text;
  v_email text;
BEGIN
  SELECT o.organisation_type INTO v_type
    FROM public.organisations o
    JOIN public.organisation_memberships m ON m.organisation_id = o.id
    JOIN public.profiles p ON p.id = m.user_id
    WHERE o.id = p_organisation AND o.status = 'active'
      AND m.user_id = p_actor AND m.role = 'super_admin' AND m.active AND p.active
    FOR SHARE OF o, m, p;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'An active organisation administrator is required' USING ERRCODE = '42501';
  END IF;

  IF p_resend THEN
    SELECT m.role INTO v_role FROM public.organisation_memberships m
      JOIN public.profiles p ON p.id = m.user_id
      WHERE m.organisation_id = p_organisation AND m.user_id = p_user AND m.active AND p.active
      FOR SHARE OF m, p;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'An active recipient membership is required' USING ERRCODE = '42501';
    END IF;
  ELSE
    v_role := p_role;
  END IF;
  IF v_role = 'delegated_admin' AND v_type <> 'competition_organiser' THEN
    RAISE EXCEPTION 'Delegated administrators require a competition organiser' USING ERRCODE = '42501';
  END IF;
  IF p_resend THEN RETURN v_role; END IF;

  -- Auth can create an inactive profile before this RPC runs. Only activate
  -- a new account marked by this organisation's service-side invitation.
  SELECT u.raw_app_meta_data->>'thq_pending_invitation_organisation', u.email
    INTO v_pending_organisation, v_email
    FROM auth.users u WHERE u.id = p_user FOR UPDATE;
  INSERT INTO public.profiles (id, full_name, email, active, updated_at)
    SELECT u.id, p_name, u.email, true, now() FROM auth.users u WHERE u.id = p_user
    ON CONFLICT (id) DO NOTHING;
  IF v_pending_organisation = p_organisation::text AND NOT EXISTS (
    SELECT 1 FROM public.organisation_memberships WHERE user_id = p_user
  ) THEN
    UPDATE public.profiles SET active = true, email = v_email, updated_at = now()
      WHERE id = p_user AND NOT active;
  END IF;

  PERFORM 1 FROM public.profiles WHERE id = p_user AND active FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'An active recipient profile is required' USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.organisation_memberships (organisation_id, user_id, role, active)
    VALUES (p_organisation, p_user, v_role, true);

  IF v_role = 'match_official' AND v_type = 'competition_organiser' THEN
    INSERT INTO public.competition_team_official_assignments (organisation_id, competition_id, competition_team_id, user_id)
      SELECT c.organisation_id, c.id, t.id, p_user
      FROM public.competitions c JOIN public.competition_teams t ON t.competition_id = c.id
      WHERE c.organisation_id = p_organisation AND c.id = p_competition AND t.id = p_team;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Select a team in a competition belonging to the organisation' USING ERRCODE = '23503';
    END IF;
  END IF;

  INSERT INTO public.portal_invitations (organisation_id, user_id, send_count, last_sent_at)
    VALUES (p_organisation, p_user, 0, NULL);
  IF v_pending_organisation = p_organisation::text THEN
    UPDATE auth.users
       SET raw_app_meta_data = raw_app_meta_data - 'thq_pending_invitation_organisation'
     WHERE id = p_user;
  END IF;
  RETURN v_role;
END;
$$;

CREATE FUNCTION public.record_portal_invitation_delivery(p_organisation uuid, p_user uuid)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  UPDATE public.portal_invitations SET send_count = send_count + 1, last_sent_at = now()
    WHERE organisation_id = p_organisation AND user_id = p_user;
$$;

REVOKE ALL ON FUNCTION public.find_portal_invitee(text),
  public.prepare_portal_invitation(uuid,uuid,uuid,text,text,boolean,uuid,uuid),
  public.record_portal_invitation_delivery(uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.find_portal_invitee(text),
  public.prepare_portal_invitation(uuid,uuid,uuid,text,text,boolean,uuid,uuid),
  public.record_portal_invitation_delivery(uuid,uuid) TO service_role;
COMMIT;
