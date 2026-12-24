import assert from 'node:assert/strict'
import { test } from 'node:test'
import { registrationInvitationMessage, registrationInvitationTemplate } from '../../supabase/functions/_shared/registrationInvitation.ts'

test('club invitation keeps the capability, escapes HTML and preserves individual sign-in instructions', () => {
    const url='https://example.invalid/register/player#token='+'a'.repeat(64)
    const invite=registrationInvitationMessage({club:'Example <FC>',team:'Under 15',url,individual:true,
        crest:'https://assets.example.invalid/crest.png',primaryColour:'#123456'})
    assert.match(invite.text,/Sign in with the email address/)
    assert.match(invite.html,/Example &lt;FC&gt;/)
    assert.match(invite.html,/background:#123456/)
    assert.match(invite.html,/https:\/\/assets\.example\.invalid\/crest\.png/)
    assert.ok(invite.html.includes(url))
    assert.equal(invite.whatsappParameters['body:4'],url)
    assert.equal(registrationInvitationTemplate.category,'UTILITY')
    assert.equal(registrationInvitationTemplate.name,'player_registration_invitation')
    assert.deepEqual(registrationInvitationTemplate.components[0].text.match(/\{\{\d\}\}/g),['{{1}}','{{2}}','{{3}}','{{4}}'])
    const reusable=registrationInvitationMessage({club:'Example FC',team:'Veterans',url,individual:false,crest:'javascript:alert(1)'})
    assert.match(reusable.text,/You do not need an account/)
    assert.doesNotMatch(reusable.html,/javascript:/)
})
