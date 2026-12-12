const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = (p) => fs.readFileSync(path.join(process.cwd(), p), 'utf8');
const migration = 'supabase/migrations/20261106_delegated_admin_role_titles.sql';

test('membership constraint includes delegated_admin but preserves existing roles', () => {
  const sql = read(migration);
  for (const role of ['delegated_admin', 'content_editor', 'match_official', 'competition_manager', 'super_admin']) {
    assert.ok(sql.includes(`'${role}'`), `${role} omitted`);
  }
});
test('custom role title write requires active super_admin and a valid length', () => {
  const sql = read(migration);
  assert.match(sql, /m\.role = 'super_admin'/);
  assert.match(sql, /m\.active AND p\.active AND o\.status = 'active'/);
  assert.match(sql, /BETWEEN 3 AND 60/);
  assert.match(sql, /SECURITY DEFINER SET search_path = ''/);
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.set_delegated_admin_title/);
});
test('delegated_admin remains deny-by-default in admin UI', () => {
  const source = read('src/services/accessControl.ts');
  assert.match(source, /\| 'delegated_admin'/);
  assert.match(source, /delegated_admin:\s*\[\s*'Dashboard',\s*\]/);
  assert.doesNotMatch(source, /delegated_admin:\s*\[[^\]]*(?:'User Access'|'Squad'|'Teams')/);
});
test('User Access configures title through authenticated RPC only', () => {
  const component = read('src/components/admin/Users/DelegatedRoleTitleSettings.tsx');
  const management = read('src/components/admin/Users/UserManagement.tsx');
  assert.match(component, /\.rpc\('set_delegated_admin_title'/);
  assert.match(management, /currentProfile\.currentMembership\.role === 'super_admin'/);
  assert.match(management, /<DelegatedRoleTitleSettings/);
});
test('no school/player permissions are changed in title migration', () => {
  const sql = read(migration);
  assert.doesNotMatch(sql, /CREATE POLICY[^;]*(?:players|teams)/i);
  assert.doesNotMatch(sql, /GRANT (?:INSERT|UPDATE|DELETE) ON public\.(?:players|teams)/i);
});
