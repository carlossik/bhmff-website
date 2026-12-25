import { assertEquals } from 'jsr:@std/assert@1'
let handler: (request: Request) => Promise<Response>
const serve = Deno.serve
;(Deno as any).serve = (callback: typeof handler) => { handler=callback; return {} }
await import('../../supabase/functions/communications/index.ts')
;(Deno as any).serve=serve

const variable='THQ_ACADEMY_REJECTION_EMAIL_TEST_JOB'
const access='THQ_ACADEMY_REJECTION_EMAIL_TEST_SECRET'
const request=(secret='', action='academy_rejection_email_test')=>handler(new Request('http://local/communications',{
    method:'POST',headers:{'Content-Type':'application/json','x-registration-worker-secret':secret},
    body:JSON.stringify({action,destination:'untrusted@example.invalid'}),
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

Deno.test('the one-shot enrolment action requires its own fresh Academy enrolment pin', async () => {
    const pin='THQ_ACADEMY_ENROLMENT_EMAIL_TEST_JOB'
    const key='THQ_ACADEMY_ENROLMENT_EMAIL_TEST_SECRET'
    const original=globalThis.fetch
    const previous=Object.fromEntries([pin,key,variable,access,'THQ_EMAIL_PROVIDER'].map(name=>[name,Deno.env.get(name)]))
    const academy='c9dfebb2-b512-4f51-a635-68c1038f8a88'
    const invoke=(secret='')=>request(secret,'academy_enrolment_email_test')
    globalThis.fetch=()=>{throw new Error('Denied requests must not reach a provider or database')}
    try {
        Deno.env.set(variable,'{}')
        Deno.env.set(access,'rejection-only')
        Deno.env.delete(pin)
        assertEquals((await invoke('rejection-only')).status,503)
        Deno.env.set(key,'enrolment-only')
        Deno.env.set('THQ_EMAIL_PROVIDER','resend')
        const job={organisation_id:academy,outcome:'enrolled',occurred_at:new Date().toISOString()}
        for (const invalid of [{...job,outcome:'rejected'},{...job,organisation_id:'other-tenant'},
            {...job,occurred_at:new Date(Date.now()-16*60_000).toISOString()}]) {
            Deno.env.set(pin,JSON.stringify(invalid))
            assertEquals((await invoke('rejection-only')).status,401)
            assertEquals((await invoke('enrolment-only')).status,409)
        }
    } finally {
        globalThis.fetch=original
        for (const [name,value] of Object.entries(previous)) {
            if (value===undefined) Deno.env.delete(name)
            else Deno.env.set(name,value)
        }
    }
})
