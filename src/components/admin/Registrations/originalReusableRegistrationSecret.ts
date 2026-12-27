/** Accept route formats previously issued by the registration workspace. The server
 * still verifies the capability hash against the selected active team-season link. */
export function originalReusableRegistrationSecret(value: string, origin: string, linkId: string): string | null {
    let url: URL
    try {
        url = new URL(value.trim())
    } catch {
        return null
    }
    if (url.origin !== origin || url.username || url.password || url.search) return null
    const route = url.pathname.replace(/\/$/, '')
    if (route !== '/register/player' && route !== '/r/' + linkId) return null
    return /^#token=([a-f0-9]{64})$/.exec(url.hash)?.[1] ?? null
}
