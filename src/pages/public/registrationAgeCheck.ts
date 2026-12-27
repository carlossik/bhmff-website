export function registrationAgeCheck(birthDate: string, policy: {
    minimumAge?: number | null; maximumAge?: number | null; ageCutoff?: string | null
}) {
    const { minimumAge, maximumAge, ageCutoff } = policy
    if (!birthDate || !ageCutoff || (minimumAge == null && maximumAge == null)) return null

    const parsedBirth = new Date(birthDate + 'T00:00:00Z')
    const parsedCutoff = new Date(ageCutoff + 'T00:00:00Z')
    if (![parsedBirth, parsedCutoff].every(date => Number.isFinite(date.getTime())) ||
        parsedBirth.toISOString().slice(0,10) !== birthDate || parsedCutoff.toISOString().slice(0,10) !== ageCutoff) return null

    const age = Number(ageCutoff.slice(0, 4)) - Number(birthDate.slice(0, 4))
        - Number(ageCutoff.slice(5) < birthDate.slice(5))
    const range = minimumAge == null ? 'up to ' + maximumAge
        : maximumAge == null ? minimumAge + ' or over' : minimumAge + ' to ' + maximumAge
    const reference = new Intl.DateTimeFormat('en-GB', { dateStyle: 'long', timeZone: 'UTC' })
        .format(parsedCutoff)

    return {
        discrepant: age < 0 || (minimumAge != null && age < minimumAge) || (maximumAge != null && age > maximumAge),
        description: (age < 0 ? 'The date of birth falls after the reference date.' : 'Calculated age: ' + age + '.') +
            ' Expected age: ' + range + '. Reference date: ' + reference + '.',
    }
}
