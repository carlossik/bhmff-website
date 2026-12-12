BEGIN;
CREATE FUNCTION pg_temp.require(ok boolean, label text)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'FAIL: %', label; END IF;
END;
$$;

SELECT pg_temp.require(NOT EXISTS (
  SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'players'
  AND policyname IN ('players_emergency_tenant_guard', 'Players are viewable', 'Admins can manage players')
), 'legacy and emergency policies replaced');
SELECT pg_temp.require(NOT has_any_column_privilege('anon', 'public.players', 'SELECT')
  AND NOT has_any_column_privilege('anon', 'public.coaches', 'SELECT'), 'anonymous column grants removed');

SET LOCAL ROLE anon;
DO $$ BEGIN
  BEGIN
    PERFORM medical_notes FROM public.players;
    RAISE EXCEPTION 'anonymous player read allowed';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM email FROM public.coaches;
    RAISE EXCEPTION 'anonymous coach read allowed';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','f2000000-0000-4000-8000-000000000001',true);
SELECT pg_temp.require((SELECT count(*) = 1 FROM public.players), 'owner player read');
SELECT pg_temp.require((SELECT count(*) = 1 FROM public.coaches), 'owner coach read');
INSERT INTO public.players (organisation_id,full_name) VALUES ('f2000000-0000-4000-8000-000000000010','CRUD test');
UPDATE public.players SET medical_notes = 'synthetic' WHERE full_name = 'CRUD test';
DELETE FROM public.players WHERE full_name = 'CRUD test';
SELECT public.set_participant_representative_assignment('f2000000-0000-4000-8000-000000000010',
  'f2000000-0000-4000-8000-000000000003','f2000000-0000-4000-8000-000000000020',true);

SELECT set_config('request.jwt.claim.sub','f2000000-0000-4000-8000-000000000002',true);
SELECT pg_temp.require((SELECT count(*) = 0 FROM public.players), 'cross-organisation player read');
SELECT pg_temp.require((SELECT count(*) = 0 FROM public.coaches), 'cross-organisation coach read');
DO $$ DECLARE touched int; BEGIN
  UPDATE public.players SET medical_notes = 'changed';
  GET DIAGNOSTICS touched = ROW_COUNT;
  IF touched <> 0 THEN RAISE EXCEPTION 'cross-organisation update'; END IF;
  DELETE FROM public.players;
  GET DIAGNOSTICS touched = ROW_COUNT;
  IF touched <> 0 THEN RAISE EXCEPTION 'cross-organisation delete'; END IF;
  BEGIN
    INSERT INTO public.players (organisation_id,full_name)
      VALUES ('f2000000-0000-4000-8000-000000000010','Denied test');
    RAISE EXCEPTION 'cross-organisation insert';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;
SELECT pg_temp.require((SELECT count(*) = 0 FROM public.participant_representative_assignments), 'other tenant cannot view assignments');
DO $$ BEGIN
  BEGIN
    PERFORM public.set_delegated_admin_title('f2000000-0000-4000-8000-000000000011','Forbidden');
    RAISE EXCEPTION 'Club Management title allowed';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;

SELECT set_config('request.jwt.claim.sub','f2000000-0000-4000-8000-000000000003',true);
SELECT pg_temp.require((SELECT count(*) = 0 FROM public.players), 'delegate cannot view private players');
SELECT pg_temp.require((SELECT count(*) = 0 FROM public.coaches), 'delegate cannot view private coaches');
SELECT pg_temp.require((SELECT count(*) = 1 FROM public.list_my_delegated_assignments('f2000000-0000-4000-8000-000000000010')), 'delegate sees only assignment');
DO $$ BEGIN
  BEGIN
    PERFORM public.set_participant_representative_assignment(
      'f2000000-0000-4000-8000-000000000010','f2000000-0000-4000-8000-000000000003',
      'f2000000-0000-4000-8000-000000000020',false);
    RAISE EXCEPTION 'delegate can edit assignments';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    INSERT INTO public.participant_representative_assignments(organisation_id,user_id,club_id)
    VALUES ('f2000000-0000-4000-8000-000000000010','f2000000-0000-4000-8000-000000000003',
      'f2000000-0000-4000-8000-000000000020');
    RAISE EXCEPTION 'delegate can write assignments directly';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;

RESET ROLE;
UPDATE public.organisations SET status = 'suspended' WHERE slug = 'release-tournament';
SET LOCAL ROLE authenticated;
SELECT pg_temp.require((SELECT count(*) = 0 FROM public.participant_representative_assignments), 'suspension removes access');
RESET ROLE;
UPDATE public.organisations SET status = 'active' WHERE slug = 'release-tournament';
UPDATE public.organisation_memberships SET active = false WHERE user_id = 'f2000000-0000-4000-8000-000000000003';
UPDATE public.organisation_memberships SET active = true WHERE user_id = 'f2000000-0000-4000-8000-000000000003';
SET LOCAL ROLE authenticated;
SELECT pg_temp.require((SELECT count(*) = 0 FROM public.participant_representative_assignments), 'reactivation requires reassignment');
ROLLBACK;
