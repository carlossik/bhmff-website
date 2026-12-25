import { assertEquals } from 'jsr:@std/assert@1'
import { sendWithProvider } from '../../supabase/functions/_shared/communicationsProviders.ts'

Deno.test('Resend preserves branded outcome HTML, plain text, Reply-To and the durable event key', async () => {
    const names=['THQ_EMAIL_PROVIDER','THQ_EMAIL_DRY_RUN','RESEND_API_KEY','THQ_EMAIL_FROM']
    const previous = names.map(name=>[name,Deno.env.get(name)] as const)
    const originalFetch=globalThis.fetch
    Deno.env.set('THQ_EMAIL_PROVIDER','resend')
    Deno.env.set('THQ_EMAIL_DRY_RUN','true')
    Deno.env.set('RESEND_API_KEY','mock-only')
    Deno.env.set('THQ_EMAIL_FROM','club@example.invalid')
    const payloads: Array<{body:Record<string,unknown>; key:string|null}> = []
    globalThis.fetch=async (url, init) => {
        assertEquals(String(url),'https://api.resend.com/emails')
        payloads.push({body:JSON.parse(String(init?.body)),key:new Headers(init?.headers).get('Idempotency-Key')})
        return Response.json({id:'mock-resend-receipt'})
    }
    try {
        const request = {channel:'email' as const,recipientName:'Synthetic Parent',email:'parent@example.invalid',phone:null,
            subject:'Registration outcome',body:'Plain-text acceptance fixture',senderName:'Academy FC',
            replyToEmail:'office@example.invalid',providerTemplateRef:null,variables:{},
            emailPresentation:{html:'<table><tr><td>Branded outcome</td></tr></table>'},
            idempotencyKey:'registration-outcome/one-reserved-delivery'}
        await sendWithProvider(request)
        assertEquals(payloads.length,0)
        await sendWithProvider(request,true)
        assertEquals(payloads.length,1)
        assertEquals(payloads[0].key,request.idempotencyKey)
        const body=payloads[0].body
        assertEquals(body.html,request.emailPresentation.html)
        assertEquals(body.text,request.body)
        assertEquals(body.from,'Academy FC <club@example.invalid>')
        assertEquals(body.reply_to,'office@example.invalid')
        assertEquals(body.to,[request.email])
        Deno.env.set('THQ_EMAIL_DRY_RUN','false')
        await sendWithProvider({...request,emailPresentation:undefined,idempotencyKey:undefined})
        assertEquals(payloads[1].key,null)
        assertEquals(payloads[1].body.text,request.body)
    } finally {
        globalThis.fetch=originalFetch
        for(const [name,value] of previous) {
            if(value===undefined)Deno.env.delete(name)
            else Deno.env.set(name,value)
        }
    }
})
