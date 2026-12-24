import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { AdminAppearance } from '../components/admin/AdminAppearance'
import {
    basketball,
    football,
    sports,
    plan,
    schedule,
    advance,
    recommend,
    finalScore,
    rankBasketball,
    statistics,
    shotTotals,
    total,
    type Rules,
    type Fixture,
    type Score,
    type Shot,
    type Tie,
} from './domain'
import '../styles/adminTournamentHQTheme.css'
import '../styles/adminAppearance.css'
import './local.css'

const teams = [
    'North Hawks',
    'West Lions',
    'East Bears',
    'City Vipers',
    'Hill Stars',
    'Park Jets',
    'Vale Storm',
    'South Kings',
]
const hours = (m: number) => (m >= 1440 ? 'Day ' + (Math.floor(m / 1440) + 1) + ' · ' : '') + clock(m)
function clock(m: number) {
    return [Math.floor(m / 60) % 24, m % 60].map((x) => String(x).padStart(2, '0')).join(':')
}
function time(s: string) {
    const [h, m] = s.split(':').map(Number)
    return h * 60 + m
}
const groups = (r: Rules): Record<string, string[]> =>
    r.stage === 'Groups'
        ? { 'Group A': teams.slice(0, 4), 'Group B': teams.slice(4) }
        : { [r.stage]: teams.slice(0, 4) }
