const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const read = p => fs.readFileSync(path.join(process.cwd(),p), 'utf8')
const sql = read('supabase/migrations/20261105_participant_representative_assignments.sql')
const service = read('src/services/participantRepresentativeService.ts')

test('representatives may be assigned across multiple clubs, independent of officials', () => {
    assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.participant_representative_assignments/)
    assert.match(sql, /PRIMARY KEY \(organisation_id, club_id, user_id\)/)
    assert.doesNotMatch(sql, /ALTER TABLE public\.competition_team_official_assignments/i)
})
test('cross-organisation references are rejected by composite foreign keys', () => {
    assert.match(sql, /FOREIGN KEY \(organisation_id, club_id\)/)
    assert.match(sql, /FOREIGN KEY \(organisation_id, user_id\)/)
})
test('RLS is enabled and direct authenticated writes are not granted', () => {
    assert.match(sql, /ENABLE ROW LEVEL SECURITY/)
    assert.match(sql, /REVOKE ALL ON public\.participant_representative_assignments FROM PUBLIC, anon, authenticated/)
    assert.match(sql, /GRANT SELECT ON public\.participant_representative_assignments TO authenticated/)
    assert.doesNotMatch(sql, /GRANT (?:ALL|INSERT|UPDATE|DELETE) ON public\.participant_representative_assignments TO authenticated/i)
})
test('assignment writes require an active super admin and target membership', () => {
    assert.match(sql, /m\.role = 'super_admin'/)
    assert.match(sql, /m\.active AND p\.active/)
    assert.match(sql, /IF NOT public\.can_administer_participant_representatives/)
    assert.match(sql, /Representative must be an active organisation member/)
})
test('service invokes scoped RPC and does not write directly to assignments', () => {
    assert.match(service, /rpc\('set_participant_representative_assignment'/)
    assert.match(service, /p_organisation: input\.organisationId/)
    assert.doesNotMatch(service, /\.insert\(|\.delete\(|\.update\(/)
})
