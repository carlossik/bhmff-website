const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const read = rel => fs.readFileSync(path.join(process.cwd(), rel), 'utf8')

test('delegated administrator invitation retains existing role infrastructure', () => {
  const edge = read('supabase/functions/invite-admin-user/index.ts')
  const ui = read('src/components/admin/Users/UserManagement.tsx')
  assert.match(edge, /'delegated_admin'/)
  assert.match(ui, /value: "delegated_admin"/)
  for (const role of ['super_admin', 'competition_manager', 'match_official', 'content_editor']) {
    assert.ok(edge.includes(`'${role}'`), `${role} must remain valid`)
  }
})

test('custom role title is loaded server-side for invitation emails', () => {
  const edge = read('supabase/functions/invite-admin-user/index.ts')
  assert.match(edge, /delegated_admin_title/)
  assert.match(edge, /delegatedAdminTitle:\s*organisation\.delegated_admin_title/)
  assert.match(edge, /htmlEscape\(/)
})

test('the role stays deny-by-default for participant data', () => {
  const access = read('src/services/accessControl.ts')
  assert.match(access, /delegated_admin:\s*\[\s*'Dashboard'\s*,?\s*\]/)
  const sql = read('supabase/migrations/20261107_delegated_assignment_role_guard.sql')
  assert.match(sql, /m\.role = 'delegated_admin'/)
  assert.doesNotMatch(sql, /(?:CREATE|ALTER) POLICY[^;]*ON public\.players/i)
})

test('assignment UI uses only server-side guarded functions', () => {
  const panel = read('src/components/admin/Users/DelegatedAssignmentsManager.tsx')
  assert.match(panel, /participantRepresentativeService\.setAssignment/)
  assert.match(panel, /participantRepresentativeService\.list/)
  assert.doesNotMatch(panel, /\.from\('participant_representative_assignments'\)\.insert/)
  assert.match(panel, /delegates\.filter\(user => user\.role === 'delegated_admin'/)
})

test('role guard retains super-admin protection and rejects other organisations', () => {
  const sql = read('supabase/migrations/20261107_delegated_assignment_role_guard.sql')
  assert.match(sql, /can_administer_participant_representatives\(p_organisation\)/)
  assert.match(sql, /c\.organisation_id = p_organisation/)
  assert.match(sql, /m\.organisation_id = p_organisation/)
})
