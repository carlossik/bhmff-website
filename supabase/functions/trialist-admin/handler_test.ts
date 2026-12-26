import { handleTrial } from './handler.ts'
import assert from 'node:assert/strict'

function fixture() {
    const email = 'guardian@example.invalid'
    const db: Record<string, Record<string, unknown>[]> = {
        organisation_memberships: [{ organisation_id: 'club', active: true, role: 'competition_manager', user_id: 'staff' }],
        club_trialists: [{ organisation_id: 'club', id: 'trial', team_id: 'team', updated_at: 'v1',
            guardian_email: email, email: 'child@example.invalid', date_of_birth: null }],
        communication_contacts: [{ id: 'guardian', organisation_id: 'club', team_id: 'team', email,
            subject_type: 'guardian', active: true, operational_email_enabled: true }],
        club_trial_guardian_verifications: [],
        club_calendar_guardians: [],
        teams: [],
    }
    let loggedIn = true
    const client = () => ({
        auth: { getUser: () => ({data: {user: loggedIn ? {id:'staff'} : null}}) },
        from(table: string) {
            let rows = db[table]
            let remove = false
            const query = {
                select: () => query,
                eq(column: string, value: unknown) {
                    rows = rows.filter(row => row[column] === value)
                    return query
                },
                is: (column: string, value: unknown) => query.eq(column, value),
                limit: (n: number) => ({ data: rows.slice(0,n) }),
                maybeSingle: () => ({data: rows.length === 1 ? rows[0] : null}),
                upsert(row: Record<string,unknown>) { db[table] = [row]; return {} },
                delete() { remove = true; return query },
                then(resolve: (x: object) => void) {
                    if (remove) db[table] = db[table].filter(row => !rows.includes(row))
                    resolve({})
                },
            }
            return query
        },
    })
    async function call(action: string, patch = {}) {
        const response = await handleTrial(new Request('http://localhost/', {
            method: 'POST', body: JSON.stringify({action, organisationId: 'club', trialistId: 'trial',
                confirmed: true, updatedAt: 'v1', guardianEmail: email, teamId: 'team', ...patch}),
        }), client as unknown as Parameters<typeof handleTrial>[1],
        name => name === 'RESEND_API_KEY' ? undefined : 'synthetic')
        return [response.status, await response.json()] as const
    }
    return {db, call, logout() { loggedIn = false }}
}

Deno.test('REC-001 verification and revocation gate both youth delivery paths before provider access', async () => {
    const {db, call} = fixture()
    assert.equal((await call('verify_guardian', {confirmed:false}))[0],409)
    assert.equal((await call('verify_guardian', {updatedAt:'old'}))[0],409)
    assert.deepEqual(await call('verify_guardian'), [200,{verified:true}])
    assert.equal(db.club_trial_guardian_verifications[0].verified_by,'staff')
    assert.match((await call('send_report'))[1].error, /email is not configured/)
    db.communication_contacts[0].operational_email_enabled = false
    assert.equal((await call('send_report'))[0],409)
    db.communication_contacts[0].operational_email_enabled = true
    assert.deepEqual(await call('revoke_guardian'),[200,{verified:false}])
    assert.equal(db.club_trial_guardian_verifications.length,0)
    for (const action of ['send_invitation','send_report']) assert.equal((await call(action))[0],409)
})
Deno.test('REC-001 rejects anonymous, delegated, inactive and cross-tenant operations', async () => {
    for (const action of ['verify_guardian','revoke_guardian']) {
        const {db,call,logout} = fixture()
        assert.equal((await call(action,{organisationId:'foreign'}))[0],403)
        db.club_trialists[0].organisation_id = 'foreign'
        assert.equal((await call(action))[0],404)
        db.organisation_memberships[0].active = false
        assert.equal((await call(action))[0],403)
        Object.assign(db.organisation_memberships[0],{active:true,role:'delegated_admin'})
        assert.equal((await call(action))[0],403)
        logout()
        assert.equal((await call(action))[0],401)
    }
})
Deno.test('REC-001 wrong team, tenant, ambiguous or revoked linked guardian cannot verify', async () => {
    for (const change of [{team_id:'other'},{organisation_id:'other'},{active:false},{subject_type:'player'}]) {
        const {db,call} = fixture()
        Object.assign(db.communication_contacts[0], change)
        assert.equal((await call('verify_guardian'))[0],409)
    }
    const {db,call} = fixture()
    db.communication_contacts.push({...db.communication_contacts[0]})
    assert.equal((await call('verify_guardian'))[0],409)
    db.communication_contacts.pop()
    db.club_trialists[0].linked_player_id = 'player'
    db.club_calendar_guardians.push({contact_id:'guardian',player_id:'player',email:db.communication_contacts[0].email,revoked_at:null})
    assert.equal((await call('verify_guardian'))[0],200)
    db.club_calendar_guardians[0].revoked_at = 'revoked'
    assert.equal((await call('send_invitation'))[0],409)
    assert.equal((await call('verify_guardian'))[0],409)
})
