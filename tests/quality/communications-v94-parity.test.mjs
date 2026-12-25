import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const evidence = JSON.parse(readFileSync(new URL('communications-v94-parity.json',import.meta.url),'utf8'))
const source = readFileSync('supabase/functions/communications/index.ts','utf8').replace(/\r\n/g,'\n')
const sha = text => createHash('sha256').update(text).digest('hex')

test('v94 inbox, scoped media, replies and reply-address handlers retain their audited implementation', () => {
    for (const [name,digest] of Object.entries(evidence.unchangedLiveHandlers)) {
        const handler = source.match(new RegExp('^async function '+name+'\\(.*?^}', 'ms'))
        assert.ok(handler,name)
        assert.equal(sha(handler[0]),digest,name+' drifted from the reviewed baseline')
    }
    for (const action of ['whatsapp_club_inbox','whatsapp_club_media','whatsapp_club_reply','whatsapp_customer_readiness',
        'whatsapp_confirm_customer_billing','club_email_settings','club_email_request_reply','club_email_confirm_reply',
        'whatsapp_connect','whatsapp_templates']) {
        assert.match(source,new RegExp("'"+action+"'"))
    }
    assert.match(source,/clubReply\?: ClubReply,[\s\S]*automaticOutcome\?:/)
    assert.match(source,/false,undefined,\{deliveryId:job.id/)
    assert.match(source,/finish_leased_registration_outcome/)
    assert.match(source,/workerSecretMatches/)
})

test('downloaded v94 dependencies retain their reviewed contents', () => {
    for (const [path,digest] of Object.entries(evidence.normalisedSharedSources)) {
        let source = readFileSync('supabase/functions/'+path,'utf8').replace(/\r\n/g,'\n')
        if (path === '_shared/communicationsProviders.ts') {
            // Remove only the reviewed acceptance and branded Resend transport additions.
            const pinnedBranch = `    if (controlledRegistrationEmail) {
        if (request.channel !== 'email' || request.platform || providerForChannel('email') !== 'resend') {
            throw new Error('The controlled registration test requires club Resend email.')
        }
        return sendResend(request)
    }
`
            assert.ok(source.includes(pinnedBranch))
            source = source.replace('    controlledRegistrationEmail = false,\n', '').replace(pinnedBranch,'')
                .replace('    idempotencyKey?: string\n    emailPresentation?: { html: string }\n','')
                .replace("                ...(!request.platform && request.idempotencyKey && { 'Idempotency-Key': request.idempotencyKey }),\n",'')
                .replace('                html: request.emailPresentation?.html ?? textToHtml(request.body),','                html: textToHtml(request.body),')
        }
        assert.equal(sha(source),digest,path)
    }
})
