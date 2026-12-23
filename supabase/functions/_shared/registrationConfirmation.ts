type Confirmation = {
    email: string; guardian: string; participant: string; club: string; team: string; season: string
    colour?: string | null; reference: string; replyTo?: string | null
}

function escapeHtml(value: string) {
    return value.replace(/[&<>"']/g, match => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[match] ?? match)
}

export function registrationConfirmation(item: Confirmation) {
    const subject = 'Registration confirmed — ' + item.club.replace(/[\r\n]/g, ' ')
    const guardian = item.guardian.trim().split(/\s+/)[0] || 'Parent / guardian'
    const header = item.colour && /^#[0-9a-f]{6}$/i.test(item.colour) ? item.colour : '#14291c'
    const rgb = [1,3,5].map(offset => {
        const value = parseInt(header.slice(offset,offset+2),16) / 255
        return value <= 0.04045 ? value/12.92 : ((value+0.055)/1.055)**2.4
    })
    const ink = rgb[0]*0.2126+rgb[1]*0.7152+rgb[2]*0.0722 > 0.179 ? '#142018' : '#ffffff'
    const message = item.participant + ' has been successfully registered with ' + item.club + '.'
    const text = ['Registration successful!', 'Dear ' + guardian + ',', message, 'Team: ' + item.team,
        'Season: ' + item.season,'Reference: '+item.reference,'Welcome to the club!',item.club+' Administration','Powered by TournamentHQ'].join('\n\n')
    const html = '<table role="presentation" width="100%" bgcolor="#f2f4f2" style="font-family:Arial,sans-serif;color:#142018"><tr><td align="center" style="padding:20px">' +
        '<table role="presentation" width="100%" style="max-width:580px;background:#fff;border-radius:16px;overflow:hidden">' +
        '<tr><td style="background:'+header+';color:'+ink+';padding:24px;text-align:center"><strong>'+escapeHtml(item.club)+'</strong><br>Player registration</td></tr>'+
        '<tr><td style="padding:24px"><h1 style="color:#166534;font-size:22px">✓ Registration successful!</h1><p>Dear '+escapeHtml(guardian)+',</p><p>'+escapeHtml(message)+'</p>'+
        '<table role="presentation" width="100%" style="background:#f1f5f2;border-radius:12px"><tr><td style="padding:16px">Team: '+escapeHtml(item.team)+
        '<br>Season: '+escapeHtml(item.season)+'<br>Reference: '+escapeHtml(item.reference)+'</td></tr></table><p>Welcome to the club!</p><p>'+
        escapeHtml(item.club)+' Administration</p><p style="color:#475569">Powered by TournamentHQ</p></td></tr></table></td></tr></table>'
    return { subject, text, html }
}
