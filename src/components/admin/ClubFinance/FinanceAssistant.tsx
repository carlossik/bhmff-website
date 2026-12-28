import {useEffect,useState} from 'react'
import {BrainCircuit} from 'lucide-react'
import {clubFinanceService} from '../../../services/clubFinanceService'
import type {ClubFinanceCharge,ClubFinanceExpense,ClubFinancePayment,ClubFinanceReferenceData,ClubFinanceTrendPoint} from '../../../types/clubFinanceTypes'
import {formatCurrency} from '../../../../supabase/functions/_shared/currency'
import {RequestPreview} from './PrivateFinanceRequest'
import {FinanceTrend} from './FinanceTrend'
import {evidenceRows} from './ExpenseLedger'

const units=(n:number)=>Math.round(n*100)
const sum=(values:number[])=>values.reduce((a,b)=>a+b,0)
const action='rounded-xl border border-lime-200/25 p-3 text-left font-bold text-lime-200 hover:bg-white/10'
const panel='min-w-0 rounded-2xl border border-lime-200/20 p-4'
export const openFee=(row:ClubFinanceCharge)=>['due','part_paid','not_due'].includes(row.status)&&units(row.outstandingAmount)>0

function briefing(fees:ClubFinanceCharge[],payments:ClubFinancePayment[],expenses:ClubFinanceExpense[],trend:ClubFinanceTrendPoint[]){
    // amountPaid is already net of allocation refunds. Do not count unapplied cash as fee collection.
    const today=new Date().toISOString().slice(0,10)
    const eligible=fees.filter(row=>['due','part_paid','paid','waived'].includes(row.status)||
        (row.status==='not_due'&&row.dueDate&&row.dueDate<=today))
    const amounts=eligible.map(row=>Math.max(0,units(row.amountDue)-units(row.waivedAmount)))
    const due=sum(amounts)
    const paid=sum(eligible.map((row,i)=>Math.min(amounts[i],Math.max(0,units(row.amountPaid)))))
    const open=fees.filter(openFee)
    const balance=sum(open.map(row=>units(row.outstandingAmount)))
    const overdue=sum(open.filter(row=>row.dueDate&&row.dueDate<today).map(row=>units(row.outstandingAmount)))
    const applicable=payments.filter(row=>['recorded','cleared','part_refunded'].includes(row.status))
    const matched=applicable.every(row=>units(row.amount)>0&&units(row.allocatedAmount)===units(row.amount)&&units(row.unallocatedAmount)===0)
    const matching=!payments.length?'No recorded payments':!applicable.length?'No active payments to match':
        matched?'All recorded payments matched':applicable.some(row=>row.status==='part_refunded')?
        'Review allocations and partial refunds':'Review unmatched payments'
    const recorded=evidenceRows(expenses)
    const missing=recorded.filter(row=>!row.receiptPath).length
    const net=sum(trend.map(row=>units(row.total_income)-units(row.expenses)))
    const activity=trend.some(row=>row.member_income||row.other_income||row.expenses)
    return {due,paid,open,balance,overdue,matching,recorded,missing,net,activity,today}
}

function breakdown(rows:ClubFinanceExpense[],key:(item:ClubFinanceExpense)=>string){
    const totals=new Map<string,number>()
    for(const item of rows){
        const name=key(item)
        totals.set(name,(totals.get(name)??0)+units(item.amount)+units(item.taxAmount))
    }
    return [...totals].sort((a,b)=>b[1]-a[1])
}

