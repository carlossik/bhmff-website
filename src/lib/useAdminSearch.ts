import { useSyncExternalStore } from 'react'
import { adminLocationChange } from './adminNavigation'

function subscribe(callback: () => void) {
    window.addEventListener('popstate', callback)
    window.addEventListener(adminLocationChange, callback)
    return () => {
        window.removeEventListener('popstate', callback)
        window.removeEventListener(adminLocationChange, callback)
    }
}

export function useAdminSearch() {
    return useSyncExternalStore(subscribe, () => window.location.search, () => '')
}
