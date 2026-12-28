import {ReceiptCorrection} from './ReceiptCorrection'
import {useState, type Dispatch, type SetStateAction} from 'react'
import {ReceiptText} from 'lucide-react'
import type {ClubFinanceExpense, ClubFinanceReferenceData} from '../../../types/clubFinanceTypes'
import {supabase} from '../../../lib/supabaseClient'
import {ReceiptActions} from './ReceiptTools'

const field='min-h-11 w-full rounded-xl border border-white/20 bg-[#050d08] px-3 text-sm text-white [color-scheme:dark]'
const action='min-h-11 rounded-xl px-2 font-bold text-lime-200 hover:bg-white/10 disabled:opacity-50'

export type CategoryContext = {org:string; update:Dispatch<SetStateAction<ClubFinanceReferenceData>>}
export function CategoryPicker({org,update,group,referenceData,categoryId,setCategoryId}:CategoryContext & {
    group:'expense'|'income'; referenceData:ClubFinanceReferenceData;categoryId:string;setCategoryId:(id:string)=>void
}) {
    const key=group==='expense'?'expenseCategories':'incomeCategories'
    const categories=referenceData[key].filter(item=>item.active)
    const [name,setName]=useState('')
    const [adding,toggle]=useState(false)
    const [busy,setBusy]=useState(false)
    const [error,fail]=useState('')
    async function save(archive:boolean) {
        setBusy(true)
        fail('')
        const label=name.trim().replace(/\s+/g,' ')
        try {
            const {data,error}=await supabase.rpc('finance_category',{p_org:org,p_group:group,p_name:archive?null:label,p_archive:archive?categoryId:null})
            if(error||!data) throw Error()
            update(prev=>({...prev,[key]:archive?prev[key].filter(item=>item.id!==categoryId):
                [...prev[key],{id:data,name:label,code:'',active:true,systemDefined:false}]}))
            setCategoryId(archive?'':data)
            setName('')
            toggle(false)
        } catch { fail('Category change failed. Check your access and use a unique category name.') }
        finally {setBusy(false)}
    }
    return <fieldset disabled={busy} className="min-w-0 text-sm text-white">
        <label className="block font-bold">Category
            <select aria-label="Category" className={field+' mt-2'} value={categoryId} onChange={e=>setCategoryId(e.target.value)}>
                <option value="">Uncategorised</option>
                {categories.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
        </label>
        <button type="button" className={action} onClick={()=>toggle(!adding)}>{adding?'Cancel category':'Add category'}</button>
        {!adding && categories.some(item=>item.id===categoryId&&!item.systemDefined) &&
            <button type="button" className={action} onClick={()=>{if(window.confirm('Archive this category? Historical entries will be retained.')) void save(true)}}>Archive category</button>}
        {adding && <><input aria-label="New category name" placeholder="New category name" value={name} maxLength={60} onChange={e=>setName(e.target.value)} className={field}/>
            <button type="button" className={action} disabled={!name.trim()} onClick={()=>void save(false)}>Save category</button></>}
        {error && <p role="alert">{error}</p>}
    </fieldset>
}

export const evidenceRows=(rows:ClubFinanceExpense[])=>rows.filter(row=>row.status!=='void'&&row.status!=='draft')
export function ExpenseLedger({org,reload,rows,teams,open,view,attach,busy,missing,money}:{
    org:string;reload:(message:string)=>void;rows:ClubFinanceExpense[]; teams:ClubFinanceReferenceData['teams'];open:(file:File|null)=>void
    view:(item:ClubFinanceExpense)=>void;attach:(id:string)=>void;busy:string|null;missing:boolean;money:(amount:number,currency:string)=>string
}) {
    const [correction,choose]=useState<{row:ClubFinanceExpense;replace:boolean}>()
    const [filter,setFilter]=useState(missing?'Missing receipts':'All expenses')
    const [query,search]=useState('')
    const live=evidenceRows(rows)
    const count=live.filter(item=>!!item.receiptPath).length
    const totals=new Map<string,number>()
    live.forEach(row=>totals.set(row.currency,(totals.get(row.currency)??0)+Math.round((row.amount+row.taxAmount)*100)))
    const scope=(item:ClubFinanceExpense)=>item.teamId?teams.find(team=>team.id===item.teamId)?.name??'Selected team':'Entire club'
    const visible=rows.filter(item=>(filter==='All expenses'||(item.status!=='void'&&item.status!=='draft'&&!!item.receiptPath===(filter==='With receipts'))) &&
        [item.description,item.supplierName,item.categoryName,scope(item),item.expenseDate,item.status].join(' ').toLowerCase().includes(query.trim().toLowerCase()))
    return <section className="space-y-3 rounded-2xl border border-white/10 bg-[#08140d] p-4 text-sm text-white">
        <h3 className="text-xl font-black text-lime-200">Expenses &amp; receipts</h3>
        <ReceiptActions open={open}/>
        <div className="grid gap-2 sm:grid-cols-3">{[
            ['Total expenses',Array.from(totals,([currency,n])=>money(n/100,currency)).join(' / ')||'No records'],
            ['With receipts',count],['Missing receipts',live.length-count]
        ].map(([title,value],index)=><div key={title} className="rounded-xl bg-white/5 p-3">{title}
            <strong className={'block text-lg '+['text-white','text-emerald-300','text-amber-300'][index]}>{value}</strong></div>)}</div>
        <input type="search" className={field} aria-label="Search expenses" placeholder="Search supplier, team, category or expense" value={query} onChange={e=>search(e.target.value)}/>
        <div className="flex flex-wrap">{['All expenses','With receipts','Missing receipts'].map(name=>
            <button key={name} type="button" aria-pressed={filter===name} className={action+' aria-pressed:bg-lime-200/15'} onClick={()=>setFilter(name)}>{name}</button>)}</div>
        {visible.map(item=><article key={item.id} className="rounded-xl border border-lime-200/20 px-3 pt-3">
            <div className="flex flex-wrap items-center gap-2 font-bold"><ReceiptText size={19} className="text-lime-200"/>
                <span className="min-w-0 flex-1 break-words">{item.description}</span>{money(item.amount+item.taxAmount,item.currency)}</div>
            <p className="my-1 break-words text-slate-300">{item.supplierName} · {item.expenseDate} · {scope(item)} · {item.categoryName||'Uncategorised'} · {item.status}</p>
            <div className="flex flex-wrap items-center justify-between">
                <span className={item.receiptPath?'text-emerald-300':'text-amber-300'}>{item.receiptPath?'Receipt attached':'No receipt'}</span>
                {item.receiptPath?<div className="flex flex-wrap gap-2"><button className={action} type="button" disabled={busy===item.id} onClick={()=>view(item)}>View receipt</button>
                    {item.status!=='void'&&<>
                        <button className={action} type="button" onClick={()=>choose({row:item,replace:true})}>Replace receipt</button>
                        <button className={action+' !text-red-300'} type="button" onClick={()=>choose({row:item,replace:false})}>Remove receipt</button>
                    </>}
                </div>:
                    item.status!=='void'&&<button className={action} type="button" onClick={()=>attach(item.id)}>Add receipt</button>}
            </div>
        </article>)}
        {correction&&<ReceiptCorrection org={org} {...correction} close={()=>choose(undefined)}
            amount={money(correction.row.amount+correction.row.taxAmount,correction.row.currency)}
            saved={()=>{
                choose(undefined)
                reload(correction.replace?'Receipt replaced. Expense unchanged.':'Receipt removed. Expense unchanged.')
            }}/>}
        {!visible.length&&<p>No matching expenses.</p>}
    </section>
}