type Props={
    org:string;team:string|null;season:string|null;refs:ClubFinanceReferenceData
    trend:ClubFinanceTrendPoint[];currency:string
    visit:(tab:'charges'|'expenses'|'reports'|'payments',filtered?:boolean)=>void
}
export function FinanceAssistant({org,team,season,refs,trend,currency,visit}:Props){
    const [info,setInfo]=useState<ReturnType<typeof briefing>|null>()
    useEffect(()=>{
        let active=true
        setInfo(undefined)
        const filters=[org,season,team] as const
        void Promise.all([clubFinanceService.getCharges(...filters),clubFinanceService.getPayments(...filters),clubFinanceService.getExpenses(...filters)])
            .then(([fees,payments,expenses])=>{
                if(!active)return
                // Avoid claims about a partial PostgREST result or a mixed currency scope.
                if([fees,payments,expenses].some(list=>list.length>=1000||list.some(row=>row.currency!==currency)))return setInfo(null)
                setInfo(briefing(fees,payments,expenses,trend))
            }).catch(()=>{if(active)setInfo(null)})
        return ()=>{active=false}
    },[org,team,season,trend,currency])
    if(info===undefined)return <p role="status">Reading Finance records…</p>
    if(!info)return <p role="alert">A complete single-currency briefing is unavailable. Narrow the team or season and refresh.</p>
    const {due,paid,open,balance,overdue,matching,recorded,missing,net,activity,today}=info
    const money=(n:number)=>formatCurrency(n/100,currency,'en-GB')
    const teamName=(id:string|null)=>id?refs.teams.find(row=>row.id===id)?.name||'Unlisted team':'Club-wide'
    const period=trend.length?trend[0].month_start.slice(0,7)+' to '+trend[trend.length-1].month_start.slice(0,7):'Period unavailable'
    const rate=due?Number((100*paid/due).toFixed(2))+'%':'N/A'
    const targets=open.filter(row=>row.chargeType==='custom'&&row.dueDate)
    return <section aria-label="Intelligent Finance Assistant" className="space-y-4 rounded-3xl border border-white/10 bg-[#08140d] p-4 text-sm text-white sm:p-6">
        <div className="flex items-start gap-3">
            <BrainCircuit size={44} className="shrink-0 rounded-xl bg-[#d6fa69] p-2 text-black"/>
            <div><h3 className="text-xl font-black text-lime-200">Intelligent Finance Assistant</h3>
                <p>{teamName(team)} · {season?refs.seasons.find(s=>s.id===season)?.label||'Selected season':'All seasons'} · {currency} · As of {today} UTC</p></div>
        </div>
        <div className="space-y-2 rounded-xl bg-white/5 p-4">
            <h4 className="font-bold">Your financial briefing</h4>
            <p>{due?money(paid)+' of '+money(due)+' collected.':'No fees due.'} Current outstanding fees total {money(balance)}. {matching}.</p>
            <p className="text-xs text-slate-300">Automated insights calculated from your selected Finance records. Collection includes early payments and the full corresponding fee after waivers. Unpaid future fees and cancelled fees are excluded. Recorded net income is not a bank balance.</p>
        </div>
        <div className="grid gap-2 sm:grid-cols-2">
            <article className={panel}>Collection performance<strong className="my-1 block text-2xl text-emerald-300">{rate}</strong>
                {!!due&&<progress className="w-full accent-emerald-400" value={paid} max={due} aria-label="Fees collected"/>}
                {due?money(paid)+' of '+money(due)+' after refunds':'No fees due'}</article>
            <article className={panel}>Outstanding fees<strong className="my-1 block text-2xl text-amber-300">{money(balance)}</strong>
                Includes future charges · {money(overdue)} overdue</article>
            <article className={panel}>Recorded net income<strong className="my-1 block text-2xl">{trend.length?money(net):'N/A'}</strong>
                {period}{trend.length?(!activity?' · No activity':net===0?' · Break-even':' · Received income less expenses'):''}</article>
            <article className={panel}>Missing receipts<strong className="my-1 block text-2xl">{missing}</strong>
                {recorded.length?'Across '+recorded.length+' recorded expense'+(recorded.length===1?'':'s'):'No recorded expenses'}</article>
        </div>
        {(balance>0||missing>0)&&<div className="grid gap-2">
            <h4 className="text-lg font-bold">Recommended actions</h4>
            {balance>0&&<button className={action} onClick={()=>visit('charges',true)}>Review outstanding member fees</button>}
            {missing>0&&<button className={action} onClick={()=>visit('expenses',true)}>Complete expense records · {missing} missing</button>}
            {targets.length>0&&<details className={panel}><summary className="cursor-pointer">Payment reminder drafts · Preview only</summary>
                {targets.map(row=><div key={row.id} className="mt-3 flex flex-wrap justify-between gap-2">
                    <span>{row.description} · {row.dueDate} · {money(units(row.outstandingAmount))}</span>
                    <RequestPreview charge={row} readOnly/>
                </div>)}</details>}
        </div>}
        <h4 className="text-lg font-bold">Spending by team and category · Selected scope</h4>
        {!!recorded.length?<div className="grid gap-2 sm:grid-cols-2">{[
            breakdown(recorded,row=>teamName(row.teamId)),breakdown(recorded,row=>row.categoryName||'Uncategorised')
        ].map((group,i)=><dl key={i} className={panel}>{group.map(([label,value])=><div key={label} className="flex justify-between gap-2 py-1">
            <dt className="min-w-0 break-words">{label}</dt><dd>{money(value)}</dd></div>)}</dl>)}</div>:<p>No spending to compare.</p>}
        <FinanceTrend points={trend} currency={currency}/>
        <div className="flex flex-wrap gap-2">
            <button className={action} onClick={()=>visit('payments')}>Payment history</button>
            <button className={action} onClick={()=>visit('expenses')}>Expense ledger</button>
            <button className={action} onClick={()=>visit('reports')}>Preview and export treasurer report</button>
        </div>
    </section>
}
