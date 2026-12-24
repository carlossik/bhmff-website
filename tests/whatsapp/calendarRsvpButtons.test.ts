import { calendarRsvpButtons, readCalendarRsvpButton } from '../../supabase/functions/_shared/calendarWhatsAppRsvp.ts'
import type { WhatsAppTemplate } from '../../supabase/functions/_shared/clubWhatsApp.ts'

const token='a'.repeat(64)
const template:WhatsAppTemplate={name:'synthetic_rsvp',language:'en_GB',category:'UTILITY',components:[
    {type:'BODY',text:'{{1}} {{2}} {{3}} {{4}} {{5}} {{6}}'},
    {type:'BUTTONS',buttons:['Yes, available','No, unavailable','Maybe'].map(text=>({type:'QUICK_REPLY',text}))},
]}
Deno.test('approved-shape quick replies round trip without trusting displayed labels',()=>{
    const buttons=calendarRsvpButtons(template,token)
    for(const [index,response] of ['yes','no','maybe'].entries()){
        const payload=buttons[index].parameters[0].payload
        const a=readCalendarRsvpButton({type:'button',button:{payload}})
        const b=readCalendarRsvpButton({type:'interactive',interactive:{type:'button_reply',button_reply:{id:payload}}})
        if(a?.response!==response || a.token!==token || b?.response!==response || b.token!==token) throw new Error('Incorrect button mapping')
    }
    if(readCalendarRsvpButton({type:'button',button:{payload:'thq-calendar-rsvp:yes:not-a-token'}})) throw new Error('Invalid token parsed')
    if(readCalendarRsvpButton({type:'text',button:{payload:buttons[0].parameters[0].payload}})) throw new Error('Text accepted as interactive')
    let rejected=false
    try {calendarRsvpButtons({...template,category:'MARKETING'},token)} catch {rejected=true}
    if(!rejected) throw new Error('Unapproved template shape accepted')
})
