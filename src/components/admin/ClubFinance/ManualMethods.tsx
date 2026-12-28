import { useEffect, useState, useId, useRef } from 'react'
import { Banknote, Landmark, Link2, TriangleAlert, X } from 'lucide-react'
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
    if(!value||value.length>2048||!value.startsWith('https://')||/[\r\n]/.test(value))return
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
        <a href={d.url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer" className={button}>
            {preview?'Open payment link':d.label+' ↗'}</a>
    </div>
}
function linkProblem(key:string,value:string){
    if(!value.trim())return key==='url'?'Enter the public HTTPS payment link.':key==='label'?'Enter a display name.':'Enter the payment provider name.'
    if(key==='url'&&!safeURL(value))return 'Enter a valid public payment link beginning with https://. Copy the link directly from your payment provider.'
    if(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(value)||value.length>(key==='url'?2048:key==='provider'?60:80))
        return 'Check the length and remove hidden characters.'
    return ''
}

const unconfirmed='Could not confirm the save. Check your connection and reload saved methods before retrying.'
function saveProblem(error:unknown){
    const e=error as {code?:string;message?:string}|null
    if(e?.code==='42501'||e?.code==='PGRST301')return 'Access denied. Sign in with active Finance permissions for this club.'
    if(e?.message==='Refresh payment methods')return 'This payment link changed elsewhere. Reload saved methods and review the latest version before retrying.'
    if(e?.code==='P0001'||e?.code?.startsWith('22'))return 'The server rejected these details. Check the provider, display name and public HTTPS link.'
    return unconfirmed
}

