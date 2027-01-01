import { strict as assert } from 'node:assert'
import { syncAcademyFixture } from '../../supabase/functions/_shared/whatsapp/academyFixtureSync.ts'
import { clubFixtureWhatsAppBody as body } from '../../supabase/functions/_shared/whatsapp/clubFixture.ts'
import { tournamentHqWaba as waba,tournamentHqManagedPhone as phone } from '../../supabase/functions/_shared/whatsapp/senderIdentity.ts'

Deno.test('Only exact managed sender and approved copy can refresh Academy fixture status',async()=>{
    const env={THQ_MANAGED_SHARED_WHATSAPP_ACCESS_TOKEN:'synthetic',THQ_WHATSAPP_DRY_RUN:'true',
        THQ_MANAGED_SHARED_WHATSAPP_ENABLED:'false',THQ_MANAGED_SHARED_WHATSAPP_WABA_ID:waba,
        THQ_MANAGED_SHARED_WHATSAPP_PHONE_ID:phone,PLATFORM_CUSTOMER_META_PHONE_NUMBER_ID:''}
    const prior=Object.keys(env).map(k=>[k,Deno.env.get(k)] as const)
    try {
        for (const [key,value] of Object.entries(env)) Deno.env.set(key,value)
        for(const bad of ['sender','status','template','category','body','audit','valid']){
            let writes=0,audits=0
            const row={id:'synthetic',synced_at:'2026-01-01',draft:{body,header:'',footer:'',quickReplies:[],
                category:'UTILITY',name:'fixture_update',locale:'en',examples:[]}}
            const admin={from:(table:string)=>({
                insert(){assert.equal(table,'whatsapp_template_review_events');audits++;return {error:bad==='audit'}},select(){return this},eq(){return this},match(){return this},is(){return this},
                single(){return {data:row}},update(values:Record<string,string>){
                    assert.equal(table,'whatsapp_workspace_templates')
                    assert.deepEqual(Object.keys(values).sort(),['synced_at','updated_at'])
                    writes++
                    return this
                }
            })}
            const result=await syncAcademyFixture(admin as unknown as Parameters<typeof syncAcademyFixture>[0],async(path,_token,method='GET')=>{
                assert.equal(method,'GET')
                assert.ok(path.startsWith(waba+'/'))
                if(path.includes('/phone_numbers'))return {data:[{id:bad==='sender'?'other':phone,status:'CONNECTED',display_phone_number:'1595'}]}
                return {data:[{id:bad==='template'?'111':'1832120331129044',name:'fixture_update',language:'en',
                    status:bad==='status'?'PENDING':'APPROVED',category:bad==='category'?'MARKETING':'UTILITY',
                    components:[{type:'BODY',text:bad==='body'?'different':body}]}]}
            })
            assert.equal(result,bad==='valid')
            assert.equal(writes,bad==='valid'?1:0)
            assert.equal(audits,['audit','valid'].includes(bad)?1:0)
        }
    } finally {
        for(const [key,value] of prior) if(value===undefined) Deno.env.delete(key);else Deno.env.set(key,value)
    }
})
