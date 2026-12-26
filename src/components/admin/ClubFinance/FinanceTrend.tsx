import { useState } from 'react'
import { TrendingUp, WalletCards, Clock, TrendingDown } from 'lucide-react'
import { formatCurrency } from '../../../../supabase/functions/_shared/currency'
import type { ClubFinanceTrendPoint, ClubFinanceDashboardSummary } from '../../../types/clubFinanceTypes'

type Props = {
    points: ClubFinanceTrendPoint[]
    currency: string
    summary?: ClubFinanceDashboardSummary
    open?: (target: 'payments' | 'expenses' | 'charges' | 'reports') => void
}

export function FinanceTrend({points, currency, summary, open}: Props) {
    const [selected, select] = useState('')
    const active = points.find(p => p.month_start === selected) ?? points[points.length-1]
    const money = (v:number) => formatCurrency(v,currency,'en-GB')
    const month = (date:string, year = true) => new Date(date+'T12:00:00Z')
        .toLocaleDateString('en-GB',{month:'short',year:year?'numeric':undefined,timeZone:'UTC'})
    if (!active) return <p>Monthly figures unavailable.</p>
    const max = Math.max(1,...points.flatMap(p => [p.total_income,p.expenses]))
    // Preserve stored thousandths on historical records, including refunds.
    const total = (key:'total_income'|'expenses'|'net') =>
        points.reduce((n,p)=>n+Math.round(p[key]*1000),0)/1000
    const cards = [
        ['Total income',total('total_income'),TrendingUp,'payments','text-emerald-300'],
        ['Outstanding fees',summary?.outstandingTotal ?? 0,Clock,'charges','text-amber-300'],
        ['Total expenses',total('expenses'),TrendingDown,'expenses','text-slate-200'],
        ['Net income',total('net'),WalletCards,'reports','text-emerald-300']
    ] as const
    return <section aria-label="Monthly finances" className="space-y-3">
        <h3 className="text-sm font-bold text-slate-300">{month(points[0].month_start)} – {month(points[points.length-1].month_start)} · {currency}</h3>
        {summary && <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
            {cards.map(([name,value,Icon,target,color])=>
                <button key={name} type="button" onClick={()=>open?.(target)} className="rounded-2xl border border-white/15 bg-[#09150f] p-3 text-left hover:border-lime-300 sm:p-4">
                    <Icon className={'mb-2 h-5 w-5 '+color}/>
                    <span className="block text-sm text-slate-200">{name}</span>
                    <strong className={'block break-words text-lg tabular-nums lg:text-2xl '+(value<0?'text-amber-300':color)}>{money(value)}</strong>
                    {target==='charges' && <span className="text-xs text-slate-300">Current · {money(summary.overdueTotal)} overdue</span>}
                </button>)}
        </div>}
        <div className="rounded-2xl border border-white/15 bg-[#08120c] p-4">
            <h3 className="font-bold">Income and expenses</h3>
            <div className="mt-4 flex gap-1 border-b border-white/10">
                {points.map(p=><button key={p.month_start} type="button" aria-pressed={active===p}
                    aria-label={month(p.month_start)+' income '+money(p.total_income)+' expenses '+money(p.expenses)}
                    onClick={()=>select(p.month_start)} className="min-w-0 flex-1 rounded-xl p-1 aria-pressed:bg-white/10">
                    <span className="flex h-32 items-end justify-center gap-1 border-b border-white/15 sm:h-48">
                        <span className="w-1/3 max-w-10 rounded-t-md bg-emerald-500" style={{height:p.total_income/max*100+'%'}}/>
                        <span className="w-1/3 max-w-10 rounded-t-md bg-lime-200" style={{height:p.expenses/max*100+'%'}}/>
                    </span>
                    <span className="text-xs">{month(p.month_start,false)}</span>
                </button>)}
            </div>
            <div aria-live="polite" className="mt-3 flex flex-wrap gap-3 text-sm">
                <strong>{month(active.month_start)}</strong>
                <span className="text-emerald-300">Income {money(active.total_income)}</span>
                <span className="text-lime-200">Expenses {money(active.expenses)}</span>
                <span>Net {money(active.net)}</span>
            </div>
            <p className="mt-2 text-xs text-slate-300">Receipts after refunds {money(active.member_income)} · Other income {money(active.other_income)}</p>
        </div>
    </section>
}
