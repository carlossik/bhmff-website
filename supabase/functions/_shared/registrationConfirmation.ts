import { renderClubEmail, type ClubEmailBranding } from './clubEmail.ts'

type Confirmation = {
    email: string; guardian: string; participant: string; club: string; team: string; season: string
    colour?: string | null; reference: string; replyTo?: string | null; emailBranding?: ClubEmailBranding
}

export function registrationConfirmation(item: Confirmation) {
    const subject = 'Registration confirmed — ' + item.club.replace(/[\r\n]/g, ' ')
    const guardian = item.guardian.trim() || 'Parent / guardian'
    const message = item.participant + ' has been successfully registered with ' + item.club + '.'
    const text = ['Registration successful!', 'Dear ' + guardian + ',', message, 'Team: ' + item.team,
        'Season: ' + item.season,'Membership status: Registered','Reference: '+item.reference,'Welcome to the club!',item.club+' Administration','Powered by TournamentHQ'].join('\n\n')
    const html = renderClubEmail(item.emailBranding ?? {name:item.club,primaryColour:item.colour},{
        heading:'Welcome to the club!',
        detailsHeading:'Registration details',
        context:'PLAYER REGISTRATION · '+item.season,
        greeting:'Dear '+guardian+',',
        paragraphs:[message],
        details:[{label:'Player',value:item.participant},{label:'Team',value:item.team},{label:'Season',value:item.season},
            {label:'Membership status',value:'Registered'},{label:'Reference',value:item.reference}],
        closing:'We look forward to welcoming you. The team administrator will be in touch about upcoming club activities.',
    })
    return { subject, text, html }
}