function LinkForm({method,busy,onSave,success}:{method:Method;busy:boolean;onSave:(m:Method)=>Promise<void>;success:boolean}){
    const prefix=useId()
    const [draft,setDraft]=useState<Details>({provider:'Monzo',label:'',url:'',...method.details})
    const [custom,setCustom]=useState(!providers.includes(draft.provider)||draft.provider==='Other')
    const [errors,setErrors]=useState<Details>({})
    const [uncertain,lock]=useState(false)
    const [failure,fail]=useState('')
    const [ack,check]=useState(false)
    const [edited,edit]=useState(false)
    const dialog=useRef<HTMLDialogElement>(null)
    const cancel=useRef<HTMLButtonElement>(null)
    const [confirming,confirm]=useState(false)
    const saved=method.details
    const active=!!method.id&&method.enabled
    const changed=!method.id||draft.url!==saved.url
    const dirty=changed||draft.provider!==saved.provider||draft.label!==saved.label
    const valid=safeURL(draft.url)
    function update(key:string,value:string){
        edit(true)
        check(false)
        fail('')
        setDraft({...draft,[key]:value})
        if(errors[key])setErrors({...errors,[key]:linkProblem(key,value)})
    }
    function input(key:string,title:string){
        const id=prefix+key
        return <div className="min-w-0">
            <label htmlFor={id}>{title}</label>
            <input id={id} className={field+(errors[key]?' !border-red-400 outline-red-400':'')} required autoComplete="off"
                spellCheck={false} dir="ltr" value={draft[key]} aria-invalid={!!errors[key]}
                aria-describedby={errors[key]?id+'-error':undefined}
                onChange={e=>update(key,e.target.value)}/>
            {errors[key]&&<p id={id+'-error'} role="alert" className="mt-2 text-red-300">{errors[key]}</p>}
        </div>
    }
    async function persist(enabled:boolean){
        fail('')
        edit(true)
        try{
            await onSave({...method,enabled,details:{provider:draft.provider.trim(),label:draft.label.trim(),url:draft.url}})
        }catch(error){
            const message=saveProblem(error)
            if(!method.id&&message===unconfirmed)lock(true)
            fail(message)
        }
    }
    function submit(){
        const problems:Details={}
        for(const key of ['provider','label','url']){
            const problem=linkProblem(key,draft[key])
            if(problem)problems[key]=problem
        }
        setErrors(problems)
        const first=Object.keys(problems)[0]
        if(first){document.getElementById(prefix+first)?.focus();return}
        void persist(active&&!changed)
    }
    function close(){
        if(!busy){dialog.current?.close();confirm(false);fail('')}
    }
    return <form noValidate className="min-w-0 rounded-2xl border border-white/15 bg-[#09160e] p-4"
        onSubmit={e=>{e.preventDefault();if(!busy&&!confirming&&!uncertain)submit()}}>
        <fieldset disabled={busy} className="min-w-0 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="flex items-center gap-2 font-bold"><Link2 size={19} className="text-lime-200"/>{headings.link}</h3>
                <span className={'rounded-full px-3 py-1 text-xs font-bold '+(active?'bg-emerald-400/10 text-emerald-300':'bg-amber-400/10 text-amber-200')}>
                    {active?'Active payment link':'Inactive payment link'}</span>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
                <label>Payment provider<select className={field} value={custom?'Other':draft.provider}
                    onChange={e=>{setCustom(e.target.value==='Other');update('provider',e.target.value==='Other'?'':e.target.value)}}>
                    {providers.map(p=><option key={p}>{p}</option>)}</select></label>
                {custom&&input('provider','Provider name')}
                {input('label','Display name')}
            </div>
            {input('url','Public HTTPS payment link')}
            {valid&&<>
                <Destination details={draft} preview/>
                <div className="space-y-1 rounded-xl border border-amber-300/20 bg-amber-300/5 p-3 text-amber-100">
                    <strong>Destination not verified</strong>
                    <p>Check the provider page, payee and intended use. A valid address may be unreachable or misleading. Check any fixed amount matches the fee.</p>
                </div>
            </>}
            {changed&&<p>{active?'The saved destination remains active until you save this change. ':''}New or changed destinations are saved inactive. Check the saved link before enabling it.</p>}
            {method.id&&!active&&!dirty&&valid&&<label className="flex items-start gap-3">
                <input type="checkbox" checked={ack} className="mt-1 accent-lime-300" onChange={e=>check(e.target.checked)}/>
                I have checked this destination and confirmed it is suitable for this club’s payment requests.
            </label>}
            {uncertain&&!failure&&<p role="status">Reload saved methods before retrying.</p>}
            {failure&&!confirming&&<p role="alert" className="text-red-300">{failure}</p>}
            {success&&!edited&&<p role="status" className="text-lime-200">{active?'Saved. This payment link is active.':'Saved. This payment link is inactive and will not appear on refreshed private requests.'}</p>}
            <div className="flex flex-wrap justify-end gap-2">
                {active&&!dirty&&<button type="button" className={button} onClick={()=>{
                    fail('');confirm(true);dialog.current?.showModal();cancel.current?.focus()
                }}>Disable payment link</button>}
                {!active&&<button type="button" disabled={!method.id||dirty||!ack||!valid} className={button}
                    onClick={()=>void persist(true)}>Enable payment link</button>}
                {method.id&&dirty&&<button type="button" className={button} onClick={()=>{
                    setDraft(saved);check(false);setErrors({});fail('');setCustom(!providers.includes(saved.provider)||saved.provider==='Other')
                }}>Discard edits</button>}
                <button type="submit" className={primary} disabled={uncertain||!!method.id&&!dirty}>Save payment link</button>
            </div>
        </fieldset>
        <dialog ref={dialog} aria-labelledby={prefix+'title'} onCancel={e=>{e.preventDefault();close()}}
            className="m-auto max-h-[90dvh] w-11/12 max-w-xl overflow-y-auto rounded-2xl border border-white/20 bg-[#0b1810] p-5 text-sm text-white backdrop:bg-black/75">
            <fieldset disabled={busy} className="min-w-0 space-y-4">
                <div className="flex items-center justify-between">
                    <h3 id={prefix+'title'} className="flex items-center gap-2 text-xl font-bold"><TriangleAlert className="text-orange-300"/>Disable payment link?</h3>
                    <button type="button" className="p-2" aria-label="Close confirmation" onClick={close}><X/></button>
                </div>
                <div className="break-all rounded-xl bg-black/30 p-3"><strong>{saved.label}</strong><p>{saved.provider} · {safeURL(saved.url)?.hostname}</p></div>
                <p>Only this link will be hidden on new and refreshed TournamentHQ payment requests. Dues, balances, payment records and other payment methods will stay unchanged.</p>
                <p className="text-slate-300">Previously copied external URLs may still work.</p>
                {failure&&<p role="alert" className="text-red-300">{failure}</p>}
                <div className="flex flex-wrap justify-end gap-2">
                    <button type="button" ref={cancel} className={button} onClick={close}>Cancel</button>
                    <button type="button" className={button+' bg-red-700'} onClick={()=>void persist(false)}>Disable payment link</button>
                </div>
            </fieldset>
        </dialog>
    </form>
}