const areas = (n: number) => Array.from({ length: n }, (_, i) => 'Court ' + String.fromCharCode(65 + i))
const sample = schedule(basketball, groups(basketball), areas(2), 540)
sample[0].score = {
    parts: [
        [18, 20],
        [21, 16],
        [17, 19],
        [22, 17],
    ],
    shots: [],
}
sample[1].score = {
    parts: [
        [16, 14],
        [17, 12],
        [15, 19],
        [16, 16],
    ],
    shots: [],
}
const pages = ['Dashboard', 'Fixtures', 'Match Centre', 'Standings', 'AI Director', 'Public', 'Create']
const fields = {
    periods: 'Periods',
    minutes: 'Minutes per period',
    overtime: 'Overtime minutes',
    reserve: 'Overtime reserve',
    buffer: 'Breaks & changeover',
    rest: 'Team recovery',
    win: 'Win points',
    loss: 'Loss points',
    draw: 'Draw points',
}
const ties: Record<string, Tie[]> = {
    'Difference, then points scored': ['difference', 'scored'],
    'Wins, then difference': ['wins', 'difference'],
    'Points scored, then wins': ['scored', 'wins'],
}
function Setup({ create }: { create: (name: string, r: Rules, c: string[], start: number) => void }) {
    const [r, set] = useState(basketball),
        [error, fail] = useState('')
    const ball = r.sport === 'basketball'
    return (
        <form
            onSubmit={(e) => {
                e.preventDefault()
                const data = new FormData(e.currentTarget)
                try {
                    create(
                        String(data.get('name')).trim(),
                        r,
                        areas(Number(data.get('count'))),
                        time(String(data.get('start'))),
                    )
                } catch (err) {
                    fail((err as Error).message)
                }
            }}
        >
            <h2>New competition</h2>
            <div className="grid">
                <label>
                    Sport
                    <select
                        value={r.sport}
                        onChange={(e) => set(e.target.value === 'football' ? football : basketball)}
                    >
                        {Object.entries(sports).map(([v, s]) => (
                            <option key={v} value={v}>
                                {s.label}
                            </option>
                        ))}
                    </select>
                </label>
                {ball && (
                    <>
                        <label>
                            Name
                            <input name="name" required defaultValue="Youth Cup" />
                        </label>
                        <label>
                            Stage
                            <select
                                value={r.stage}
                                onChange={(e) =>
                                    set({
                                        ...r,
                                        stage: e.target.value as Rules['stage'],
                                        allowDraw: e.target.value === 'Knockout' ? false : r.allowDraw,
                                    })
                                }
                            >
                                <option>League</option>
                                <option>Groups</option>
                                <option>Knockout</option>
                            </select>
                        </label>
                        <label>
                            Courts
                            <input
                                type="number"
                                name="count"
                                min="1"
                                max="4"
                                required
                                defaultValue="2"
                            />
                        </label>
                        <label>
                            First tip-off
                            <input type="time" name="start" required defaultValue="09:00" />
                        </label>
                        {(Object.keys(fields) as (keyof typeof fields)[]).map((k) => (
                            <label key={k}>
                                {fields[k]}
                                <input
                                    required
                                    type="number"
                                    min="0"
                                    value={Number.isNaN(r[k]) ? '' : r[k]}
                                    onChange={(e) => set({ ...r, [k]: e.target.valueAsNumber })}
                                />
                            </label>
                        ))}
                        <label>
                            Tie-break order
                            <select
                                value={
                                    Object.keys(ties).find((k) => ties[k].join() === r.ties.join()) ??
                                    'Difference, then points scored'
                                }
                                onChange={(e) => set({ ...r, ties: ties[e.target.value] })}
                            >
                                {Object.keys(ties).map((t) => (
                                    <option key={t}>{t}</option>
                                ))}
                            </select>
                        </label>
                        <label>
                            Scoring
                            <select
                                onChange={(e) => set({ ...r, detailed: e.target.value === 'Shots' })}
                            >
                                <option>Period totals</option>
                                <option>Shots</option>
                            </select>
                        </label>
                        {r.stage !== 'Knockout' && (
                            <label>
                                Draws
                                <select
                                    onChange={(e) => set({ ...r, allowDraw: e.target.value === 'Yes' })}
                                >
                                    <option>No</option>
                                    <option>Yes</option>
                                </select>
                            </label>
                        )}
                    </>
                )}
            </div>
            {ball ? (
                <>
                    <p>
                        This replaces the local demo with {r.stage === 'Groups' ? 8 : 4} sample teams.
                        Refresh to reset.
                    </p>
                    <button className="primary">Create schedule</button>
                </>
            ) : (
                <p>
                    Football · {r.periods} halves of {r.minutes} minutes · {r.win}/{r.draw}/{r.loss}{' '}
                    points. Use the existing football workflow for creation.
                </p>
            )}
            <p role="alert">{error}</p>
        </form>
    )
}
function Centre({ g, r, save }: { g: Fixture; r: Rules; save: (s: Score) => void }) {
    const [score, set] = useState<Score>(
        g.score ?? {
            parts: Array.from({ length: r.periods }, () => (r.detailed ? [0, 0] : [NaN, NaN])),
            shots: [],
        },
    )
    const [period, choose] = useState(0),
        [message, say] = useState('')
    const sides = [g.home, g.away]
    const names = score.parts.map((_, i) =>
        i < r.periods ? (r.periods === 4 ? 'Q' : 'P') + (i + 1) : 'OT' + (i - r.periods + 1),
    )
    const points = total(score.parts.map(([a, b]) => [a || 0, b || 0]))
    function shots(list: Shot[]) {
        set({ shots: list, parts: shotTotals(list, score.parts.length) })
        say('')
    }
    return (
        <article>
            <small>
                {g.court} · {hours(g.start)} · {g.id}
            </small>
            <div className="versus">
                {g.home}
                <strong>{points.join(' – ')}</strong>
                {g.away}
            </div>
            <div className="grid">
                {score.parts.map((part, i) => (
                    <div key={i}>
                        <b>{names[i]}</b>
                        {part.map((n, j) => (
                            <label key={j}>
                                {sides[j]}
                                <input
                                    type="number"
                                    min="0"
                                    readOnly={r.detailed}
                                    value={Number.isNaN(n) ? '' : n}
                                    onChange={(e) => {
                                        const parts = structuredClone(score.parts)
                                        parts[i][j] = e.target.valueAsNumber
                                        set({ ...score, parts })
                                        say('')
                                    }}
                                />
                            </label>
                        ))}
                    </div>
                ))}
            </div>
            {r.detailed && (
                <>
                    <h2>Shot log</h2>
                    {sides.map((team, j) => (
                        <p key={team}>
                            {team} · Made FT / 2 / 3 ·{' '}
                            {[1, 2, 3]
                                .map(
                                    (v) =>
                                        score.shots.filter((s) => s.side === j && s.value === v).length,
                                )
                                .join(' / ')}
                        </p>
                    ))}
                    <select
                        aria-label="Shot period"
                        value={period}
                        onChange={(e) => choose(+e.target.value)}
                    >
                        {names.map((n, i) => (
                            <option key={i} value={i}>
                                {n}
                            </option>
                        ))}
                    </select>
                    {sides.map((team, side) => (
                        <form
                            className="row"
                            key={team}
                            onSubmit={(e) => {
                                e.preventDefault()
                                const data = new FormData(e.currentTarget)
                                shots([
                                    ...score.shots,
                                    {
                                        side: side as 0 | 1,
                                        period,
                                        player: String(data.get('player')),
                                        value: Number(data.get('value')) as Shot['value'],
                                    },
                                ])
                            }}
                        >
                            <b>{team}</b>
                            <select name="player" aria-label={team + ' player'}>
                                {Array.from({ length: 10 }, (_, i) => (
                                    <option key={i}>Player {i + 1}</option>
                                ))}
                            </select>
                            <select aria-label={team + ' points'} name="value">
                                <option value="1">Free throw</option>
                                <option value="2">2 points</option>
                                <option value="3">3 points</option>
                            </select>
                            <button>Add shot</button>
                        </form>
                    ))}
                    <button
                        disabled={!score.shots.length}
                        onClick={() => shots(score.shots.slice(0, -1))}
                    >
                        Undo last shot
                    </button>
                    {statistics(score.shots).map((x) => (
                        <p key={x.side + x.player}>
                            {sides[x.side]} · {x.player} · {x.points} pts · FT / 2 / 3 made{' '}
                            {x.made.join(' / ')}
                        </p>
                    ))}
                </>
            )}
            <div className="row">
                <button
                    disabled={r.allowDraw}
                    onClick={() => {
                        choose(names.length)
                        set({ ...score, parts: [...score.parts, r.detailed ? [0, 0] : [NaN, NaN]] })
                        say('')
                    }}
                >
                    Add overtime
                </button>
                {names.length > r.periods && (
                    <button
                        onClick={() => {
                            choose(0)
                            say('')
                            set({
                                parts: score.parts.slice(0, -1),
                                shots: score.shots.filter((s) => s.period < names.length - 1),
                            })
                        }}
                    >
                        Remove last OT
                    </button>
                )}
                <button
                    className="primary"
                    onClick={() => {
                        try {
                            finalScore(r, score)
                            save(score)
                            say('Final saved locally.')
                        } catch (e) {
                            say((e as Error).message)
                        }
                    }}
                >
                    Confirm result
                </button>
            </div>
            <p role="status">{message}</p>
        </article>
    )
}
function App() {
    const [page, go] = useState(location.hash === '#public' ? 'Public' : 'Dashboard'),
        [name, title] = useState('Riverside Cup'),
        [r, rules] = useState(basketball)
    const [games, update] = useState(sample),
        [courts, allocate] = useState(areas(2)),
        [id, pick] = useState(sample[2].id),
        [error, fail] = useState('')
    const report = recommend(r, games, courts),
        done = games.filter((g) => g.score),
        next = games.filter((g) => !g.score).sort((a, b) => a.start - b.start)
    const knockout = r.stage === 'Knockout',
        latest = Math.max(...games.map((g) => g.round))
    const editable = games.filter((g) => !knockout || g.round === latest)
    const current = editable.find((g) => g.id === id) ?? editable[0]
    const publicView = page === 'Public',
        dashboard = page === 'Dashboard'
    const feature = done[done.length - 1] ?? next[0]
    function open(g: Fixture) {
        pick(g.id)
        go('Match Centre')
    }
    function change(g: Fixture, patch: Partial<Fixture>) {
        const revised = games.map((x) => (x.id === g.id ? { ...x, ...patch } : x))
        const issue = recommend(r, revised, courts).blocks[0]
        if (!patch.score && issue) {
            fail(issue)
            return
        }
        fail('')
        update(revised)
    }
    function standings() {
        if (knockout)
            return (
                <article>
                    <h2>Knockout bracket</h2>
                    {games.map((g) => (
                        <p key={g.id}>
                            R{g.round} · {g.home} {g.score ? total(g.score.parts).join(' – ') : 'v'}{' '}
                            {g.away}
                        </p>
                    ))}
                </article>
            )
        return Object.entries(groups(r)).map(([group, list]) => (
            <article key={group}>
                <h2>{r.stage === 'League' ? 'Standings' : group}</h2>
                <div className="scroll">
                    <table>
                        <thead>
                            <tr>
                                {[
                                    '#',
                                    'Team',
                                    'P',
                                    'W',
                                    ...(r.allowDraw ? ['D'] : []),
                                    'L',
                                    'PF',
                                    'PA',
                                    '+/−',
                                    'Pts',
                                ].map((x) => (
                                    <th key={x}>{x}</th>
                                ))}
                            </tr>
                        </thead>
                        <tbody>
                            {rankBasketball(
                                r,
                                list,
                                games.filter((g) => g.group === group),
                            ).map((t) => (
                                <tr key={t.team}>
                                    <td>{t.rank}</td>
                                    <td>{t.team}</td>
                                    <td>{t.played}</td>
                                    <td>{t.wins}</td>
                                    {r.allowDraw && <td>{t.draws}</td>}
                                    <td>{t.losses}</td>
                                    <td>{t.scored}</td>
                                    <td>{t.against}</td>
                                    <td>{t.difference}</td>
                                    <td>{t.points}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
                <p>
                    Win {r.win} · Loss {r.loss}
                    {r.allowDraw ? ' · Draw ' + r.draw : ''} · Ties by {r.ties.join(', ')}
                </p>
            </article>
        ))
    }
    function fixture(g: Fixture) {
        return (
            <div key={g.id} className="row">
                <div>
                    <small>
                        {g.group} · R{g.round} · {hours(g.start)} · {g.court}
                    </small>
                    <div>
                        <b>
                            {g.home} {g.score ? total(g.score.parts).join(' – ') : 'v'} {g.away}
                        </b>
                    </div>
                </div>
                {!publicView && editable.includes(g) && (
                    <>
                        {page === 'Fixtures' && !g.score && (
                            <form
                                className="row"
                                onSubmit={(e) => {
                                    e.preventDefault()
                                    const data = new FormData(e.currentTarget)
                                    change(g, {
                                        court: String(data.get('court')),
                                        start:
                                            1440 * Math.floor(g.start / 1440) +
                                            time(String(data.get('time'))),
                                    })
                                }}
                            >
                                <input
                                    aria-label="Start time"
                                    required
                                    name="time"
                                    type="time"
                                    defaultValue={clock(g.start)}
                                />
                                <select aria-label="Court" name="court" defaultValue={g.court}>
                                    {courts.map((c) => (
                                        <option key={c}>{c}</option>
                                    ))}
                                </select>
                                <button>Apply</button>
                            </form>
                        )}
                        <button onClick={() => open(g)}>{g.score ? 'Review' : 'Enter result'}</button>
                    </>
                )}
            </div>
        )
    }
    return (
        <div id="admin" className="pilot">
            <header>
                <img src="/assets/tournamenthq-logo.png" alt="TournamentHQ" />
                <small>Local demo</small>
                <AdminAppearance userId="synthetic-sport-preview" />
            </header>
            <main>
                <small>
                    Basketball / {r.stage} · {r.periods} × {r.minutes} min
                </small>
                <h1>{name}</h1>
                <nav>
                    {publicView ? (
                        <button
                            onClick={() => {
                                history.replaceState(null, '', location.pathname)
                                go('Dashboard')
                            }}
                        >
                            Return to demo
                        </button>
                    ) : (
                        pages.map((x) => (
                            <button
                                key={x}
                                aria-pressed={page === x}
                                onClick={() => {
                                    if (x === 'Public') history.replaceState(null, '', '#public')
                                    go(x)
                                    fail('')
                                }}
                            >
                                {x}
                            </button>
                        ))
                    )}
                </nav>
                {page === 'Create' && (
                    <article>
                        <Setup
                            create={(n, config, c, start) => {
                                if (!n) throw Error('Enter a name.')
                                const draw = schedule(config, groups(config), c, start)
                                title(n)
                                rules(config)
                                allocate(c)
                                update(draw)
                                pick(draw[0].id)
                                go('Dashboard')
                            }}
                        />
                    </article>
                )}
                {page === 'Fixtures' && (
                    <article>
                        <h2>Schedule · {plan(r).booking} min slots</h2>
                        <p role="alert">{error || report.blocks.join(' · ')}</p>
                        {games.map(fixture)}
                        {knockout && !next.length && editable.length > 1 && (
                            <button
                                className="primary"
                                onClick={() => update([...games, ...advance(r, games, courts)])}
                            >
                                Draw next round
                            </button>
                        )}
                    </article>
                )}
                {page === 'Match Centre' && (
                    <>
                        <select
                            aria-label="Match"
                            value={current.id}
                            onChange={(e) => pick(e.target.value)}
                        >
                            {editable.map((g) => (
                                <option key={g.id} value={g.id}>
                                    {g.home} v {g.away} · {g.id}
                                </option>
                            ))}
                        </select>
                        <Centre
                            key={current.id}
                            r={r}
                            g={
                                current.score
                                    ? { ...current, score: structuredClone(current.score) }
                                    : current
                            }
                            save={(score) => change(current, { score: structuredClone(score) })}
                        />
                    </>
                )}
                {page === 'Standings' && standings()}
                {page === 'AI Director' && (
                    <article>
                        <small>Local rules analysis</small>
                        <h2>AI Tournament Director</h2>
                        {[...report.blocks, ...report.advice].map((t) => (
                            <p key={t}>{t}</p>
                        ))}
                        <button onClick={() => go('Fixtures')}>Review schedule</button>
                    </article>
                )}
                {(dashboard || publicView) && (
                    <>
                        <div className="metrics">
                            {[
                                [Object.values(groups(r)).flat().length, 'Teams'],
                                [courts.length, 'Courts'],
                                [done.length + '/' + games.length, 'Completed'],
                                [
                                    done.reduce(
                                        (s, g) => s + total(g.score!.parts).reduce((a, b) => a + b),
                                        0,
                                    ),
                                    'Points',
                                ],
                            ].map(([n, k]) => (
                                <div key={k}>
                                    <strong>{n}</strong>
                                    <small>{k}</small>
                                </div>
                            ))}
                        </div>
                        <div className="layout">
                            <div>
                                <article className="feature">
                                    <small>
                                        {feature.score ? 'Final' : 'Next game'} · {feature.court} ·{' '}
                                        {hours(feature.start)}
                                    </small>
                                    <div className="versus">
                                        {feature.home}
                                        <strong>
                                            {feature.score
                                                ? total(feature.score.parts).join(' – ')
                                                : 'v'}
                                        </strong>
                                        {feature.away}
                                    </div>
                                    {feature.score && (
                                        <div className="splits">
                                            {feature.score.parts.map((p, i) => (
                                                <div key={i}>
                                                    <small>
                                                        {i >= r.periods
                                                            ? 'OT' + (i - r.periods + 1)
                                                            : (r.periods === 4 ? 'Q' : 'P') + (i + 1)}
                                                    </small>
                                                    <b>{p.join(' – ')}</b>
                                                </div>
                                            ))}
                                        </div>
                                    )}
                                </article>
                                {standings()}
                            </div>
                            <div>
                                <article>
                                    <h2>{next.length ? 'Up next' : 'Results'}</h2>
                                    {(next.length ? next : done)
                                        .slice(0, publicView ? undefined : 3)
                                        .map(fixture)}
                                </article>
                                {publicView && next.length > 0 && done.length > 0 && (
                                    <article>
                                        <h2>Results</h2>
                                        {done.map(fixture)}
                                    </article>
                                )}
                                {dashboard && (
                                    <article>
                                        <h2>AI Tournament Director</h2>
                                        <p>{report.blocks[0] ?? report.advice[0]}</p>
                                        <button onClick={() => go('AI Director')}>View advice →</button>
                                    </article>
                                )}
                            </div>
                        </div>
                    </>
                )}
                <footer>Synthetic competition · Session only · Refresh to reset</footer>
            </main>
        </div>
    )
}
createRoot(document.getElementById('root')!).render(<App />)
