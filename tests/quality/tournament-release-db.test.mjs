import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

const id = n => '00000000-0000-0000-0000-' + String(n).padStart(12, '0')
const [org, clubOrg, owner, delegate, stranger, manager, official, club, player] = Array.from({length: 9}, (_, i) => id(i + 1))
const db = new PGlite()
after(() => db.close())
const apply = async file => db.exec(await readFile(new URL('../../supabase/migrations/' + file + '.sql', import.meta.url), 'utf8'))
const as = (role, user = '') => db.exec(`RESET ROLE; SELECT set_config('request.jwt.claim.sub', '${user}',false); SET ROLE ${role}`)
const reset = () => db.exec("RESET ROLE; SELECT set_config('request.jwt.claim.sub', '', false)")
const count = async (table, where = '') => (await db.query(`SELECT count(*)::int AS n FROM ${table} ${where}`)).rows[0].n

await db.exec(`
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
 SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid
$$;
CREATE TABLE auth.users(id uuid PRIMARY KEY,email text,raw_app_meta_data jsonb DEFAULT '{}');
CREATE TYPE public.organisation_type AS ENUM ('club','competition_organiser');
CREATE TABLE organisations(id uuid PRIMARY KEY, status text DEFAULT 'active', organisation_type organisation_type, public_site_enabled boolean DEFAULT true, updated_at timestamptz);
CREATE TABLE organisation_memberships(organisation_id uuid, user_id uuid, role text, active boolean DEFAULT true, PRIMARY KEY(organisation_id,user_id));
CREATE TABLE profiles(id uuid PRIMARY KEY, active boolean DEFAULT true, full_name text, email text, updated_at timestamptz);
CREATE TABLE platform_admins(user_id uuid, active boolean);
CREATE FUNCTION is_platform_admin() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
CREATE TABLE competitions(id uuid PRIMARY KEY, organisation_id uuid, published boolean, status text);
CREATE TABLE teams(id uuid PRIMARY KEY, organisation_id uuid, published boolean);
CREATE TABLE venues(organisation_id uuid);
CREATE TABLE organisation_acquisition(organisation_id uuid);
ALTER TABLE competitions ENABLE ROW LEVEL SECURITY;
ALTER TABLE teams ENABLE ROW LEVEL SECURITY;
ALTER TABLE organisation_memberships ENABLE ROW LEVEL SECURITY;
CREATE POLICY existing_competition_access ON competitions TO authenticated USING (true);
CREATE POLICY existing_team_access ON teams TO authenticated USING (true);
CREATE POLICY existing_membership_access ON organisation_memberships TO authenticated USING (true);
CREATE FUNCTION is_platform_admin(uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
CREATE FUNCTION is_active_organisation_member(uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT true $$;
CREATE TABLE competition_teams(id uuid PRIMARY KEY, competition_id uuid);
CREATE TABLE competition_team_official_assignments(organisation_id uuid, competition_id uuid, competition_team_id uuid,user_id uuid);
CREATE TABLE portal_invitations(organisation_id uuid, user_id uuid, send_count int CHECK (send_count > 0), last_sent_at timestamptz NOT NULL, PRIMARY KEY(organisation_id,user_id));
CREATE TABLE clubs(id uuid PRIMARY KEY, organisation_id uuid, name text);
CREATE TABLE players(id uuid PRIMARY KEY, organisation_id uuid, medical_notes text, date_of_birth date, registration_number text, emergency_contact_phone text);
CREATE TABLE coaches(id uuid PRIMARY KEY, organisation_id uuid, email text);
GRANT USAGE ON SCHEMA auth TO authenticated, anon, service_role;
GRANT ALL ON ALL TABLES IN SCHEMA public TO authenticated, service_role;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO anon;
GRANT SELECT (medical_notes) ON players TO anon;
ALTER TABLE players ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Players are viewable" ON players FOR SELECT USING (true);
CREATE POLICY "Admins can manage players" ON players FOR ALL USING (auth.uid() IS NOT NULL);
ALTER TABLE coaches ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Coaches are viewable" ON coaches FOR SELECT USING (true);
INSERT INTO organisations(id,organisation_type) VALUES ('${org}','competition_organiser'), ('${clubOrg}','club');
INSERT INTO clubs VALUES ('${club}','${org}','Synthetic participant'), ('${clubOrg}','${clubOrg}','Synthetic club');
INSERT INTO competitions VALUES ('${id(30)}','${org}',true,'ACTIVE'), ('${id(31)}','${org}',false,'ACTIVE');
INSERT INTO teams VALUES ('${id(32)}','${org}',true), ('${id(33)}','${org}',false);
INSERT INTO players VALUES ('${player}','${org}','synthetic note','2011-01-01','synthetic registration','synthetic phone');
INSERT INTO auth.users(id,email) VALUES ('${owner}','owner@example.test'), ('${delegate}','delegate@example.test'),
 ('${stranger}','stranger@example.test'), ('${manager}','manager@example.test'), ('${official}','official@example.test');
INSERT INTO profiles (id) SELECT id FROM auth.users;
INSERT INTO organisation_memberships VALUES ('${org}','${owner}','super_admin',true), ('${clubOrg}','${owner}','super_admin',true),
 ('${clubOrg}','${stranger}','super_admin',true), ('${org}','${manager}','competition_manager',true),
 ('${org}','${official}','match_official',true);
`)
for (const table of ['clubs', 'communication_settings', 'communication_contacts', 'communication_templates',
    'communication_messages', 'communication_recipients', 'communication_deliveries', 'club_trialists',
    'club_trial_assessments', 'club_trial_invitations', 'club_players', 'club_squad_members', 'club_results', 'club_goals']) {
    if (table !== 'clubs') await db.exec(`CREATE TABLE ${table}(organisation_id uuid); INSERT INTO ${table} VALUES ('${org}'),('${clubOrg}')`)
    await db.exec(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY;
      GRANT SELECT ON ${table} TO authenticated;
      CREATE POLICY synthetic_member_access ON ${table} FOR SELECT TO authenticated USING (true)`)
}
await db.exec(`CREATE FUNCTION public.can_read_private_club(p_org uuid)
    RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
    SELECT EXISTS (SELECT 1 FROM public.platform_admins WHERE user_id = auth.uid() AND active)
      OR EXISTS (SELECT 1 FROM public.organisation_memberships
        WHERE organisation_id = p_org AND user_id = auth.uid() AND active)
    $$;`)
for (const table of ['club_players', 'club_squad_members', 'club_results', 'club_goals']) {
    await db.exec(`GRANT SELECT ON ${table} TO anon;
      CREATE POLICY synthetic_public_read ON ${table} FOR SELECT TO anon USING (true);
      CREATE POLICY private_club_names ON ${table} AS RESTRICTIVE FOR SELECT TO anon, authenticated
        USING (public.can_read_private_club(organisation_id))`)
}
await apply('20261104_participant_terminology')
await apply('20261105_participant_representative_assignments')
await apply('20261106_delegated_admin_role_titles')
await apply('20261107_delegated_assignment_role_guard')
const privacyMigration = await readFile(new URL('../../supabase/migrations/20261211000100_legacy_player_privacy.sql', import.meta.url), 'utf8')
await db.exec(privacyMigration.replace(/COMMIT;\s*$/, ''))
await as('anon')
await assert.rejects(db.query('SELECT medical_notes FROM players'), /permission denied/)
await db.exec('ROLLBACK')
await db.exec(`CREATE POLICY players_emergency_tenant_guard ON players AS RESTRICTIVE TO anon, authenticated
  USING (false) WITH CHECK (false)`)
await apply('20261211000100_legacy_player_privacy')
await apply('20261211000200_delegated_release_guards')
await apply('20261211000300_delegated_private_boundaries')
await apply('20261211000400_portal_invitation_preparation')

test('anonymous table and column grants are removed, including coaches', async () => {
    await as('anon')
    await assert.rejects(db.query('SELECT medical_notes FROM players'), /permission denied/)
    await assert.rejects(db.query('SELECT * FROM coaches'), /permission denied/)
    assert.equal(await count('club_players'), 0)
    assert.equal(await count('club_squad_members'), 0)
    await reset()
    assert.equal(await count('pg_policies', "WHERE policyname = 'players_emergency_tenant_guard'"), 0)
})

test('player CRUD is tenant scoped and requires an active administrator', async () => {
    for (const user of [stranger, delegate, official]) {
        await as('authenticated', user)
        assert.equal(await count('players'), 0)
        assert.equal((await db.query("UPDATE players SET medical_notes = 'changed'")).affectedRows, 0)
        assert.equal((await db.query('DELETE FROM players')).affectedRows, 0)
        await assert.rejects(db.query('INSERT INTO players (id, organisation_id) VALUES ($1,$2)', [id(50), org]), /row-level security/)
    }
    for (const user of [owner, manager]) {
        await as('authenticated', user)
        assert.equal(await count('players'), 1)
        await db.query('INSERT INTO players (id, organisation_id) VALUES ($1,$2)', [id(50), org])
        assert.equal((await db.query("UPDATE players SET registration_number = 'test' WHERE id = $1", [id(50)])).affectedRows, 1)
        assert.equal((await db.query('DELETE FROM players WHERE id = $1', [id(50)])).affectedRows, 1)
    }
    await assert.rejects(db.query('UPDATE players SET organisation_id = $1', [clubOrg]), /row-level security/)
    await reset()
})

test('invitation preparation is service-only, atomic and uses the persisted role on retries', async () => {
    const call = (actor, organisation, role, resend = false, user = delegate) =>
        db.query("SELECT prepare_portal_invitation($1,$2,$3,'Synthetic delegate',$4,$5,NULL,NULL) AS role", [actor, organisation, user, role, resend])
    await as('authenticated', owner)
    await assert.rejects(call(owner, org, 'delegated_admin'), /permission denied/)
    await as('service_role')
    await assert.rejects(call(stranger, org, 'delegated_admin'), /administrator is required/)
    await assert.rejects(call(owner, clubOrg, 'delegated_admin'), /competition organiser/)
    await assert.rejects(call(owner, org, 'match_official', false, stranger), /Select a team/)
    assert.equal(await count('organisation_memberships', `WHERE organisation_id = '${org}' AND user_id = '${stranger}'`), 0)
    await reset()
    await db.query('UPDATE public.profiles SET active=false WHERE id IN ($1,$2)', [delegate, stranger])
    await as('service_role')
    await assert.rejects(call(owner, org, 'content_editor', false, stranger), /active recipient profile/)
    await reset()
    await db.query("UPDATE auth.users SET raw_app_meta_data = jsonb_build_object('thq_pending_invitation_organisation', $2::text) WHERE id=$1", [delegate, clubOrg])
    await as('service_role')
    await assert.rejects(call(owner, org, 'delegated_admin'), /active recipient profile/)
    await reset()
    await db.query("UPDATE auth.users SET raw_app_meta_data = jsonb_build_object('thq_pending_invitation_organisation', $2::text) WHERE id=$1", [delegate, org])
    await as('service_role')
    await assert.rejects(call(owner, org, 'match_official'), /Select a team/)
    await reset()
    assert.equal((await db.query('SELECT active FROM public.profiles WHERE id=$1', [delegate])).rows[0].active, false)
    assert.equal((await db.query('SELECT raw_app_meta_data FROM auth.users WHERE id=$1', [delegate])).rows[0].raw_app_meta_data.thq_pending_invitation_organisation, org)
    await as('service_role')
    await call(owner, org, 'delegated_admin')
    await reset()
    assert.equal((await db.query('SELECT active FROM public.profiles WHERE id=$1', [delegate])).rows[0].active, true)
    assert.deepEqual((await db.query('SELECT raw_app_meta_data FROM auth.users WHERE id=$1', [delegate])).rows[0].raw_app_meta_data, {})
    await db.query('UPDATE public.profiles SET active=true WHERE id=$1', [stranger])
    await as('service_role')
    assert.equal((await db.query('SELECT send_count FROM portal_invitations')).rows[0].send_count, 0)
    await assert.rejects(call(owner, org, 'super_admin'), /duplicate key/)
    const retry = await call(owner, org, 'super_admin', true)
    assert.equal(retry.rows[0].role, 'delegated_admin')
    await db.query('SELECT record_portal_invitation_delivery($1,$2)', [org, delegate])
    assert.equal((await db.query('SELECT send_count FROM portal_invitations')).rows[0].send_count, 1)
    await reset()
})

test('delegates only see own assignments and revoked assignments cannot return', async () => {
    const assign = () => db.query('SELECT set_participant_representative_assignment($1,$2,$3,true)', [org, delegate, club])
    await as('authenticated', owner)
    await assign()
    await assert.rejects(db.query('SELECT set_participant_representative_assignment($1,$2,$3,true)',
        [org, delegate, clubOrg]), /representative_club_same_organisation/)
    await as('authenticated', stranger)
    assert.equal(await count('participant_representative_assignments'), 0)
    await as('authenticated', delegate)
    assert.equal(await count('participant_representative_assignments'), 1)
    assert.deepEqual((await db.query('SELECT * FROM list_my_delegated_assignments($1)', [org])).rows,
        [{ club_id: club, participant_name: 'Synthetic participant' }])
    for (const table of ['clubs', 'communication_settings', 'club_trialists', 'club_trial_assessments', 'club_players', 'club_squad_members']) {
        assert.equal(await count(table, `WHERE organisation_id = '${org}'`), 0)
    }
    assert.equal(await count('players'), 0)
    assert.equal((await db.query('SELECT can_read_private_club($1) AS legacy', [org])).rows[0].legacy, true)
    assert.equal(await count('teams'), 1)
    assert.equal(await count('competitions'), 1)
    assert.equal(await count('organisation_memberships', `WHERE organisation_id = '${org}'`), 1)
    assert.equal((await db.query('DELETE FROM teams')).affectedRows, 0)
    await assert.rejects(db.query("SELECT mark_onboarding_complete($1)", [org]), /do not have access/)
    await assert.rejects(assign(), /Only active/)
    await assert.rejects(db.query('INSERT INTO participant_representative_assignments VALUES ($1,$2,$3)', [org, club, delegate]), /permission denied/)
    await assert.rejects(db.query("UPDATE organisations SET delegated_admin_title = 'Privilege escalation' WHERE id = $1", [org]), /active competition organiser administrator/)
    await reset()
    await db.query("UPDATE organisations SET status = 'suspended' WHERE id = $1", [org])
    await as('authenticated', delegate)
    assert.equal(await count('participant_representative_assignments'), 0)
    await reset()
    await db.query("UPDATE organisations SET status = 'active' WHERE id = $1", [org])
    await as('authenticated', owner)
    await assert.rejects(db.query("UPDATE organisations SET organisation_type = 'club' WHERE id = $1", [org]), /delegated_organisation_type_fkey/)
    for (const [revoke, reappoint] of [
        ["active = false", "active = true"],
        ["role = 'content_editor'", "role = 'delegated_admin'"],
    ]) {
        await as('authenticated', owner)
        await assign()
        await db.query(`UPDATE organisation_memberships SET ${revoke} WHERE organisation_id = $1 AND user_id = $2`, [org, delegate])
        await as('authenticated', delegate)
        assert.equal(await count('participant_representative_assignments'), 0)
        await as('authenticated', owner)
        await db.query(`UPDATE organisation_memberships SET ${reappoint} WHERE organisation_id = $1 AND user_id = $2`, [org, delegate])
        await as('authenticated', delegate)
        assert.equal(await count('participant_representative_assignments'), 0)
    }
    assert.equal((await db.query("UPDATE organisation_memberships SET role = 'delegated_admin' WHERE organisation_id = $1 AND user_id = $2", [org, owner])).affectedRows, 0)
    await reset()
})

test('Club Management keeps valid settings and rejects delegated roles and titles', async () => {
    await as('authenticated', owner)
    await assert.rejects(db.query("INSERT INTO organisation_memberships VALUES ($1,$2,'delegated_admin',true)", [clubOrg, delegate]), /administrator|foreign key/)
    await assert.rejects(db.query("SELECT set_delegated_admin_title($1,'Coordinator')", [clubOrg]), /active competition organiser administrator/)
    await assert.rejects(db.query("UPDATE organisations SET delegated_admin_title = 'Coordinator' WHERE id = $1", [clubOrg]), /active competition organiser administrator/)
    await db.query("SELECT set_delegated_admin_title($1,'Coordinator')", [org])
    for (const value of ['club', 'school', 'university', 'academy', 'participant']) {
        await db.query('UPDATE organisations SET participant_terminology = $1 WHERE id = $2', [value, org])
        assert.equal((await db.query('SELECT participant_terminology FROM organisations WHERE id = $1', [org])).rows[0].participant_terminology, value)
    }
    await assert.rejects(db.query("UPDATE organisations SET participant_terminology = 'invalid'"), /check constraint/)
    await reset()
})


test('authorised Club Management access respects tenant, membership, profile and organisation state', async () => {
    const rows = () => db.query('SELECT organisation_id FROM club_players')
    await as('authenticated', stranger)
    assert.deepEqual((await rows()).rows, [{ organisation_id: clubOrg }])
    await reset()
    for (const [disable, restore] of [
        ["UPDATE organisation_memberships SET active = false WHERE user_id = $1", "UPDATE organisation_memberships SET active = true WHERE user_id = $1"],
        ["UPDATE profiles SET active = false WHERE id = $1", "UPDATE profiles SET active = true WHERE id = $1"],
        ["UPDATE organisations SET status = 'suspended' WHERE id = $1", "UPDATE organisations SET status = 'active' WHERE id = $1"],
    ]) {
        const target = disable.includes('UPDATE organisations') ? clubOrg : stranger
        await db.query(disable, [target])
        await as('authenticated', stranger)
        assert.deepEqual((await rows()).rows, [])
        assert.equal(await count('club_squad_members'), 0)
        await reset()
        await db.query(restore, [target])
    }
    await as('authenticated', stranger)
    assert.deepEqual((await rows()).rows, [{ organisation_id: clubOrg }])
    await reset()
})
