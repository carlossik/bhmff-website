import {useEffect, useState} from 'react'
import {Mail} from 'lucide-react'
import {supabase} from '../../../lib/supabaseClient'
import {financeRequestMessage} from '../../../../supabase/functions/_shared/financeRequestMessage'

export type FinancePreviewProps = {
    mode:'finance-preview'
    organisationId:string
    chargeId:string
    issueId:string
}

// This path deliberately has no address input, provider discovery, queue or send callback.
export function FinanceComposerPreview({organisationId,chargeId,issueId}:FinancePreviewProps) {
    const [message,setMessage]=useState<ReturnType<typeof financeRequestMessage>|null>()
    const [plain,setPlain]=useState(false)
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

    return <section aria-label="Finance email preview" className="my-4 min-w-0 rounded-2xl border border-white/15 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-bold text-lime-200"><Mail className="mr-2 inline h-4"/>TournamentHQ Communications</h3>
            <button type="button" onClick={()=>{setMessage(undefined);refresh(n=>n+1)}}>Refresh preview</button>
        </div>
        {message===undefined?<p role="status">Checking request…</p>:!message?
            <p role="status">Preview unavailable. Reopen the latest request and check access, eligibility and payment status.</p>:<>
                <p className="my-2 font-semibold">{message.subject}</p>
                <p className="text-xs text-slate-300">Individual email preview only. Sending and reminders are disabled.</p>
                <div className="my-3 flex gap-3">
                    <button type="button" aria-pressed={!plain} className="rounded-lg p-2 aria-pressed:bg-white/10" onClick={()=>setPlain(false)}>Branded email</button>
                    <button type="button" aria-pressed={plain} className="rounded-lg p-2 aria-pressed:bg-white/10" onClick={()=>setPlain(true)}>Plain text</button>
                </div>
                {plain?<p className="whitespace-pre-wrap break-words">{message.text.replace(message.path,'[Private sign-in link]')}</p>:
                    <iframe title="Private email preview" sandbox="" referrerPolicy="no-referrer"
                        className="h-[60vh] w-full rounded-2xl border-0" tabIndex={-1}
                        srcDoc={message.html.replace(/ href="[^"]*"/,'')}/>}
            </>}
    </section>
}
