import { formatCurrency } from './currency.ts'

// A render contract for Communications. Dispatch must resolve one eligible user
// from the issue, recheck consent and balance, and supply a trusted site origin.
export function financeRequestMessage(input: {
    issue:string; club:string; title:string; reference:string; amount:number
    currency:string; due:string; player:string; team?:string
}) {
    if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(input.issue) ||
        !/^THQ-[A-F0-9]{16}$/.test(input.reference) || !Number.isFinite(input.amount) || input.amount<=0)
        throw Error('No active payment request')
    const path='/finance/request#'+input.issue
    const safe=(text:string)=>text.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
        .replace(/"/g,'&quot;').replace(/'/g,'&#39;')
    const due=new Date(input.due+'T12:00:00Z').toLocaleDateString('en-GB',{dateStyle:'long',timeZone:'UTC'})
    const amount=formatCurrency(input.amount,input.currency,'en-GB')
    const rows=[['Player',input.player],['Team',input.team],['Due date',due],['Payment reference',input.reference],['Amount outstanding',amount]]
    const subject='Private club payment request'
    const text=[input.club,input.title,...rows.filter(([,v])=>v).map(([k,v])=>k+' · '+v),
        'Sign in to check the current balance before paying.',path].join('\n')
    const html='<div style="background:#070e0a;color:white;font:15px/1.5 Arial;padding:16px;border-radius:20px;overflow-wrap:anywhere">'+
        '<div style="background:#153c2c;padding:16px;border-radius:16px"><b style="color:#d6fa69">'+safe(input.club)+'</b><h2>'+safe(input.title)+'</h2></div>'+
        '<p>Dear club member or guardian, please review this request.</p>'+
        rows.map(([k,v])=>v?'<p>'+safe(k!)+' &nbsp; <strong>'+safe(v)+'</strong></p>':'').join('')+
        '<a style="display:block;text-align:center;background:#d6fa69;color:#061008;padding:14px;border-radius:18px" href="'+path+'">Pay '+safe(amount)+' now</a>'+
        '<p>Sign in to check the current balance. Opening the request does not record payment.</p></div>'
    return {sourceType:'finance_request',sourceId:input.issue,subject,text,html,path,club:input.club,amount,due,dispatchEnabled:false} as const
}
