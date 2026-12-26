import type { ClubFinanceReport } from '../../../types/clubFinanceTypes.ts'

export function financeCsv(report: ClubFinanceReport): string {
    const digits = new Intl.NumberFormat('en-GB', {style:'currency',currency:report.currency})
        .resolvedOptions().maximumFractionDigits ?? 2
    const numeric = (amount:number) => amount.toFixed(Math.max(digits,
        amount.toFixed(3).replace(/0+$/, '').split('.')[1]?.length ?? 0))
    const text = (value:string) => /^\s*[=+@-]/.test(value) ? "'" + value : value
    const rows: string[][] = [
        ['TournamentHQ Club Finance Report'],
        ['From', report.period.fromDate ?? ''],
        ['To', report.period.toDate ?? ''],
        ['Currency', report.currency],
        [],
        ['Recent months (independent of category dates)', 'Receipts after refunds', 'Other income', 'Total income', 'Expenses', 'Net income'],
        ...(report.trend ?? []).map(point => [text(point.month_start), numeric(point.member_income),
            numeric(point.other_income), numeric(point.total_income), numeric(point.expenses), numeric(point.net)]),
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
