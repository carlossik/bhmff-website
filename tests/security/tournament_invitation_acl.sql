-- Mirror the invitation handler's service-role SELECT privileges on the disposable legacy baseline.
-- The runner executes this after RLS tests to keep their privilege audits independent.
-- Authenticated and anonymous ACLs, RLS policies and RPC permissions are unchanged.
DO $$
DECLARE relation text;
BEGIN
  FOREACH relation IN ARRAY ARRAY['organisations', 'profiles', 'organisation_memberships', 'communication_settings']
  LOOP
    IF NOT has_table_privilege('service_role', 'public.' || relation, 'SELECT') THEN
      RAISE NOTICE 'CI invitation baseline lacks service_role table SELECT on public.%', relation;
    END IF;
  END LOOP;
END;
$$;
GRANT SELECT (id, name, status, organisation_type, delegated_admin_title)
  ON public.organisations TO service_role;
GRANT SELECT (id, active) ON public.profiles TO service_role;
GRANT SELECT (id, role, active, organisation_id, user_id)
  ON public.organisation_memberships TO service_role;
GRANT SELECT (organisation_id, sender_name, reply_to_email)
  ON public.communication_settings TO service_role;
