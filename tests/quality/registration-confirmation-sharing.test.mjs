
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { registrationShareMetadata, registrationSharePath } from '../../netlify/edge-functions/public-social-preview.ts'
import { registrationConfirmation } from '../../supabase/functions/_shared/registrationConfirmation.ts'

test('registration preview uses the same safe metadata for Academy, basketball and golf', () => {
    const id='ffca0ed5-19a2-43fe-9fbb-25eaa0aadde1'
    assert.equal(registrationSharePath('/r/'+id),id)
    assert.equal(registrationSharePath('/r/'+id+'/secret'),null)
    for(const [club,sport,team,primaryColour] of [
        ['Synthetic Academy FC','Football','Test Team A','#183457'],
        ['London Titans','Basketball','Under 16','#f97316'],
        ['Oakwood Golf Club','Golf','Membership','#153c39'],
    ]) {
        const html=registrationShareMetadata('<html><head><title>Default</title></head></html>',
            {club,sport,team,season:'2026/27',primaryColour,crest:'https://brand.example.invalid/crest.png'},
            new URL('https://app.tournamenthq.co.uk/r/'+id+'?private=private-value#token=secret-value'))
        assert.match(html,new RegExp(club))
        assert.match(html,new RegExp(sport))
        assert.ok(html.includes('https://brand.example.invalid/crest.png'))
        assert.ok(html.includes(primaryColour))
        assert.doesNotMatch(html,/private-value|secret-value/)
    }
})

test('confirmation uses the club identity and operational fields in HTML and plain text', () => {
    const message=registrationConfirmation({email:'parent@example.invalid',guardian:'Fictional Parent',participant:'Alex <Morgan>',
        club:'Synthetic Academy FC',team:'Test Team A',season:'2026/27',reference:'abcd1234',colour:'#17291c'})
    assert.equal(message.subject,'Registration confirmed — Synthetic Academy FC')
    assert.match(message.text,/Test Team A[\s\S]*2026\/27/)
    assert.match(message.html,/Alex &lt;Morgan&gt;/)
    assert.doesNotMatch(message.html,/parent@example|medical|postal address/)
})
