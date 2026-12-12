import { readFile } from 'node:fs/promises'
import { runInNewContext } from 'node:vm'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import ts from 'typescript'

const source = await readFile(new URL('../../src/services/accessControl.ts', import.meta.url), 'utf8')
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText

function fixture({ titleError, active = true } = {}) {
    const rows = {
        profiles: [{ id: 'user', active }],
        platform_admins: [],
        organisation_memberships: [
            { user_id: 'user', organisation_id: 'club', active: true, role: 'super_admin' },
            { user_id: 'user', organisation_id: 'tournament', active: true, role: 'delegated_admin' },
            { user_id: 'user', organisation_id: 'wrong-type', active: true, role: 'delegated_admin' },
            { user_id: 'user', organisation_id: 'suspended', active: true, role: 'delegated_admin' },
            { user_id: 'user', organisation_id: 'inactive', active: false, role: 'super_admin' },
        ],
        organisations: [
            { id: 'club', organisation_type: 'club', status: 'active' },
            { id: 'tournament', organisation_type: 'competition_organiser', status: 'active', delegated_admin_title: 'School Coordinator' },
            { id: 'wrong-type', organisation_type: 'club', status: 'active' },
            { id: 'suspended', organisation_type: 'competition_organiser', status: 'suspended' },
            { id: 'inactive', organisation_type: 'club', status: 'active' },
        ],
    }
    let storedOrg = 'club'
    const supabase = {
        auth: { async getUser() { return { data: { user: { id: 'user' } } } } },
        from(table) {
            let matches = rows[table]
            let error
            return {
                select(columns) {
                    if (columns === 'id, delegated_admin_title') error = titleError
                    return this
                },
                eq(column, value) { matches = matches.filter(row => row[column] === value); return this },
                in(column, values) { matches = matches.filter(row => values.includes(row[column])); return this },
                order() { return this },
                async maybeSingle() { return { data: matches[0] ?? null, error } },
                then(resolve) { return Promise.resolve({ data: error ? null : matches, error }).then(resolve) },
            }
        },
    }
    const exports = {}
    runInNewContext(compiled, {
        exports,
        window: { localStorage: { getItem: () => storedOrg } },
        require(name) {
            if (name === '../lib/supabaseClient') return { supabase }
            if (name === '../config/planEntitlements') return {}
            throw new Error('Unexpected dependency ' + name)
        },
    })
    return { load: exports.getCurrentAdminProfile, select: org => { storedOrg = org } }
}

test('session profile switches between independent administrator and delegated roles', async () => {
    const { load, select } = fixture()
    assert.equal((await load()).role, 'super_admin')
    select('tournament')
    const delegate = await load()
    assert.equal(delegate.role, 'delegated_admin')
    assert.equal(delegate.currentOrganisation.delegated_admin_title, 'School Coordinator')
    assert.deepEqual(Array.from(delegate.organisationAccess, row => row.organisation.id), ['club', 'tournament'])
    for (const unavailable of ['wrong-type', 'suspended', 'inactive']) {
        select(unavailable)
        assert.equal((await load()).currentOrganisation.id, 'club')
    }
})

test('older schemas load administrator profiles and other title errors are surfaced', async () => {
    const older = fixture({ titleError: { code: '42703', message: 'missing column' } })
    assert.equal((await older.load()).role, 'super_admin')
    older.select('tournament')
    assert.equal((await older.load()).currentOrganisation.delegated_admin_title, undefined)
    await assert.rejects(fixture({ titleError: { code: '42501', message: 'denied' } }).load(), /denied/)
    await assert.rejects(fixture({ active: false }).load(), /inactive/)
})
