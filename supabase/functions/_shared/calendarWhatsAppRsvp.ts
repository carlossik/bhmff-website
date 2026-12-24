import { templateFields, type WhatsAppTemplate } from './clubWhatsApp.ts'

const responses = ['yes','no','maybe'] as const
const labels = ['Yes, available','No, unavailable','Maybe']
const prefix='thq-calendar-rsvp'
const tokenPattern=/^[a-f0-9]{64}$/

export function calendarRsvpButtons(template:WhatsAppTemplate,token:string) {
    const buttonComponents=template.components.filter(component=>component.type==='BUTTONS')
    const buttons=buttonComponents[0]?.buttons ?? []
    const fields=templateFields(template).map(field=>field.key).sort().join(',')
    if (!tokenPattern.test(token) || template.category!=='UTILITY' || fields!=='body:1,body:2,body:3,body:4,body:5,body:6' ||
        buttonComponents.length!==1 || ![2,labels.length].includes(buttons.length) ||
        !buttons.every((button,index)=>button.type==='QUICK_REPLY' && button.text===labels[index])) {
        throw new Error('The approved calendar RSVP template does not match the configured message fields and reply buttons.')
    }
    return responses.slice(0,buttons.length).map((response,index)=>({
        type:'button',sub_type:'quick_reply',index:String(index),
        parameters:[{type:'payload',payload:prefix+':'+response+':'+token}],
    }))
}

export function readCalendarRsvpButton(message: {
    type?:string; button?:{payload?:unknown}; interactive?:{type?:string;button_reply?:{id?:unknown}}
}) {
    const payload=message.type==='button' ? message.button?.payload :
        message.type==='interactive' && message.interactive?.type==='button_reply' ? message.interactive.button_reply?.id : null
    if(typeof payload!=='string')return null
    const [scope,response,token,...extra]=payload.split(':')
    if(scope!==prefix || extra.length || !responses.some(value=>value===response) || !tokenPattern.test(token ?? ''))return null
    return {response,token}
}
