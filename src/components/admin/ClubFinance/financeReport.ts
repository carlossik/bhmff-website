import { financeCsv } from './financeCsv'
import type { ClubFinanceReport } from '../../../types/clubFinanceTypes'
import { clubFinanceService } from '../../../services/clubFinanceService'

// A previously rendered report is never sufficient authority for a new download.
export async function loadFinanceReport(org: string, filters: Parameters<typeof clubFinanceService.getReport>[1],
    download: boolean, current: () => boolean) {
    const report = await clubFinanceService.getReport(org, filters)
    if (!current()) return null
    if (download) exportReportCsv(report)
    return report
}

function exportReportCsv(report: ClubFinanceReport): void {
    const csv = financeCsv(report)
    const blob = new Blob([csv], {
        type: 'text/csv;charset=utf-8',
    })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = `tournamenthq-club-finance-${new Date().toISOString().slice(0,10)}.csv`
    anchor.click()
    URL.revokeObjectURL(url)
}
