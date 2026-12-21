export const adminLocationChange = 'thq-admin-location-change'
const navigationKeys = ['workspace', 'module', 'season', 'team', 'event', 'tab'] as const

export function readAdminLocation(search: string) {
    const params = new URLSearchParams(search)
    return { workspace: params.get('workspace'), module: params.get('module') }
}

export function allowedAdminModule<T extends string>(
    requested: string | null,
    matchingWorkspace: boolean,
    allowed: readonly T[],
    fallback: T,
): T {
    return matchingWorkspace ? allowed.find(module => module === requested) ?? fallback : fallback
}

export function updateAdminLocation(
    next: Partial<Record<typeof navigationKeys[number], string | null>>,
    options: { reset?: boolean; replace?: boolean } = {},
) {
    const url = new URL(window.location.href)
    if (options.reset) for (const name of navigationKeys) url.searchParams.delete(name)
    for (const [key, value] of Object.entries(next)) {
        if (value) url.searchParams.set(key, value)
        else url.searchParams.delete(key)
    }
    if (url.href === window.location.href) return
    window.history[options.replace ? 'replaceState' : 'pushState'](window.history.state, '', url)
    window.dispatchEvent(new Event(adminLocationChange))
}
