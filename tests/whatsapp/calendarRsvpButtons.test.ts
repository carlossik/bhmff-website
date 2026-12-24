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

Deno.test('a template may omit Maybe but must keep Yes and No in order',()=>{
    const firstTwo=template.components[1].buttons!.slice(0,2)
    const withButtons=(buttons:typeof firstTwo)=>({...template,components:[template.components[0],{type:'BUTTONS',buttons}]})
    const result=calendarRsvpButtons(withButtons(firstTwo),token)
    if(result.length!==2 || readCalendarRsvpButton({type:'button',button:{payload:result[1].parameters[0].payload}})?.response!=='no'){
        throw new Error('Incorrect two-button RSVP payloads')
    }
    let rejected=false
    try {calendarRsvpButtons(withButtons([...firstTwo].reverse()),token)} catch {rejected=true}
    if(!rejected) throw new Error('Reordered buttons must be rejected')
})
