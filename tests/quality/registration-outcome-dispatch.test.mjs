import assert from 'node:assert/strict'
import { test } from 'node:test'
import { dispatchRegistrationOutcome, outcomeContent, outcomeTemplate } from '../../supabase/functions/_shared/registrationOutcomes.ts'
import { calendarSessionNotification, masterWhatsAppCatalogue, privatePaymentRequestNotification } from '../../supabase/functions/_shared/whatsapp/masterCatalogue.ts'
import { clubFixtureWhatsAppDetails,clubFixtureWhatsAppParameters } from '../../supabase/functions/_shared/whatsapp/clubFixture.ts'
import { sampleMessage } from '../../supabase/functions/_shared/whatsapp/templates.ts'
import { reminderTemplateParameters } from '../../supabase/functions/_shared/calendarReminders.ts'

test('THQ-78 registration Utility bodies retain four positions and finish with approved static text',()=>{
    for (const [outcome,ending] of [
        ['correction_requested','Please do not forward this private link.'],
        ['enrolled','Please contact the club if these details are incorrect.'],
    ]) {
        const template=outcomeTemplate(outcome)
        const starter=masterWhatsAppCatalogue.find(item=>item.key===template.name)
        assert.equal(template.language,'en_GB')
        assert.equal(template.category,'UTILITY')
        const body=template.components[0].text
        assert.deepEqual(body.match(/\{\{\d+\}\}/g),['{{1}}','{{2}}','{{3}}','{{4}}'])
        assert.ok(body.endsWith('{{4}}. '+ending),template.name)
        assert.equal(starter.draft.body,body)
        assert.equal(starter.revision,2)
    }
})

const job = {
    id:'dispatch',event_id:'event',submission_id:'reference',organisation_id:'club',actor:'staff',occurred_at:'2026-12-01',
    destination:'guardian@example.invalid',recipient_name:'Synthetic Guardian',club:'Academy FC',team:'U15',season:'2026/27',
    participant:'Synthetic Player',applicant_reason:'The age requirement was not met.',
    emailBranding:{name:'Academy FC',logo:'https://brand.example.invalid/crest.png',primaryColour:'#0f766e',accentColour:'#84cc16'},
    internal_reason:'Confidential fixture excluded from outbound content',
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
            for (const value of ['Academy FC','https://brand.example.invalid/crest.png','#0f766e','#84cc16',
                'U15','2026/27','Club Administration','Powered by TournamentHQ']) assert.ok(calls[0].html.includes(value),value)
            assert.doesNotMatch(calls[0].html+calls[0].text,/Confidential fixture/)
            assert.equal(calls[0].parameters['body:3'],'U15 (2026/27)')
            assert.equal(calls[0].html.includes(job.applicant_reason),outcome==='rejected')
            assert.equal(calls[0].html.includes(secureLink),outcome==='correction_requested')
            assert.equal(outcomeTemplate(outcome).category,'UTILITY')
            assert.equal(calls[0].text.includes(secureLink),outcome==='correction_requested')
            assert.equal(calls[0].text.includes(job.applicant_reason),outcome==='rejected')
            if(outcome==='correction_requested') assert.equal(calls[0].parameters['body:4'],secureLink)
            if(outcome==='enrolled') {
                assert.match(calls[0].text,/Synthetic Player/)
                assert.match(calls[0].text,/Membership status: Registered/)
                assert.match(calls[0].html,/Synthetic Player/)
                assert.match(calls[0].html,/Membership status/)
                assert.match(calls[0].html,/Registered/)
                assert.equal(calls[0].parameters['body:4'],'Synthetic Player')
            }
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

test('workflow catalogue matches the real registration contracts and keeps private actions on TournamentHQ',()=>{
    for (const outcome of ['submitted','resubmitted','enrolled','rejected','correction_requested']) {
        const approved=outcomeTemplate(outcome)
        const shared=masterWhatsAppCatalogue.find(item=>item.key===approved.name)
        assert.equal(shared.draft.body,approved.components[0].text)
        assert.equal(shared.draft.locale,approved.language)
    }
    const finance=privatePaymentRequestNotification.draft
    const financePreview=sampleMessage({...finance,examples:[
        {label:'Club',sample:'Synthetic club'},{label:'Private sign-in link',sample:'https://app.tournamenthq.co.uk/finance/request#synthetic'},
    ]})
    assert.match(financePreview,/sign in/)
    assert.match(financePreview,/app\.tournamenthq\.co\.uk\/finance\/request/)
    assert.doesNotMatch(financePreview,/£|sort code|bank account|player name/i)
    const calendar=reminderTemplateParameters({title:'Synthetic training',starts_at:'2027-01-12T18:30Z',
        timezone:'Europe/London',venue:'Example Ground'},'Synthetic club','https://app.tournamenthq.co.uk/calendar/respond#token=synthetic')
    assert.equal(Object.keys(calendar).length,calendarSessionNotification.draft.examples.length)
    assert.match(calendar['body:5'],/\/calendar\/respond#token=/)
    assert.deepEqual(clubFixtureWhatsAppParameters(clubFixtureWhatsAppDetails({
        id:'fixture',fixture_date:'2027-01-12',kickoff_time:'18:30:00',home_away:'away',venue_name:'Example Ground',venue_address:null,
    },'Training Club','Other Sports Club')),{
        'body:1':'Other Sports Club vs Training Club','body:2':'12 January 2027','body:3':'18:30','body:4':'Example Ground',
    })
})
