import {useEffect, useState} from 'react'
import {Mail} from 'lucide-react'
import {supabase} from '../../../lib/supabaseClient'
import {financeRequestMessage} from '../../../../supabase/functions/_shared/financeRequestMessage'
import {privatePaymentRequestPreview} from '../../../../supabase/functions/_shared/whatsapp/masterCatalogue'
import {sampleMessage} from '../../../../supabase/functions/_shared/whatsapp/templates'

export type FinancePreviewProps = {
    mode:'finance-preview'
    organisationId:string
    chargeId:string
    issueId:string
}

// This path deliberately has no address input, provider discovery, queue or send callback.
export function FinanceComposerPreview({organisationId,chargeId,issueId}:FinancePreviewProps) {
    const [message,setMessage]=useState<ReturnType<typeof financeRequestMessage>|null>()
    const [view,setView]=useState<'email'|'plain'|'managed'|'customer'>('email')
    const [revision,refresh]=useState(0)
    useEffect(()=>{
        let active=true
        setMessage(undefined)
        async function resolve(){
            try {
                const {data,error}=await supabase.rpc('finance_request_preview',{p_org:organisationId,p_charge:chargeId})
                if (!active) return
                setMessage(!error && data && data.issue===issueId && data.eligible>0 && data.pending===false
                    ? financeRequestMessage(data) : null)
            } catch {if(active)setMessage(null)}
        }
        if(!document.hidden) void resolve()
        function changed(){active=false;setMessage(null);if(!document.hidden) refresh(n=>n+1)}
        document.addEventListener('visibilitychange',changed)
        return ()=>{active=false;document.removeEventListener('visibilitychange',changed)}
    },[organisationId,chargeId,issueId,revision])

    const whatsappView=view==='managed'||view==='customer'
    const sender=view==='managed'?'TournamentHQ':message?.club
    const draft=privatePaymentRequestPreview.draft
    const whatsappBody=message && sampleMessage({
        ...draft, examples:draft.examples.map((item,index)=>({
            ...item, sample:[message.club,message.amount,message.due][index],
        })),
    })

    return <section aria-label="Finance email preview" className="my-4 min-w-0 rounded-2xl border border-white/15 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-bold text-lime-200"><Mail className="mr-2 inline h-4"/>TournamentHQ Communications</h3>
            <button type="button" onClick={()=>{setMessage(undefined);refresh(n=>n+1)}}>Refresh preview</button>
        </div>
        {message===undefined?<p role="status">Checking request…</p>:!message?
            <p role="status">Preview unavailable. Reopen the latest request and check access, eligibility and payment status.</p>:<>
                <p className="my-2 font-semibold">{message.subject}</p>
                <p className="text-xs text-slate-300">Individual payment request preview. Sending and reminders are disabled.</p>
                <div className="my-3 flex flex-wrap gap-2" aria-label="Preview format">
                    {([['email','Branded email'],['plain','Plain text'],['managed','TournamentHQ-managed WhatsApp'],
                        ['customer','Customer-owned WhatsApp']] as const).map(([key,label]) =>
                        <button key={key} type="button" aria-pressed={view===key}
                            className="min-h-11 rounded-lg border border-white/15 px-3 py-2 aria-pressed:border-lime-400"
                            onClick={()=>setView(key)}>{label}</button>)}
                </div>
                {whatsappView ? <div className="grid min-w-0 gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,0.85fr)]"
                    aria-label="Payment reminder preview">
                    <section className="space-y-3 rounded-xl border border-white/15 bg-[var(--thq-admin-surface)] p-4">
                        <h4 className="font-semibold">Message details</h4>
                        <dl className="space-y-2">
                            <div><dt className="text-xs text-slate-300">Recipient</dt><dd>Eligible payer or guardian for this request</dd></div>
                            <div><dt className="text-xs text-slate-300">Sender model</dt><dd>{view==='managed'?'TournamentHQ-managed':'Customer-owned'}</dd></div>
                            <div><dt className="text-xs text-slate-300">Outstanding amount</dt><dd>{message.amount}</dd></div>
                            <div><dt className="text-xs text-slate-300">Due date</dt><dd>{message.due}</dd></div>
                        </dl>
                        <div className="rounded-xl border border-white/15 p-3">
                            <h5 className="font-semibold">Private payment request</h5>
                            <p className="text-sm text-slate-300">The existing signed-in request resolves the current balance and enabled payment methods.</p>
                        </div>
                        <p role="status" className="rounded-xl border border-amber-400/40 bg-amber-950/30 p-3">
                            Send unavailable. This draft preview has no verified sender or approved template for the selected WABA.
                        </p>
                    </section>
                    <aside aria-label="WhatsApp message draft" className="min-w-0 space-y-2 rounded-2xl border border-white/20 bg-[#0b170f] p-3">
                        <header className="rounded-xl bg-[#173325] p-3">
                            <strong>{sender}</strong><p className="text-xs text-slate-300">Sender model preview</p>
                        </header>
                        <div className="space-y-3 break-words rounded-xl bg-[#20392c] p-3">
                            <h4 className="font-semibold">Payment reminder</h4>
                            <p>{whatsappBody}</p>
                            {view==='managed' && <p className="text-xs text-slate-300">Sent via TournamentHQ</p>}
                            <p className="border-t border-white/15 pt-2 text-center font-semibold text-lime-200">View payment request</p>
                        </div>
                    </aside>
                </div> : view==='plain'?<p className="whitespace-pre-wrap break-words">{message.text.replace(message.path,'[Private sign-in link]')}</p>:
                    <iframe title="Private email preview" sandbox="" referrerPolicy="no-referrer"
                        className="h-[60vh] w-full rounded-2xl border-0" tabIndex={-1}
                        srcDoc={message.html.replace(/ href="[^"]*"/,'')}/>}
            </>}
    </section>
}
