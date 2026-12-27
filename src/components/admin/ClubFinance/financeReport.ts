import { financeCsv, reportSummary, type ReportScope } from './financeCsv'
import type { ClubFinanceReport } from '../../../types/clubFinanceTypes'
import { clubFinanceService } from '../../../services/clubFinanceService'

// A previously rendered report is never sufficient authority for a new download.
export async function loadFinanceReport(org: string, filters: Parameters<typeof clubFinanceService.getReport>[1],
    download: boolean, current: () => boolean, labels?:Omit<ReportScope,'generated'>) {
    const report = await clubFinanceService.getReport(org, filters)
    if (!current()) return null
    const scope={club:labels?.club ?? org,season:labels?.season ?? filters.seasonId ?? 'All seasons',
        team:labels?.team ?? filters.teamId ?? 'Club-wide',generated:new Date().toISOString()}
    const totals=reportSummary(report)
    if (download) exportReportCsv(report,scope)
    return {...report,scope,totals}
}

function exportReportCsv(report: ClubFinanceReport, scope:ReportScope): void {
    const csv = financeCsv(report,scope)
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
