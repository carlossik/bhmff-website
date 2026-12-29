import { PayerMethods } from './ManualMethods'
import { CommunicationComposerModal } from '../Communications/CommunicationComposerModal'
import type { financeRequestMessage } from '../../../../supabase/functions/_shared/financeRequestMessage'
import { useEffect, useState } from 'react'
import { supabase } from '../../../lib/supabaseClient'
import { resolveClubBranding } from '../../../lib/clubBranding'
import { formatCurrency } from '../../../../supabase/functions/_shared/currency'
import type { ClubFinanceCharge } from '../../../types/clubFinanceTypes'
import { Modal } from '../../common/Modal'
import { FinanceWhatsAppReminder } from './FinanceWhatsAppReminder'

type Request = {
    club:string; colour?:string; player:string; team?:string; title:string; due:string
    amount:number; currency:string; reference:string; host?:string; provider?:string
}

function RequestCard({request:r}:{request:Request & {issue:string}}) {
    const brand=resolveClubBranding({name:r.club,primaryColour:r.colour})
    const amount=formatCurrency(r.amount,r.currency,'en-GB')
    return <article className="mx-auto max-w-lg space-y-4 rounded-3xl border border-white/15 bg-[#060e09] p-4 text-left text-sm font-normal text-white">
        <header className="rounded-2xl bg-[#153c2c] p-4">
            <div className="flex items-center gap-2 font-bold"><span className="rounded-full p-2" style={{background:brand.accent,color:brand.onAccent}}>{brand.initials}</span>{r.club}</div>
            <h1 className="mt-3 break-words text-xl font-bold">{r.title}</h1>
        </header>
        <dl className="space-y-3">{[
            ['Player',r.player],['Team',r.team],['Due date',new Date(r.due+'T12:00:00Z').toLocaleDateString('en-GB',{dateStyle:'long',timeZone:'UTC'})],
            ['Reference',r.reference],['Destination',r.provider && r.provider+' · '+r.host]
        ].map(([label,value])=>value && <div key={label} className="flex flex-wrap justify-between gap-2"><dt className="text-slate-300">{label}</dt><dd className="break-all font-semibold">{value}</dd></div>)}</dl>
        <p className="border-t border-white/15 pt-3">Amount outstanding<strong className="block text-2xl">{amount}</strong></p>
        <PayerMethods key={r.issue} issue={r.issue}/>
    </article>
}

export function PrivateFinanceRequest(){
    const [request,setRequest]=useState<(Request & {issue:string})|null>(null)
    const [busy,setBusy]=useState(true)
    useEffect(()=>{
        let guard=0
        async function refresh(){
            const ticket=++guard
            setRequest(null)
            const issue=location.hash.slice(1)
            if(document.hidden || !/^[a-f0-9-]{36}$/i.test(issue)){setBusy(false);return}
            setBusy(true)
            try{
                const {data,error}=await supabase.rpc('private_finance_request',{p_issue:issue})
                if(ticket===guard && !error && data) setRequest({...data,issue})
            } catch { /* Keep the unavailable state indistinguishable from an invalid ID. */ }
            finally {if(ticket===guard) setBusy(false)}
        }
        const {data}=supabase.auth.onAuthStateChange(()=>{void refresh()})
        window.addEventListener('hashchange',refresh)
        document.addEventListener('visibilitychange',refresh)
        return ()=>{guard++;data.subscription.unsubscribe();window.removeEventListener('hashchange',refresh);document.removeEventListener('visibilitychange',refresh)}
    },[])
    return <main className="min-h-screen bg-[#060e09] p-4 text-center text-white">
        {request?<RequestCard request={request}/>:busy?'Checking access…':'Request unavailable. Sign in with the verified account and reopen the original link, or contact the club.'}
    </main>
}

type Preview = Parameters<typeof financeRequestMessage>[0] & {
    eligible:number
    pending:boolean
    current:string|null
    replacement:{version:string|null; label:string; provider:string; host:string; route:string}|null
    history:{at:string;reason:string;actor:string;balance:number;version:string}[]
}

