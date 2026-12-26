import { financeRequestMessage } from '../../../../supabase/functions/_shared/financeRequestMessage'
import { useEffect, useState } from 'react'
import { supabase } from '../../../lib/supabaseClient'
import { resolveClubBranding } from '../../../lib/clubBranding'
import { formatCurrency } from '../../../../supabase/functions/_shared/currency'
import type { ClubFinanceCharge } from '../../../types/clubFinanceTypes'
import { Modal } from '../../common/Modal'

type Request = {
    club:string; colour?:string; player:string; team?:string; title:string; due:string
    amount:number; currency:string; reference:string; host?:string; provider?:string
}

function RequestCard({request:r}:{request:Request}) {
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
        <button disabled className="w-full rounded-2xl bg-[#d6fa69] p-3 font-bold text-black">Pay {amount} now</button>
        <p>Online payment is disabled. Contact your club about bank transfer or cash and quote the reference above.</p>
    </article>
}

export function PrivateFinanceRequest(){
    const [request,setRequest]=useState<Request|null>(null)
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
                if(ticket===guard && !error) setRequest(data)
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

export function RequestPreview({charge,club,team}:{charge:ClubFinanceCharge;club:string;team?:string}){
    const [open,show]=useState(false)
    const [preview,setPreview]=useState<{issue:string;reference:string;eligible:number}|null>()
    return <>
        <button className="text-xs font-bold text-lime-200" onClick={async()=>{
            show(true)
            setPreview(undefined)
            try {
                const result=await supabase.rpc('finance_request_preview',{p_org:charge.organisationId,p_charge:charge.id})
                setPreview(result.error?null:result.data)
            } catch {setPreview(null)}
        }}>Request details</button>
        {open && <Modal title="Payment request" onClose={()=>show(false)}>
            {preview===undefined?'Loading…':!preview?'No private issue available.':<>
                <p className="mb-3">Verified recipients · {preview.eligible}. Dispatch disabled.</p>
                {preview.eligible>0 && <iframe title="Private email preview" sandbox="" referrerPolicy="no-referrer"
                    className="h-[60vh] w-full rounded-2xl border-0" tabIndex={-1}
                    srcDoc={financeRequestMessage({club,team,issue:preview.issue,title:charge.description||'Payment request',
                        due:charge.dueDate!,currency:charge.currency,amount:charge.outstandingAmount,
                        player:charge.playerName,reference:preview.reference}).html.replace(/ href="[^"]*"/,'')}/>}
                <p className="mt-2 break-all">{preview.reference} · Email preview only</p>
            </>}
        </Modal>}
    </>
}
