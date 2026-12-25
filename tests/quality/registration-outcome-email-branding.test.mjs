import assert from 'node:assert/strict'
import { test } from 'node:test'
import { publicClubEmailLogo } from '../../supabase/functions/_shared/clubEmail.ts'
import { outcomeContent } from '../../supabase/functions/_shared/registrationOutcomes.ts'

const organisation='c9dfebb2-b512-4f51-a635-68c1038f8a88'
const origin='https://brand.example.invalid'
const crest=origin+'/storage/v1/object/public/organisation-assets/'+organisation+'/organisation-branding/crest.png'
test('only the same organisation public branding asset is accepted as a crest',()=>{
    assert.equal(publicClubEmailLogo(crest,origin,organisation),crest)
    for(const url of [
        crest+'?token=private',crest+'#token=private',
        crest.replace('brand.example.invalid','other.example.invalid'),
        crest.replace('/object/public/','/object/sign/'),
        crest.replace('organisation-assets','club-registration-photos'),
        crest.replace(organisation,'00000000-0000-0000-0000-000000000000'),
        crest.replace('/organisation-branding/','/%2e%2e/'),
        crest.replace('.png','.svg'),
    ]) assert.equal(publicClubEmailLogo(url,origin,organisation),null,url)
})

test('rejection HTML and text use applicant-facing contents, with a club-name fallback',()=>{
    const job={id:'test',event_id:'event',submission_id:'application',organisation_id:organisation,actor:'staff',occurred_at:'2026-12-25',
        outcome:'rejected',recipient_name:'Synthetic <Guardian>',destination:'guardian@example.invalid',club:'Academy & Co',
        team:'Test Team A',season:'2026/27',participant:'Synthetic Player',applicant_reason:'No registration place is available.',
        internal_reason:'Confidential synthetic note',
        emailBranding:{name:'Academy & Co',logo:crest,primaryColour:'#0f766e',accentColour:'#84cc16'}}
    const content=outcomeContent(job)
    for(const item of ['Academy &amp; Co','Synthetic &lt;Guardian&gt;',crest,'#0f766e','#84cc16','Registration outcome',
        'Test Team A','2026/27','No registration place is available.','Club Administration','Powered by TournamentHQ'])
        assert.ok(content.html.includes(item),item)
    assert.match(content.text,/No registration place is available/)
    assert.doesNotMatch(content.html+content.text,/Confidential synthetic note|guardian@example\.invalid/)
    const fallback=outcomeContent({...job,emailBranding:{name:job.club}})
    assert.doesNotMatch(fallback.html,/<img /)
    assert.match(fallback.html,/Academy &amp; Co/)
})