export function RequestPreview({charge,readOnly=false}:{charge:ClubFinanceCharge;readOnly?:boolean}){
    const [open,show]=useState(false)
    const [preview,setPreview]=useState<Preview|null>()
    const [busy,setBusy]=useState(false)
    const [notice,setNotice]=useState('')
    const [reason,setReason]=useState('')
    async function load(reissue=false) {
        if(busy || (readOnly && reissue)) return
        const scope={p_org:charge.organisationId,p_charge:charge.id}
        setBusy(true)
        show(true)
        setNotice('')
        if(!reissue) setPreview(undefined)
        try {
            const result=reissue && preview
                ? await supabase.rpc('reissue_finance_request',{...scope,p_previous:preview.issue,
                    p_version:preview.replacement?.version,p_balance:preview.amount,p_reason:reason.trim()})
                : await supabase.rpc('finance_request_preview',scope)
            if(result.error) throw result.error
            setPreview(result.data)
            if(reissue) setNotice('New private link issued. The previous link is disabled. No message was sent.')
        } catch {
            setPreview(null)
            setNotice('Could not confirm this request. Check the history, balance and approval. Sign in again if your session is over 15 minutes old.')
        } finally {
            setReason('')
            setBusy(false)
        }
    }
    const target=preview?.replacement
    return <>
        <button className="text-xs font-bold text-lime-200" onClick={()=>load()}>{readOnly?'Preview reminder':'Request details'}</button>
        {open && <Modal title="Payment request" onClose={()=>{if(!busy){show(false);setReason('')}}}>
            {notice && <p role="status" className="mb-3 text-lime-200">{notice}</p>}
            {preview===undefined?'Loading…':!preview?'No private issue available.':<>
                <p className="mb-3">Verified recipients · {preview.eligible}.{readOnly?' Dispatch disabled.':''}</p>
                <p className="mb-2 break-all">{preview.reference} · {formatCurrency(preview.amount,preview.currency)}</p>
                {preview.pending ? <p>Awaiting independent payment verification. Reissue and reminders paused.</p> :
                    preview.eligible>0 && <>
                        <PayerMethods key={preview.issue} issue={preview.issue} org={charge.organisationId}/>
                        {readOnly?null:target?.version ? <form className="mb-3 space-y-2 rounded-xl border border-white/20 p-3" onSubmit={e=>{e.preventDefault();void load(true)}}>
                            <h3 className="font-bold">Replace private link</h3>
                            <p>{preview.current===target.version?'Same approved destination':'New approved destination'} · {target.label} · {target.provider} · {target.host} · {target.route.slice(-8)}</p>
                            <p>The old link will stop working. The payment reference, charge and verified audience stay unchanged.</p>
                            <label className="block">Reason for reissue
                                <input required minLength={3} maxLength={160} value={reason} disabled={busy}
                                    className="block w-full rounded-xl border border-white/20 bg-black/30 p-2"
                                    onChange={e=>setReason(e.target.value)}/>
                            </label>
                            <button disabled={busy || reason.trim().length<3} className="rounded-full bg-lime-300 px-4 py-2 text-black disabled:opacity-50">Reissue private link</button>
                        </form>:<p>No compatible approved destination. Manual collection remains available.</p>}
                        {!busy && <CommunicationComposerModal mode="finance-preview"
                            organisationId={charge.organisationId} chargeId={charge.id} issueId={preview.issue}/>}
                        {!readOnly && !busy && <FinanceWhatsAppReminder key={preview.issue}
                            organisationId={charge.organisationId} chargeId={charge.id} issueId={preview.issue}/>}
                    </>}
                <details><summary>Reissue history ({preview.history.length})</summary>
                    {preview.history.map(h=><p key={h.at} className="break-words">{new Date(h.at).toLocaleString()} · {h.reason} · {formatCurrency(h.balance,preview.currency)} · Issued by {h.actor.slice(-8)} · Version {h.version.slice(-8)}</p>)}
                </details>
            </>}
        </Modal>}
    </>
}
