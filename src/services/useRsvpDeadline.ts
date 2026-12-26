import { useEffect, useState } from 'react'

// Keep open invitations in sync with the database deadline even across long sessions.
export function useRsvpDeadline(deadline: number, timezone?: string) {
    const [, refresh] = useState(0)
    useEffect(() => {
        if (!Number.isFinite(deadline)) return
        let timer: number
        const schedule = () => {
            const remaining = deadline - Date.now()
            if (remaining <= 0) refresh(n => n + 1)
            else timer = window.setTimeout(schedule, Math.min(remaining, 86400000))
        }
        schedule()
        return () => window.clearTimeout(timer)
    }, [deadline])
    const valid = Number.isFinite(deadline)
    return {
        closed: !valid || deadline <= Date.now(),
        label: valid ? new Intl.DateTimeFormat('en-GB', {
            timeZone: timezone, dateStyle: 'medium', timeStyle: 'short'
        }).format(deadline) + (timezone ? ' (' + timezone + ')' : '') : ''
    }
}
