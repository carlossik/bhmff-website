import assert from 'node:assert/strict'
import { test } from 'node:test'
import { dispatchRegistrationOutcome, outcomeContent, outcomeTemplate } from '../../supabase/functions/_shared/registrationOutcomes.ts'

const job = {
    id:'dispatch',event_id:'event',submission_id:'reference',organisation_id:'club',actor:'staff',occurred_at:'2026-12-01',
    destination:'guardian@example.invalid',recipient_name:'Synthetic Guardian',club:'Academy FC',team:'U15',season:'2026/27',
    participant:'Synthetic Player',applicant_reason:'The age requirement was not met.',
}
const secureLink='https://example.invalid/register/player#token='+'a'.repeat(64)

test('the five outcomes compose safe email and approved-template parameters through a mocked provider',async()=>{
    for (const outcome of ['submitted','resubmitted','enrolled','rejected','correction_requested']) {
        for (const channel of ['email','whatsapp']) {
            const calls=[]
            await dispatchRegistrationOutcome({...job,outcome},channel,{
                providerBlock:async(_,value)=>{assert.equal(value,channel);return null},
                revalidate:async()=>true,prepareCorrection:async()=>secureLink,
                dispatch:async(_,content)=>calls.push(content),finish:async()=>assert.fail('Unexpected block'),
            })
            assert.equal(calls.length,1)
            assert.match(calls[0].text,/Academy FC/)
            assert.match(calls[0].html,/Academy FC/)
            assert.equal(outcomeTemplate(outcome).category,'UTILITY')
            assert.equal(calls[0].text.includes(secureLink),outcome==='correction_requested')
            assert.equal(calls[0].text.includes(job.applicant_reason),outcome==='rejected')
            if(outcome==='correction_requested') assert.equal(calls[0].parameters['body:4'],secureLink)
            if(outcome==='enrolled') assert.match(calls[0].text,/Synthetic Player/)
        }
    }
})

test('missing permission, configuration and approved templates stop before dispatch; ambiguous transport is held',async()=>{
    for(const [providerBlock,revalidate,attempt,expected] of [
        ['Email provider not configured.',true,false,'blocked'],
        ['Approved WhatsApp outcome template unavailable.',true,false,'blocked'],
        [null,false,false,'blocked'],
        [null,true,true,'unconfirmed'],
    ]) {
        const results=[]
        let attempts=0
        await dispatchRegistrationOutcome({...job,outcome:'submitted'},'email',{
            providerBlock:async()=>providerBlock,revalidate:async()=>revalidate,prepareCorrection:async()=>assert.fail(),
            dispatch:async()=>{attempts++;throw Error('Simulated ambiguous response')},
            finish:async(id,status)=>results.push([id,status]),
        })
        assert.deepEqual(results,[['dispatch',expected]])
        assert.equal(attempts,attempt?1:0)
    }
    assert.throws(()=>outcomeContent({...job,outcome:'rejected',applicant_reason:null}),/applicant-facing/)
})