function MethodForm({method,onSave,busy,currency}:{method:Method;onSave:(m:Method)=>void;busy:boolean;currency:string}){
    const {kind,id}=method
    const [d,set]=useState<Details>({format:'uk',currency,provider:'Monzo',...method.details})
    const [enabled,toggle]=useState(method.enabled)
    const Icon=kind==='bank'?Landmark:Banknote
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
        onSave({...method,enabled,details})
    }}>
        <fieldset disabled={busy} className="min-w-0 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="flex items-center gap-2 font-bold"><Icon size={19} className="text-lime-200"/>{headings[kind]}</h3>
                <label className="flex min-h-11 items-center gap-2 text-lime-200"><input type="checkbox" className="accent-lime-300"
                    checked={enabled} onChange={e=>toggle(e.target.checked)}/>{enabled?(id?'Enabled':'Enable on save'):'Disabled'}</label>
            </div>
                {kind==='bank'&&<div className="grid gap-3 sm:grid-cols-2">
                    {input('holder','Account holder name',100)}
                    <label>Account format<select className={field} value={d.format} onChange={e=>set({...d,format:e.target.value})}>
                        <option value="uk">UK bank account</option><option value="iban">International · IBAN</option></select></label>
                    {d.format==='iban'?input('iban','IBAN',44):input('sort','Sort code',8)}
                    {d.format==='iban'?input('bic','BIC',11):input('account','Account number',8)}
                    {input('currency','Currency (ISO)',3)}
                </div>}
                {input('instructions',kind==='bank'?'Payment reference instructions':'Cash instructions',300)}
            <div className="flex flex-wrap justify-end gap-2">
                {id && method.enabled && <button type="button" className={button} onClick={()=>onSave({...method,enabled:false})}>Disable {headings[kind]}</button>}
                <button className={primary}>{kind==='bank'?'Save bank details':'Save cash settings'}</button>
            </div>
        </fieldset>
    </form>
}

export function PaymentMethods({org,refs,currency}:{org:string;refs:ClubFinanceReferenceData;currency:string}){
    const [items,set]=useState<Method[]>()
    const [busy,wait]=useState(true)
    const [adding,add]=useState(false)
    const [message,notify]=useState('')
    const [savedId,saved]=useState<string>()
    const [reload,reloaded]=useState(0)
    const sending=useRef(false)
    const pending=useRef<Details|null>(null)
    const [recovered,recover]=useState<Details>({})
    async function run(method?:Method){
        if(sending.current)return
        sending.current=true
        wait(true);notify('');saved(undefined)
        try{
            const {data,error}=await supabase.rpc('finance_manual_methods',{p_org:org,p_action:method?'save':'list',p_data:method??{}})
            if(error)throw error
            if(!Array.isArray(data))throw Error()
            if(method?.kind==='link'){
                const matches=data.filter((row:Method)=>row.id&&row.kind==='link'&&row.enabled===method.enabled&&
                    (method.id?row.id===method.id&&row.revision===Number(method.revision)+1:
                        row.revision===1&&!items?.some(old=>old.id===row.id))&&
                    ['provider','label','url'].every(key=>row.details[key]===method.details[key]))
                if(matches.length!==1)throw Error()
                saved(matches[0].id)
                if(!method.id){pending.current=null;recover({});add(false)}
            }else if(method)notify('Saved. Enabled methods appear on private payment requests.')
            else {
                // A lost create response can follow a committed insert. Reconcile
                // the returned list before offering the draft for another save.
                const draft=pending.current
                if(draft){
                    const found=data.some((row:Method)=>row.kind==='link'&&row.details.url===draft.url)
                    recover(found?{}:draft)
                    add(!found)
                    notify(found?'A saved link uses this destination. Review it before adding another.':'Draft restored. Check the details and retry.')
                    pending.current=null
                }
                reloaded(n=>n+1)
            }
            set(data)
        }catch(error){
            if(method?.kind==='link'){
                if(!method.id&&saveProblem(error)===unconfirmed)pending.current=method.details
                throw error
            }
            notify('Unable to confirm methods. Check the details, permissions and latest saved version before retrying.')
        }finally{sending.current=false;wait(false)}
    }
    useEffect(()=>{void run()},[org])
    const form=(m:Method)=>m.kind==='link'?
        <LinkForm key={[reload,m.id,m.revision].join(':')} method={m} busy={busy} onSave={run} success={!!m.id&&savedId===m.id}/>:
        <MethodForm key={(m.id??m.kind)+'-'+m.revision} method={m} currency={currency} busy={busy} onSave={run}/>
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
            {(!links.length||adding)&&form({kind:'link',details:recovered,enabled:false})}
            {!!links.length&&<button className={button} onClick={()=>{recover({});add(!adding)}}>{adding?'Cancel new link':'+ Add another payment link'}</button>}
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
