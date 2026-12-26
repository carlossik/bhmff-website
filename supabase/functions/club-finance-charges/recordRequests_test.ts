import '../_shared/financeRequestMessage_test.ts'
import assert from 'node:assert/strict'
import { recordRequests } from './recordRequests.ts'

function setup() {
    const members = ['a','b'].map(n => ({
        id:crypto.randomUUID(), organisation_id:'org', player_id:n, season_id:'season', team_id:'team', active:true,
    }))
    const body = {organisationId:'org',requestId:crypto.randomUUID(),currency:'GBP',description:'Training',
        dueDate:'2099-04-01',amountDue:12.34,squadMemberIds:members.map(row=>row.id)}
    const charges: Record<string,unknown>[] = []
    const client = { from(table:string) {
        if (table === 'club_squad_members') {
            let rows = members
            const q = {select:()=>q,eq(k:keyof typeof members[number],v:unknown) {
                rows = rows.filter(row=>row[k]===v)
                return q
            }, in:(_:string, ids:string[])=>({data:rows.filter(r=>ids.includes(r.id))})}
            return q
        }
        assert.equal(table,'club_player_charges')
        return {insert:(rows:Record<string,unknown>[])=>({select:()=>{
            if(charges.some(row=>row.id===rows[0].id)) return {error:'duplicate'}
            charges.push(...rows)
            return {data:rows.map(row=>({id:row.id??crypto.randomUUID()}))}
        }})}
    }}
    const ctx = {client,role:'treasurer',user:{id:'staff'},organisationId:'org',currency:'GBP'}
    return {members,charges,body,ctx,run:()=>recordRequests(ctx as unknown as Parameters<typeof recordRequests>[0],body)}
}

Deno.test('REC-003 one atomic unpaid charge per recipient, retry denied',async()=>{
    const {run,charges,body} = setup()
    assert.equal((await run()).length,2)
    await assert.rejects(run())
    assert.equal(charges.length,2)
    assert.equal(charges[0].id,body.requestId)
    assert.equal(new Set(charges.map(row=>row.id)).size,2)
    for(const row of charges) assert.equal(typeof row.id,'string')
    for(const [i,row] of charges.entries()){
        assert.equal(row.amount_paid,0)
        assert.equal(row.amount_due,12.34)
        assert.equal(row.payment_status,'not_due')
        assert.equal(row.squad_member_id,body.squadMemberIds[i])
        assert.equal(row.currency,'GBP')
        assert.equal(row.created_by,'staff')
        assert.equal(row.organisation_id,'org')
    }
})
Deno.test('REC-003 wrong club, inactive, duplicate players and limited roles deny whole batch',async()=>{
    for(const change of [{organisation_id:'other'},{active:false},{player_id:'a'},{season_id:''}]){
        const {members,run,charges}=setup()
        Object.assign(members[1],change)
        await assert.rejects(run())
        assert.equal(charges.length,0)
    }
    for(const role of ['platform_admin','committee_viewer','team_manager','unknown']){
        const {ctx,run}=setup()
        ctx.role=role
        await assert.rejects(run(),/Full club/)
    }
})
Deno.test('REC-003 currency, precision, selection, scope and date checks precede writes',async()=>{
    for(const patch of [{currency:'USD'},{organisationId:'other'},{amountDue:0},{amountDue:1.111},
        {squadMemberIds:[]},{dueDate:'2026-02-31'},{description:' '}]){
        const {body,run,charges}=setup()
        Object.assign(body,patch)
        await assert.rejects(run())
        assert.equal(charges.length,0)
    }
    const {body,ctx,run}=setup()
    ctx.currency=body.currency='JPY'
    await assert.rejects(run())
})

Deno.test('FIN-005 collection scope is metadata only and cannot change the fee type',async()=>{
    const fixture=setup()
    Object.assign(fixture.body,{collectionCategory:'https://example.invalid'})
    await assert.rejects(fixture.run())
    Object.assign(fixture.body,{collectionCategory:'monthly_fee'})
    await fixture.run()
    assert.equal(fixture.charges[0].charge_type,'custom')
    assert.deepEqual(fixture.charges[0].metadata,{payment_request_id:fixture.body.requestId,collection_category:'monthly_fee'})
})
