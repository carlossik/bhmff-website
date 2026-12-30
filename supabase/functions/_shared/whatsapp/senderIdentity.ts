export const tournamentHqWaba = '1069738962552805'
export const legacyPlatformPhone = '1338033572733418'
export const tournamentHqManagedPhone = '1554386651091775'

export function classifyWhatsAppSender(waba: string, phone: string) {
    if (!/^\d{1,32}$/.test(waba) || !/^\d{1,32}$/.test(phone)) return 'reject'
    const platformWaba = Deno.env.get('PLATFORM_CUSTOMER_META_WABA_ID')?.trim() || tournamentHqWaba
    const platformPhone = Deno.env.get('PLATFORM_CUSTOMER_META_PHONE_NUMBER_ID')?.trim()
    if (phone === tournamentHqManagedPhone) {
        return waba === tournamentHqWaba && phone !== platformPhone ? 'tournamenthq_managed' : 'reject'
    }
    if (phone === legacyPlatformPhone && waba !== tournamentHqWaba) return 'reject'
    if (phone === platformPhone && waba === platformWaba) return 'platform'
    if (phone === platformPhone || phone === legacyPlatformPhone || waba === platformWaba || waba === tournamentHqWaba) return 'reject'
    return 'workspace'
}
