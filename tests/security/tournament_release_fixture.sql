INSERT INTO auth.users (id, email) VALUES
  ('f2000000-0000-4000-8000-000000000001','release-owner@example.invalid'),
  ('f2000000-0000-4000-8000-000000000002','release-other@example.invalid'),
  ('f2000000-0000-4000-8000-000000000003','release-delegate@example.invalid');
INSERT INTO public.profiles (id, role, active)
SELECT id, 'match_official', true FROM auth.users WHERE email LIKE 'release-%@example.invalid'
ON CONFLICT (id) DO UPDATE SET active = true;
INSERT INTO public.organisations (id, name, slug, status, organisation_type) VALUES
  ('f2000000-0000-4000-8000-000000000010','Release tournament','release-tournament','active','competition_organiser'),
  ('f2000000-0000-4000-8000-000000000011','Release club','release-club','active','club'),
  ('f2000000-0000-4000-8000-000000000012','Release race','release-race','active','competition_organiser');
INSERT INTO public.organisation_memberships (organisation_id,user_id,role,active) VALUES
  ('f2000000-0000-4000-8000-000000000010','f2000000-0000-4000-8000-000000000001','super_admin',true),
  ('f2000000-0000-4000-8000-000000000011','f2000000-0000-4000-8000-000000000002','super_admin',true),
  ('f2000000-0000-4000-8000-000000000010','f2000000-0000-4000-8000-000000000003','delegated_admin',true);
INSERT INTO public.clubs (id,organisation_id,name) VALUES
  ('f2000000-0000-4000-8000-000000000020','f2000000-0000-4000-8000-000000000010','Assigned participant');
INSERT INTO public.players (organisation_id,full_name,medical_notes) VALUES
  ('f2000000-0000-4000-8000-000000000010','Release test player','test only');
INSERT INTO public.coaches (organisation_id,first_name,last_name,email) VALUES
  ('f2000000-0000-4000-8000-000000000010','Synthetic','Coach','release-coach@example.invalid');
