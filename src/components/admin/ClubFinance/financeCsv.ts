import type { ClubFinanceReport } from '../../../types/clubFinanceTypes.ts'

export type ReportScope = { club:string; season:string; team:string; generated:string }

// Preserve the ledger's three stored decimal places, including historical values.
function sum(values:number[]) {
    const units=values.reduce((total,value)=>{
        const scaled=Math.round(value*1000)
        if(!Number.isSafeInteger(scaled)) throw new RangeError('Invalid report amount')
        return total + BigInt(scaled)
    },0n)
    if(!Number.isSafeInteger(Number(units))) throw new RangeError('Report total outside supported range')
    return Number(units)/1000
}

export function reportSummary(report: ClubFinanceReport) {
    const months=report.trend ?? []
    return {
        income:sum(months.map(row=>row.total_income)),
        expenses:sum(months.map(row=>row.expenses)),
        net:sum(months.map(row=>row.net)),
        outstanding:sum(report.outstandingBalances.map(row=>row.outstandingAmount)),
    }
}

export function financeCsv(report: ClubFinanceReport, scope?:ReportScope): string {
    const totals=reportSummary(report)
    const digits = new Intl.NumberFormat('en-GB', {style:'currency',currency:report.currency})
        .resolvedOptions().maximumFractionDigits ?? 2
    const numeric = (amount:number) => amount.toFixed(Math.max(digits,
        amount.toFixed(3).replace(/0+$/, '').split('.')[1]?.length ?? 0))
    const text = (value:string) => /^\s*[=+@-]/.test(value) ? "'" + value : value
    const rows: string[][] = [
        ['TournamentHQ Club Finance Report'],
        ...(scope ? [['Club',text(scope.club)],['Season',text(scope.season)],['Team',text(scope.team)],
            ['Generated (UTC)',scope.generated]] : []),
        ['Category date range only'],
        ['From', report.period.fromDate ?? ''],
        ['To', report.period.toDate ?? ''],
        ['Currency', report.currency],
        [],
        ['Recent months (independent of category dates)', 'Receipts after refunds', 'Other income', 'Total income', 'Expenses', 'Net income'],
        ...(report.trend ?? []).map(point => [text(point.month_start), numeric(point.member_income),
            numeric(point.other_income), numeric(point.total_income), numeric(point.expenses), numeric(point.net)]),
        [],
        ...((report.trend ?? []).length ? [
            ['Recent-month total',numeric(sum(report.trend.map(p=>p.member_income))),
                numeric(sum(report.trend.map(p=>p.other_income))),numeric(totals.income),numeric(totals.expenses),numeric(totals.net)],
        ] : []),
        ['Current outstanding (at generation)',numeric(totals.outstanding)],
        [],
        ['Other income by category', 'Amount'],
        ...report.incomeByCategory.map((item) => [
            text(item.category),
            numeric(item.amount),
        ]),
        [],
        ['Expenses by category', 'Amount'],
        ...report.expensesByCategory.map((item) => [
            text(item.category),
            numeric(item.amount),
        ]),
        [],
        [
            'Outstanding player',
            'Fee type',
            'Due date',
            'Status',
            'Outstanding',
        ],
        ...report.outstandingBalances.map((item) => [
            text(item.playerName),
            text(item.chargeType),
            item.dueDate ?? '',
            item.status,
            numeric(item.outstandingAmount),
        ]),
    ]

    return rows
        .map((row) =>
            row
                .map((cell) => `"${cell.replace(/"/g, '""')}"`)
                .join(','),
        )
        .join('\n')
}
