export const registrationInvitationTemplate = {
    name: 'player_registration_invitation',
    language: 'en_GB',
    category: 'UTILITY',
    components: [{
        type: 'BODY',
        text: 'Hello {{1}}, {{2}} has invited you to register for {{3}}. Open your secure registration link: {{4}}. If you were not expecting this invitation, contact the club.',
        example: { body_text: [['Parent or player', 'Example Academy FC', 'Test Team A', 'https://example.invalid/register/player']] },
    }],
} as const

function escapeHtml(value: string) {
    return value.replace(/[&<>"']/g, character => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    })[character] ?? '')
}

export function registrationInvitationMessage({club, team, season, url, individual, crest, primaryColour}: {
    club: string; team: string; season?: string; url: string; individual: boolean; crest?: string | null; primaryColour?: string | null
}) {
    const instructions = individual ? 'Sign in with the email address the club invited.' : 'The club will review your application. You do not need an account.'
    const colour = /^#[0-9a-f]{6}$/i.test(primaryColour ?? '') ? primaryColour! : '#14291c'
    const linear = [1,3,5].map(index => {
        const value = parseInt(colour.slice(index,index+2),16)/255
        return value <= 0.04045 ? value/12.92 : ((value+0.055)/1.055)**2.4
    })
    const ink = linear[0]*0.2126+linear[1]*0.7152+linear[2]*0.0722 > 0.179 ? '#111111' : '#ffffff'
    const crestHtml = crest && /^https:\/\/[^\s]+$/i.test(crest)
        ? '<img width="48" alt="" style="display:block;margin-bottom:8px" src="' + escapeHtml(crest) + '">' : ''
    const intro = club + ' has invited you to register for ' + team + (season ? ' (' + season + ')' : '') + '.'
    return {
        subject: 'Player registration invitation — ' + club.replace(/[\r\n]/g,' '),
        text: intro + '\n\n' + instructions + '\n\n' + url + '\n\nPowered by TournamentHQ',
        html: '<div style="font-family:Arial,sans-serif;background:#f2f4f2;padding:20px"><div style="max-width:580px;margin:auto;background:white;border-radius:16px;overflow:hidden">' +
            '<header style="padding:24px;background:'+colour+';color:'+ink+'">' + crestHtml + '<strong>' + escapeHtml(club) + '</strong><br>Player registration invitation</header>' +
            '<div style="padding:24px;color:#142018"><p>' + escapeHtml(intro) + '</p><p>' + escapeHtml(instructions) + '</p><p><a style="display:inline-block;padding:12px;background:#a3e635;color:#142018;border-radius:8px" href="' + escapeHtml(url) +
            '">Open secure registration</a></p><p>Powered by TournamentHQ</p></div></div></div>',
        whatsappParameters: { 'body:1':'Parent or player', 'body:2':club, 'body:3':team, 'body:4':url },
    }
}


export const registrationCorrectionTemplate = {
    ...registrationInvitationTemplate,
    name: 'player_registration_correction',
    components: [{
        type: 'BODY',
        text: 'Hello {{1}}, {{2}} needs you to review your registration for {{3}}. Open your secure registration link to review and resubmit: {{4}}. Please do not forward this private link.',
        example: registrationInvitationTemplate.components[0].example,
    }],
} as const

export function registrationCorrectionMessage({ club, team, season, url }: {
    club: string; team: string; season: string; url: string
}) {
    const subject = 'Registration update requested — ' + club.replace(/[\r\n]/g, ' ')
    const text = club + ' has asked you to review your registration for ' + team + ' (' + season + ').' +
        '\n\nOpen your private registration link and follow the instructions to review and resubmit. Do not forward this link.' +
        '\n\n' + url + '\n\nPowered by TournamentHQ'
    return {
        subject, text,
        whatsappParameters: { 'body:1':'Parent or player', 'body:2':club, 'body:3':team, 'body:4':url },
    }
}
