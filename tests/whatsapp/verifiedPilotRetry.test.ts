import { strict as assert } from 'node:assert'
import { academyPilotOrganisation as org, pilotOperation as op } from '../../supabase/functions/_shared/whatsapp/academyManagedPilot.ts'
import { clubFixtureWhatsAppBody as text } from '../../supabase/functions/_shared/whatsapp/clubFixture.ts'
import { tournamentHqWaba as waba, tournamentHqManagedPhone as phone } from '../../supabase/functions/_shared/whatsapp/senderIdentity.ts'

let handler: (req:Request)=>Promise<Response>
const serve = Deno.serve
try {
    Object.assign(Deno,{serve:(fn:typeof handler)=>{handler=fn}})
    await import('../../supabase/functions/communications/index.ts')
} finally { Deno.serve=serve }

const id=(n:number)=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0')
const actor=id(1), staff=id(2), fixture=id(3), original=id(4), destination='+447700900370'
const flags={
    SUPABASE_URL:'http://localhost:54321',SUPABASE_SERVICE_ROLE_KEY:'synthetic',THQ_WHATSAPP_DRY_RUN:'true',
    THQ_MANAGED_SHARED_WHATSAPP_ENABLED:'false',THQ_MANAGED_SHARED_WHATSAPP_WABA_ID:waba,
    THQ_MANAGED_SHARED_WHATSAPP_PHONE_ID:phone,THQ_MANAGED_SHARED_WHATSAPP_ACCESS_TOKEN:'synthetic',
    THQ_WHATSAPP_TEST_ORGANISATION_ID:org,THQ_ACADEMY_MANAGED_PILOT_ACTOR_ID:actor,
    THQ_ACADEMY_MANAGED_PILOT_CONTACT_ID:staff,THQ_ACADEMY_MANAGED_PILOT_FIXTURE_ID:fixture,
    THQ_ACADEMY_MANAGED_PILOT_OPERATION_ID:op,THQ_ACADEMY_MANAGED_PILOT_RECIPIENT_E164:destination,
    THQ_ACADEMY_MANAGED_PILOT_EXPIRES_AT:new Date(Date.now()+600000).toISOString(),
    THQ_ACADEMY_MANAGED_PILOT_RETRY_DELIVERY_ID:original,THQ_META_APP_ID:'123',THQ_META_APP_SECRET:'test',
    THQ_META_GRAPH_VERSION:'v25.0',THQ_META_WEBHOOK_VERIFY_TOKEN:'test',THQ_WHATSAPP_ENCRYPTION_KEY:'test',
}
const input={organisationId:org,action:'send',sourceType:'manual_message',routingMode:'explicit',channels:['whatsapp'],
    body:'Fixture',fixtureId:fixture,whatsappOperationId:op,whatsappSenderModel:'managed_shared',whatsappConsentConfirmed:true,
    recipients:[{contactId:staff,recipientName:'Coach',whatsappPhone:destination}],
    whatsappTemplate:{name:'fixture_update',language:'en',parameters:{
        'body:1':'Team vs Test','body:2':'12 January 2027','body:3':'11:00','body:4':'Test Venue'}}}
