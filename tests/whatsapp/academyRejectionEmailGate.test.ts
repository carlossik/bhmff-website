import { assertEquals } from 'jsr:@std/assert@1'
let handler: (request: Request) => Promise<Response>
const serve = Deno.serve
;(Deno as any).serve = (callback: typeof handler) => { handler=callback; return {} }
await import('../../supabase/functions/communications/index.ts')
;(Deno as any).serve=serve

const variable='THQ_ACADEMY_REJECTION_EMAIL_TEST_JOB'
const access='THQ_ACADEMY_REJECTION_EMAIL_TEST_SECRET'
const request=(secret='')=>handler(new Request('http://local/communications',{
    method:'POST',headers:{'Content-Type':'application/json','x-registration-worker-secret':secret},
    body:JSON.stringify({action:'academy_rejection_email_test',destination:'untrusted@example.invalid'}),
}))
Deno.test('the one-shot rejection route fails closed without approval, rejects other tenants and refuses expired jobs',async()=>{
    const original=globalThis.fetch
    const previous = Object.fromEntries([variable,access,'THQ_EMAIL_PROVIDER'].map(key=>[key,Deno.env.get(key)]))
    globalThis.fetch=()=>{throw new Error('Denied requests must not reach a provider or database')}
    try {
        Deno.env.delete(variable)
        assertEquals((await request()).status,503)
        Deno.env.set(access,'synthetic-worker-binding')
        Deno.env.set('THQ_EMAIL_PROVIDER','resend')
        Deno.env.set(variable,JSON.stringify({organisation_id:'another-tenant',outcome:'rejected',occurred_at:new Date().toISOString()}))
        assertEquals((await request()).status,401)
        assertEquals((await request('synthetic-worker-binding')).status,409)
        Deno.env.set(variable,JSON.stringify({
            organisation_id:'c9dfebb2-b512-4f51-a635-68c1038f8a88',outcome:'rejected',
            occurred_at:new Date(Date.now()-16*60_000).toISOString(),
        }))
        assertEquals((await request('synthetic-worker-binding')).status,409)
    } finally {
        globalThis.fetch=original
        for (const [key,value] of Object.entries(previous)) {
            if(value===undefined) Deno.env.delete(key)
            else Deno.env.set(key,value)
        }
    }
})
