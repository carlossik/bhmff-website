import { useEffect, useId, useRef, useState } from 'react'

const modes = [
    ['classic', 'TournamentHQ Classic'],
    ['light', 'Light mode'],
    ['dark', 'Dark mode'],
    ['contrast', 'High contrast'],
    ['system', 'System default'],
] as const
type Appearance = (typeof modes)[number][0]

function readAppearance(userId: string): Appearance {
    try {
        const value = localStorage.getItem('thq.admin.appearance.' + userId)
        return modes.find(([mode]) => mode === value)?.[0] ?? 'classic'
    } catch {
        return 'classic'
    }
}

export function AdminAppearance({ userId }: { userId: string }) {
    const [appearance, setAppearance] = useState(() => readAppearance(userId))
    const root = useRef<HTMLDetailsElement>(null)
    const field = useId()

    useEffect(() => {
        const workspace = root.current?.closest<HTMLElement>('#admin')
        if (!workspace) return
        const scheme = matchMedia('(prefers-color-scheme: dark)')
        const forced = matchMedia('(forced-colors: active)')
        function apply() {
            if (!workspace) return
            workspace.dataset.thqAppearance = forced.matches ? 'contrast'
                : appearance === 'system' ? (scheme.matches ? 'dark' : 'light') : appearance
        }
        apply()
        scheme.addEventListener('change', apply)
        forced.addEventListener('change', apply)
        return () => {
            scheme.removeEventListener('change', apply)
            forced.removeEventListener('change', apply)
            delete workspace.dataset.thqAppearance
        }
    }, [appearance])

    useEffect(() => {
        function dismissOutside(event: Event) {
            const menu = root.current
            if (menu?.open && !event.composedPath().includes(menu)) menu.open = false
        }
        document.addEventListener('pointerdown', dismissOutside, true)
        document.addEventListener('focusin', dismissOutside, true)
        return () => {
            document.removeEventListener('pointerdown', dismissOutside, true)
            document.removeEventListener('focusin', dismissOutside, true)
        }
    }, [])

    function close() {
        if (!root.current) return
        root.current.open = false
        root.current.querySelector('summary')?.focus()
    }

    function choose(next: Appearance) {
        setAppearance(next)
        try { localStorage.setItem('thq.admin.appearance.' + userId, next) } catch { /* Applies for this session. */ }
    }

    return <details ref={root} className="thq-appearance" onKeyDown={event => {
        if (event.key !== 'Escape' || !root.current?.open) return
        close()
        event.stopPropagation()
    }}>
        <summary>Appearance</summary>
        <fieldset>
            <legend>Choose an appearance</legend>
            {modes.map(([value, label]) => <label key={value}>
                <input type="radio" name={field} checked={appearance === value} onChange={() => choose(value)}
                    onClick={close}
                    onKeyDown={event => {
                        if (event.key === 'Enter') {
                            event.preventDefault()
                            event.currentTarget.click()
                        }
                    }} />
                {label}
            </label>)}
        </fieldset>
    </details>
}