async function send(){
    const response=await handler(new Request('http://localhost/communications',{method:'POST',
        headers:{Authorization:'Bearer synthetic','Content-Type':'application/json'},body:JSON.stringify(input)}))
    return {...await response.json(),http:response.status}
}
Deno.test('managed fixture staff retry with two verified guardians, one disabled, keeps a single claim',async()=>{
    const before=globalThis.fetch, saved=Object.keys(flags).map(k=>[k,Deno.env.get(k)] as const)
    for(const [key,value] of Object.entries(flags)) Deno.env.set(key,value)
    let mode='', sends=0, claims=0, histories=0, guardianChecks=0
    const unexpected:string[]=[]
    const bothReviewed=Promise.withResolvers<void>()
    let pending=0
    globalThis.fetch=async (url,init)=>{
        const u=new URL(String(url)), q=u.searchParams, table=u.pathname.split('/').at(-1)
        const body=init?.body ? JSON.parse(String(init.body)) : null
        const json=Response.json.bind(Response)
        if(u.hostname==='graph.facebook.com'){
            if(table==='message_templates')return json({data:[{id:'1832120331129044',name:'fixture_update',
                language:'en',category:'UTILITY',status:'APPROVED',components:[{type:'BODY',text}]}]})
            sends++
            assert.equal(u.pathname.endsWith('/'+phone+'/messages'),true)
            assert.equal(body.to,destination.slice(1))
            assert.equal(claims,1)
            return json({messages:[{id:'synthetic'}]})
        }
        assert.equal(u.hostname,'localhost')
        if(u.pathname==='/auth/v1/user')return json({id:actor,email:'test@example.invalid'})
        if(table==='resolve_club_whatsapp_fixture')return json(mode==='stale' ? [] : [{id:fixture,
            fixture_date:'2027-01-12',kickoff_time:'11:00',team_name:'Team',opponent_name:'Test',venue_name:'Test Venue'}])
        if(table==='reserve_managed_whatsapp_operation'){
            assert.equal(body.p_operation,op)
            if(mode==='conflict')return json({state:'conflict'})
            return json({state:'replay',messageId:sends?op:null,deliveryStatus:sends?'accepted':null})
        }
        if(table==='claim_managed_whatsapp_dispatch'){
            assert.equal(body.p_operation,op)
            if(mode==='stop')return json(false)
            claims++
            return json(true)
        }
        if(table==='record_meta_whatsapp_submission')return json(true)
        if(init?.method==='POST'||init?.method==='PATCH'){
            if(table==='communication_messages'&&init.method==='POST'){
                assert.equal(body.id,op)
                if(histories) return Response.json({code:'23505',message:'duplicate'},{status:409})
                histories++
            }
            if(table==='communication_contacts'||q.get('id')==='eq.'+original)unexpected.push('protected write')
            return json({id:id(12),...body})
        }
        switch(table){
            case 'organisations':return json([{id:org,name:'Synthetic',status:'active',organisation_type:'club'}])
            case 'profiles':return json([{id:actor,active:true}])
            case 'organisation_memberships':return json([{active:true,role:'super_admin'}])
            case 'communication_contacts':
                if(q.get('operational_whatsapp_enabled')==='eq.false'){
                    guardianChecks++
                    return json([{id:id(7),subject_type:'guardian',active:true}])
                }
                return json([{whatsapp_e164:destination,operational_whatsapp_enabled:mode!=='withdrawn',
                    adult_operational_link:true,subject_type:'official'}])
            case 'managed_whatsapp_inbound_bindings':return json([{outbound_active:true}])
            case 'managed_whatsapp_template_authorisations':return json([{template_id:id(5)}])
            case 'whatsapp_workspace_templates':return json([{id:id(5),name:'fixture_update',locale:'en',local_state:'submitted',
                provider_id:'1832120331129044',provider_state:'APPROVED',provider_category:'UTILITY',revision:1,
                draft:{body:text,examples:[],quickReplies:[]},synced_at:new Date().toISOString()}])
            case 'communication_deliveries':
                assert.equal(q.get('id'),'eq.'+original)
                assert.equal(q.get('error_message'),'eq.This contact has opted out of WhatsApp service messages.')
                return json({message_id:id(6),recipient_id:id(8),failed_at:new Date().toISOString(),
                    provider_request_id:null,provider_message_id:mode==='provider'?'uncertain':null,
                    sent_at:null,delivered_at:null,read_at:null,whatsapp_phone_number_id:null,whatsapp_waba_id:null,whatsapp_template_name:null})
            case 'communication_recipients':assert.equal(q.get('contact_id'),'eq.'+staff);return json({id:id(8)})
            case 'communication_messages':assert.equal(q.get('source_id'),'eq.'+fixture);return json({id:id(6)})
            case 'communication_webhook_events':
                if(mode==='valid'){
                    if(++pending===2) bothReviewed.resolve()
                    await bothReviewed.promise
                }
                return json(mode==='callback'?[{id:id(9)}]:[])
            default:return json([])
        }
    }
    try{
        for(mode of ['withdrawn','stale','conflict','callback','provider']){
            const denied=await send()
            assert.ok([403,409].includes(denied.http),mode+JSON.stringify(denied))
            assert.equal(histories+sends,0)
        }
        mode='stop'
        const denied=await send()
        assert.equal(denied.failed,1,JSON.stringify(denied))
        assert.equal(sends,0)
        // Separate synthetic pre-claim fixture without a STOP.
        histories=0
        mode='valid'
        const results=await Promise.all([send(),send()])
        assert.deepEqual(results.map(r=>r.http).sort(),[200,409],JSON.stringify(results))
        assert.equal((await send()).accepted,1)
        assert.deepEqual([histories,claims,sends,guardianChecks],[1,1,1,2])
        assert.deepEqual(unexpected,[])
    } finally {
        globalThis.fetch=before
        for(const [key,value] of saved) if(value===undefined)Deno.env.delete(key);else Deno.env.set(key,value)
    }
})
