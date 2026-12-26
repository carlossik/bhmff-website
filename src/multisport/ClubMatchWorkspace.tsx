import { useEffect, useState } from 'react'
import { CompetitionProvider, useCompetition } from '../contexts/CompetitionContext'
import { supabase } from '../lib/supabaseClient'
import CompetitionManager from '../components/admin/Competitions/CompetitionManager'
import { CompetitionTeamsManager } from '../components/admin/CompetitionTeams/CompetitionTeamsManager'
import { VenuesManager } from '../components/admin/Venues/VenuesManager'
import type { ReactNode } from 'react'
import { Contest } from './App'

type Access = { manager: true } | { manager: false; competition: string }

function BasketballManager() {
    const [page, setPage] = useState('Competitions')
    const { currentCompetition } = useCompetition()
    const selected = currentCompetition?.sport?.slug === 'basketball' ? currentCompetition : null
    return (
        <>
            <nav aria-label="Basketball setup" className="mb-4 flex flex-wrap gap-2">
                {['Competitions', 'Competition Teams', 'Venues', 'Basketball dashboard'].map((item) => (
                    <button
                        key={item}
                        disabled={!selected && item !== 'Competitions'}
                        aria-pressed={page === item}
                        className="rounded-lg border px-3 py-2 disabled:opacity-50"
                        onClick={() => setPage(item)}
                    >
                        {item}
                    </button>
                ))}
            </nav>
            {selected && <p className="mb-4">Selected competition · {selected.name}</p>}
            {page === 'Competitions' && <CompetitionManager basketballOnly />}
            {selected && page === 'Competition Teams' && <CompetitionTeamsManager />}
            {selected && page === 'Venues' && <VenuesManager />}
            {selected && page === 'Basketball dashboard' && (
                <Contest key={selected.id} id={selected.id} tab="Dashboard" />
            )}
        </>
    )
}

// A dedicated selection context prevents a pilot draw from replacing a football selection.
export function ClubMatchWorkspace({ org, children }: { org: string; children: ReactNode }) {
    const [access, setAccess] = useState<Access | null>(null)
    const [basketball, open] = useState(false)
    useEffect(() => {
        let live = true
        async function refresh() {
            const { data, error } = await supabase.rpc('basketball_pilot_access', { org })
            if (live) {
                setAccess(error ? null : data)
                if (error || !data) open(false)
            }
        }
        void refresh()
        window.addEventListener('focus', refresh)
        const timer = window.setInterval(refresh, 60000)
        return () => {
            live = false
            window.removeEventListener('focus', refresh)
            window.clearInterval(timer)
        }
    }, [org])
    return (
        <>
            {access && (
                <div className="mb-4 flex flex-wrap gap-3">
                    <button
                        aria-pressed={!basketball}
                        className="rounded-lg border px-4 py-2"
                        onClick={() => open(false)}
                    >
                        Football
                    </button>
                    <button
                        aria-pressed={basketball}
                        className="rounded-lg border px-4 py-2"
                        onClick={() => open(true)}
                    >
                        Basketball pilot
                    </button>
                </div>
            )}
            {basketball && access ? (
                access.manager ? (
                    <CompetitionProvider>
                        <BasketballManager />
                    </CompetitionProvider>
                ) : (
                    <Contest key={access.competition} id={access.competition} tab="Match Centre" />
                )
            ) : (
                children
            )}
        </>
    )
}
