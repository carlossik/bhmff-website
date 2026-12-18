type Identity = { first_name: string; last_name?: string | null; email?: string | null }
export type ImportIdentity = Identity & { guardian_email: string; guardian_phone: string; guardian_name: string; sex?: string }

export function reviewSquadImport<T extends ImportIdentity>(rows: T[], existing: Identity[]) {
    const nameKey = (row: Identity) => [row.first_name, row.last_name]
        .map(value => value?.trim().toLowerCase().replace(/\s+/g, ' ') ?? '').join('|')
    const emailKey = (row: Identity) => row.email?.trim().toLowerCase() ?? ''
    const existingNames = new Set(existing.map(nameKey))
    const existingEmails = new Set(existing.map(emailKey).filter(Boolean))
    const seenNames = new Set<string>()
    const seenEmails = new Set<string>()

    return rows.map((row, index) => {
        const issues: string[] = []
        const name = nameKey(row)
        const email = emailKey(row)
        if (!row.first_name.trim()) issues.push('First name is missing.')
        if (row.first_name.trim().length > 100 || (row.last_name?.trim().length ?? 0) > 100) issues.push('Names must be 100 characters or fewer.')
        if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) issues.push('Player email is invalid.')
        if (existingNames.has(name) || (email && existingEmails.has(email))) issues.push('Possible existing player in this squad.')
        if (seenNames.has(name) || (email && seenEmails.has(email))) issues.push('Possible duplicate in this file.')
        if (row.guardian_name || row.guardian_email || row.guardian_phone) {
            issues.push('Guardian data requires verified linking and will not be written by squad import.')
        }
        seenNames.add(name)
        if (email) seenEmails.add(email)
        return { row, rowNumber: index + 2, issues }
    })
}
