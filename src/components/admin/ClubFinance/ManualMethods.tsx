import { useEffect, useState } from 'react'
import { Banknote, Landmark, Link2 } from 'lucide-react'
import { supabase } from '../../../lib/supabaseClient'
import { PaymentLinks } from './PaymentLinks'
import type { ClubFinanceReferenceData } from '../../../types/clubFinanceTypes'

type Kind='link'|'bank'|'cash'
type Details=Record<string,string>
type Method={kind:Kind;details:Details;id?:string;revision?:number;enabled:boolean}
const field='mt-1 block min-h-11 w-full min-w-0 rounded-xl border border-white/20 bg-[#08120c] px-3 text-base text-white focus:border-lime-200'
const button='min-h-11 rounded-xl border border-white/20 px-4 py-2 font-semibold text-white disabled:opacity-50'
const primary=button+' bg-[#d6fa69] !text-[#061008]'
const providers=['Monzo','Barclays','Lloyds','HSBC','NatWest','Revolut','PayPal','Stripe payment link','Other']
const headings={link:'Online payment links',bank:'Bank transfer',cash:'Cash payments'}

function safeURL(value:string){
    if(!/^https:\/\/([a-z\d]([a-z\d-]{0,61}[a-z\d])?\.)+[a-z]{2,63}(\/[!-~]*)?$/i.test(value)
        || /[\\<>"{}]|%(?![a-f\d]{2})|%0[ad0]/i.test(value))return
    try {
        const url=new URL(value)
        if(!/(^|\.)xn--|\.(localhost|local|internal|invalid|test)$/i.test(url.hostname) && url.hostname.length<=253)return url
    }catch{return}
}
function Destination({details:d,preview=false}:{details:Details;preview?:boolean}){
    const url=safeURL(d.url)
    if(!url)return d.url?<p role="alert">Use a public HTTPS address without login details or unusual host characters.</p>:null
    return <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="break-all">Destination: <strong dir="ltr">{url.hostname}</strong></span>
        <a href={url.href} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer" className={button}>
            {preview?'Preview link':d.label+' ↗'}</a>
    </div>
}
function MethodForm({method,onSave,busy,currency}:{method:Method;onSave:(m:Method)=>void;busy:boolean;currency:string}){
    const {kind,id}=method
    const [d,set]=useState<Details>({format:'uk',currency,provider:'Monzo',...method.details})
    const [enabled,toggle]=useState(method.enabled)
    const [custom,other]=useState(!providers.includes(d.provider))
    const Icon=kind==='link'?Link2:kind==='bank'?Landmark:Banknote
    function input(name:string,title:string,limit=80){
        return <label className="min-w-0">{title}<input required autoComplete="off" maxLength={limit} className={field}
            value={d[name]??''} onChange={e=>set({...d,[name]:e.target.value})}/></label>
    }
    return <form className="min-w-0 rounded-2xl border border-white/15 bg-[#09160e] p-4" onSubmit={e=>{
        e.preventDefault()
        const details={...d}
        if(kind==='bank'){
            for(const k of ['sort','account','iban','bic','currency'])details[k]=(d[k]??'').replace(/[ -]/g,'').toUpperCase()
        }
        if(kind==='link'&&!safeURL(d.url))return
        onSave({...method,enabled,details})
    }}>
        <fieldset disabled={busy} className="min-w-0 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="flex items-center gap-2 font-bold"><Icon size={19} className="text-lime-200"/>{headings[kind]}</h3>
                <label className="flex min-h-11 items-center gap-2 text-lime-200"><input type="checkbox" className="accent-lime-300"
                    checked={enabled} onChange={e=>toggle(e.target.checked)}/>{enabled?(id?'Enabled':'Enable on save'):'Disabled'}</label>
            </div>
            {kind==='link'?<>
                <div className="grid gap-3 sm:grid-cols-2">
                    <label>Payment provider<select className={field} value={custom?'Other':d.provider}
                        onChange={e=>{other(e.target.value==='Other');set({...d,provider:e.target.value==='Other'?'':e.target.value})}}>
                        {providers.map(p=><option key={p}>{p}</option>)}</select></label>
                    {custom&&input('provider','Provider name',60)}
                    {input('label','Display name')}
                </div>
                <div>{input('url','Public HTTPS payment link',2048)}</div>
                <Destination details={d} preview/>
            </>:<>
                {kind==='bank'&&<div className="grid gap-3 sm:grid-cols-2">
                    {input('holder','Account holder name',100)}
                    <label>Account format<select className={field} value={d.format} onChange={e=>set({...d,format:e.target.value})}>
                        <option value="uk">UK bank account</option><option value="iban">International · IBAN</option></select></label>
                    {d.format==='iban'?input('iban','IBAN',44):input('sort','Sort code',8)}
                    {d.format==='iban'?input('bic','BIC',11):input('account','Account number',8)}
                    {input('currency','Currency (ISO)',3)}
                </div>}
                {input('instructions',kind==='bank'?'Payment reference instructions':'Cash instructions',300)}
            </>}
            <div className="flex flex-wrap justify-end gap-2">
                {id && method.enabled && <button type="button" className={button} onClick={()=>onSave({...method,enabled:false})}>Disable {kind==='link'?method.details.label:headings[kind]}</button>}
                <button className={primary}>{kind==='link'?'Save payment link':kind==='bank'?'Save bank details':'Save cash settings'}</button>
            </div>
        </fieldset>
    </form>
}

export function PaymentMethods({org,refs,currency}:{org:string;refs:ClubFinanceReferenceData;currency:string}){
    const [items,set]=useState<Method[]>()
    const [busy,wait]=useState(true)
    const [adding,add]=useState(false)
    const [message,notify]=useState('')
    async function run(method?:Method){
        wait(true);notify('')
        try{
            const {data,error}=await supabase.rpc('finance_manual_methods',{p_org:org,p_action:method?'save':'list',p_data:method??{}})
            if(error)throw error
            set(data)
            if(!method||method.kind==='link')add(false)
            if(method)notify('Saved. Enabled methods appear on private payment requests.')
        }catch{notify('Unable to confirm methods. Check the details, permissions and latest saved version before retrying.')}
        finally{wait(false)}
    }
    useEffect(()=>{void run()},[org])
    const form=(m:Method)=><MethodForm key={(m.id??m.kind)+'-'+m.revision} method={m} currency={currency} busy={busy} onSave={run}/>
    const links=items?.filter(m=>m.kind==='link')??[]
    return <section className="space-y-4 rounded-3xl border border-white/15 bg-[#061008] p-4 text-sm text-white">
        <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-xl font-bold text-lime-200">Payment methods · Club-wide</h2>
            <button className={button} disabled={busy} onClick={()=>run()}>Reload saved methods</button>
        </div>
        <p>Choose how members and parents pay your club. These are manual instructions, independent of season and team. TournamentHQ does not verify account ownership. Payments happen with the provider.</p>
        <p className="text-slate-300">Use only public payment links. Never enter passwords, PINs, card details or banking credentials.</p>
        <p role="status">{busy?'Checking methods…':message}</p>
        {items&&<>
            {links.map(form)}
            {(!links.length||adding)&&form({kind:'link',details:{},enabled:true})}
            {!!links.length&&<button className={button} onClick={()=>add(!adding)}>{adding?'Cancel new link':'+ Add another payment link'}</button>}
            <div className="grid items-start gap-3 lg:grid-cols-2">
                {(['bank','cash'] as const).map(kind=>form(items.find(m=>m.kind===kind)??{kind,details:{},enabled:true}))}
            </div>
        </>}
        <details><summary className="cursor-pointer py-3 font-bold text-lime-200">Advanced · verified collection routes</summary>
            <PaymentLinks org={org} refs={refs}/>
        </details>
    </section>
}

export function PayerMethods({issue,org}:{issue:string;org?:string}){
    const [items,set]=useState<Method[]>()
    useEffect(()=>{
        let active=true
        const load=async()=>{
            set(undefined)
            if(document.hidden)return
            try{
                const {data,error}=await supabase.rpc('finance_issue_methods',{p_issue:issue,p_staff_org:org??null})
                if(active)set(error?[]:data??[])
            }catch{if(active)set([])}
        }
        void load()
        document.addEventListener('visibilitychange',load)
        return ()=>{active=false;document.removeEventListener('visibilitychange',load)}
    },[issue,org])
    if(!items?.length)return <p>Quote your payment reference when contacting the club about payment.</p>
    return <section className="space-y-3 break-words text-sm">
        <h3 className="font-bold text-lime-200">Current club payment instructions</h3>
        <p>Use your request reference. Club-provided details are unverified. Opening a link does not record payment.</p>
        {items.map(({kind,details:d},i)=><div className="space-y-2 rounded-xl border border-white/15 p-3" key={i}>
            <strong>{kind==='link'?d.provider:headings[kind]}</strong>
            {kind==='link'?<Destination details={d}/>:<>
                {kind==='bank'&&<p>{d.holder} · {d.currency}<br/>{d.format==='iban'?'IBAN '+d.iban+' · BIC '+d.bic:'Sort code '+d.sort+' · Account '+d.account}</p>}
                <p>{d.instructions}</p>
            </>}
        </div>)}
    </section>
}
