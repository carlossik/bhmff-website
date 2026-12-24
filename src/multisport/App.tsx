import { useState, useEffect } from 'react'
import { supabase } from '../lib/supabaseClient'
import { TeamBrandMark } from '../components/common/TeamBrandMark'
import { tournamentGeneratorService as generator } from '../components/admin/TournamentGenerator/tournamentGeneratorService'
import { TournamentAnalysisService } from '../services/tournamentAnalysisService'
import {
    basketball,
    plan,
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
import './local.css'

const hours = (m: number) => (m >= 1440 ? 'Day ' + (Math.floor(m / 1440) + 1) + ' · ' : '') + clock(m)
function clock(m: number) {
    return [Math.floor(m / 60) % 24, m % 60].map((x) => String(x).padStart(2, '0')).join(':')
}
function time(s: string) {
    const [h, m] = s.split(':').map(Number)
    return h * 60 + m
}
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
function Centre({
    g,
    r,
    save,
    teams,
}: {
    g: Fixture
    r: Rules
    teams: Team[]
    save: (s: Score) => Promise<void>
}) {
    const [score, set] = useState<Score>(
        (g.score ? structuredClone(g.score) : null) ?? {
            parts: Array.from({ length: r.periods }, () => (r.detailed ? [0, 0] : [NaN, NaN])),
            shots: [],
        },
    )
    const [period, choose] = useState(0),
        [message, say] = useState('')
    const pair = [g.home, g.away].map((id) => teams.find((t) => t.id === id)!)
    const sides = pair.map((t) => t.name)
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
                {g.court} · {hours(g.start)} · Round {g.round}
            </small>
            <div className="versus">
                {sides[0]}
                <strong>{points.join(' – ')}</strong>
                {sides[1]}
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
                    {pair.some((t) => !t.members?.length) && (
                        <p role="alert">
                            No eligible roster for one or both teams. Check the competition season,
                            registrations and eligibility permissions.
                        </p>
                    )}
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
                            <select required name="player" aria-label={team + ' player'}>
                                {pair[side].members?.map((m) => (
                                    <option key={m.id} value={m.id}>
                                        #{m.number ?? m.id.slice(0, 6)}
                                    </option>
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
                            {sides[x.side]} ·{' '}
                            {pair[x.side].members?.find((m) => m.id === x.player)?.number ??
                                'Registered member'}{' '}
                            · {x.points} pts · FT / 2 / 3 made {x.made.join(' / ')}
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
                    onClick={async () => {
                        try {
                            finalScore(r, score)
                            await save(score)
                            say('Confirmed')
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

type Team = {
    id: string
    name: string
    override: string | null
    crest: string | null
    clubName: string
    members?: { id: string; number: number | null }[]
}
type Game = Fixture & { editable: boolean; version: number; published: boolean }
type Board = {
    name: string
    date: string
    format: string
    revisionNo: number
    drawToken: string
    revision: string
    rules: Rules
    count: number
    manager: boolean
    teams: Team[]
    games: Game[]
    venues: { id: string; name: string }[]
}
type Command = (op: string, payload: object) => Promise<void>
function pools(r: Rules, ids: string[]): Record<string, string[]> {
    const mid = Math.ceil(ids.length / 2)
    return r.stage === 'Groups'
        ? { 'Group A': ids.slice(0, mid), 'Group B': ids.slice(mid) }
        : { [r.stage]: ids }
}
const areas = (n: number) => Array.from({ length: n }, (_, i) => 'Court ' + (i + 1))
const serial = (games: Fixture[]) => games.map((g) => ({ ...g, court: Number(g.court.split(' ')[1]) }))
function Setup({ data, send }: { data: Board; send: Command }) {
    const stage =
        data.format === 'KNOCKOUT'
            ? 'Knockout'
            : data.format === 'GROUP_AND_KNOCKOUT'
              ? 'Groups'
              : 'League'
    const [r, set] = useState<Rules>(data.rules ?? { ...basketball, stage }),
        [error, fail] = useState('')
    if (!['KNOCKOUT', 'GROUP_AND_KNOCKOUT', 'ROUND_ROBIN', 'LEAGUE'].includes(data.format))
        return <p>Choose a league, round robin, groups or knockout in Competitions.</p>
    return (
        <article>
            <h2>Approve rules · {stage}</h2>
            <p>
                Select registered or confirmed entrants from Competition Teams and add a venue before
                generating. Times are UTC. Rules freeze at the first confirmed score. Revising earlier
                returns fixtures to draft.
            </p>
            <form
                onSubmit={async (e) => {
                    e.preventDefault()
                    const f = new FormData(e.currentTarget),
                        entries = f.getAll('entry').map(String),
                        count = Number(f.get('count'))
                    try {
                        if (data.revision) {
                            await send('revise', { rules: r })
                            return
                        }
                        const games = generator.scheduleContest(
                            r,
                            pools(r, entries),
                            areas(count),
                            time(String(f.get('start'))),
                        )
                        await send('generate', {
                            rules: r,
                            entries,
                            count,
                            venue: f.get('venue'),
                            games: serial(games),
                        })
                    } catch (e) {
                        fail((e as Error).message)
                    }
                }}
            >
                {!data.revision && (
                    <>
                        <div className="grid">
                            {data.teams?.map((t) => (
                                <label key={t.id}>
                                    <input type="checkbox" name="entry" value={t.id} defaultChecked />
                                    {t.name}
                                </label>
                            ))}
                        </div>
                        <div className="grid">
                            <label>
                                Venue
                                <select required name="venue">
                                    {data.venues?.map((v) => (
                                        <option key={v.id} value={v.id}>
                                            {v.name}
                                        </option>
                                    ))}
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
                        </div>
                    </>
                )}
                <div className="grid">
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
                            value={r.detailed ? 'Shots' : 'Period totals'}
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
                                value={r.allowDraw ? 'Yes' : 'No'}
                                onChange={(e) => set({ ...r, allowDraw: e.target.value === 'Yes' })}
                            >
                                <option>No</option>
                                <option>Yes</option>
                            </select>
                        </label>
                    )}
                </div>
                <p role="alert">{error}</p>
                <button className="primary">
                    {data.revision ? 'Approve revised rules' : 'Approve and generate'}
                </button>
            </form>
        </article>
    )
}
export function Contest({ id, tab }: { id: string; tab: string }) {
    const spectator = tab === 'Public'
    const [data, load] = useState<Board>(),
        [error, fail] = useState(''),
        [busy, wait] = useState(false),
        [notice, notify] = useState('')
    const [selected, pick] = useState(''),
        [view, go] = useState(
            tab === 'Results'
                ? 'Match Centre'
                : tab === 'Auto Fixture Generator'
                  ? 'Fixtures'
                  : tab === 'Goals'
                    ? 'Standings'
                    : tab,
        )
    useEffect(() => {
        let live = true
        supabase
            .rpc('contest_workspace', { cid: id, op: spectator ? 'public' : 'read' })
            .then(({ data, error }) => {
                if (live) {
                    if (error) fail(error.message)
                    else load(data)
                }
            })
        return () => {
            live = false
        }
    }, [id, spectator])
    async function send(op: string, payload: object) {
        wait(true)
        fail('')
        notify('')
        try {
            const response = await supabase.rpc('contest_workspace', {
                cid: id,
                op,
                payload: { ...payload, revision: data?.revision, drawToken: data?.drawToken },
            })
            if (response.error) throw Error(response.error.message)
            load(response.data)
            notify(op === 'score' ? 'Result confirmed · Awaiting publication' : 'Saved · ' + op)
        } catch (e) {
            fail((e as Error).message)
            throw e
        } finally {
            wait(false)
        }
    }
    if (!data) return <p role="status">{error || 'Loading competition…'}</p>
    const { teams = [], manager, rules: r } = data
    const list = teams ?? [],
        games = data.games ?? [],
        courts = areas(data.count)
    const label = (id: string) => list.find((t) => t.id === id)?.name ?? 'Team'
    const mark = (id: string) => {
        const t = list.find((t) => t.id === id)
        return t ? <TeamBrandMark {...t} className="mark" /> : null
    }
    const latest = Math.max(...games.map((g) => g.round))
    const editable = games.filter((g) => g.editable && (r.stage !== 'Knockout' || g.round === latest))
    const current = editable.find((g) => g.id === selected) ?? editable[0]
    const done = games.filter((g) => g.score)
    const next = games.filter((g) => !g.score).sort((a, b) => a.start - b.start)
    const focus = done[done.length - 1] ?? next[0]
    const byes = list
        .filter((t) => !games.some((g) => g.home === t.id || g.away === t.id))
        .map((t) => t.id)
    const report = r && TournamentAnalysisService.analyseContest(r, games, courts)
    function standings() {
        if (!r || !focus || (!manager && !spectator)) return null
        if (r.stage === 'Knockout')
            return (
                <article>
                    <h2>Knockout</h2>
                    {byes.length > 0 && <p>Byes · {byes.map(label).join(', ')}</p>}
                    {games.map((g) => (
                        <p key={g.id}>
                            Round {g.round} · {label(g.home)}{' '}
                            {g.score ? total(g.score.parts).join(' – ') : 'v'} {label(g.away)}
                        </p>
                    ))}
                </article>
            )
        return Object.entries(
            pools(
                r,
                list.map((t) => t.id),
            ),
        ).map(([group, ids]) => (
            <article key={group}>
                <h2>{group} standings</h2>
                <div className="scroll">
                    <table>
                        <thead>
                            <tr>
                                {['#', 'Team', 'P', 'W', 'D', 'L', 'PF', 'PA', '±', 'Pts'].map((k) => (
                                    <th key={k}>{k}</th>
                                ))}
                            </tr>
                        </thead>
                        <tbody>
                            {rankBasketball(
                                { ...r, detailed: false },
                                ids,
                                games
                                    .filter((g) => g.group === group)
                                    .map((g) => ({
                                        ...g,
                                        score: g.score ? { ...g.score, shots: [] } : undefined,
                                    })),
                            ).map((t) => (
                                <tr key={t.team}>
                                    <td>{t.rank}</td>
                                    <td>
                                        {mark(t.team)}
                                        {label(t.team)}
                                    </td>
                                    <td>{t.played}</td>
                                    <td>{t.wins}</td>
                                    <td>{t.draws}</td>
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
                    Win {r.win} · Loss {r.loss} · Ties by {r.ties.join(', ')}
                </p>
            </article>
        ))
    }
    function fixture(g: Game) {
        return (
            <div className="row" key={g.id}>
                <div>
                    <small>
                        R{g.round} · {hours(g.start)} · {g.court}
                        {!spectator && !g.published ? ' · Draft' : ''}
                    </small>
                    <b>
                        {label(g.home)} {g.score ? total(g.score.parts).join(' – ') : 'v'}{' '}
                        {label(g.away)}
                    </b>
                </div>
                {manager && !g.score && view === 'Fixtures' && (
                    <form
                        className="row"
                        onSubmit={(e) => {
                            e.preventDefault()
                            const f = new FormData(e.currentTarget)
                            void send('move', {
                                games: [
                                    {
                                        id: g.id,
                                        start:
                                            Math.floor(g.start / 1440) * 1440 +
                                            time(String(f.get('time'))),
                                        court: Number(f.get('area')),
                                    },
                                ],
                            }).catch(() => {})
                        }}
                    >
                        <input
                            aria-label="Start"
                            type="time"
                            required
                            name="time"
                            defaultValue={clock(g.start)}
                        />
                        <select
                            name="area"
                            aria-label="Court"
                            defaultValue={courts.indexOf(g.court) + 1}
                        >
                            {courts.map((c, i) => (
                                <option key={c} value={i + 1}>
                                    {c}
                                </option>
                            ))}
                        </select>
                        <button>Move</button>
                    </form>
                )}
                {editable.includes(g) && (
                    <button
                        onClick={() => {
                            pick(g.id)
                            go('Match Centre')
                        }}
                    >
                        {g.score ? 'Correct' : 'Enter score'}
                    </button>
                )}
            </div>
        )
    }
    const advice = report && (
        <article>
            <h2>AI Tournament Director</h2>
            <small>Deterministic rules analysis</small>
            {[...report.blocks, ...report.advice].map((t) => (
                <p key={t}>{t}</p>
            ))}
        </article>
    )
    return (
        <div className={'pilot' + (spectator ? ' publicBoard' : '')}>
            <main>
                <small>
                    Basketball · {data.date} UTC {r && ' · ' + r.periods + ' × ' + r.minutes + ' min'}
                </small>
                <h1>{data.name}</h1>
                <p role="status">{error || notice}</p>
                <fieldset disabled={busy} style={{ border: 0, padding: 0, margin: 0 }}>
                    {!r ? (
                        <Setup data={data} send={send} />
                    ) : (
                        <>
                            {!spectator && (
                                <nav>
                                    {(manager
                                        ? [
                                              'Dashboard',
                                              'Fixtures',
                                              'Match Centre',
                                              'Standings',
                                              'AI Tournament Director',
                                          ]
                                        : ['Fixtures', 'Match Centre']
                                    ).map((k) => (
                                        <button key={k} aria-pressed={view === k} onClick={() => go(k)}>
                                            {k}
                                        </button>
                                    ))}
                                    {manager && (
                                        <button
                                            onClick={() =>
                                                window.confirm(
                                                    'Activate and publish this competition, its fixtures and all confirmed scores?',
                                                ) && void send('publish', {}).catch(() => {})
                                            }
                                        >
                                            Publish competition & results
                                        </button>
                                    )}
                                </nav>
                            )}
                            {!focus ? (
                                <p>No published fixtures yet.</p>
                            ) : (
                                <>
                                    {view === 'Match Centre' &&
                                        (current ? (
                                            <>
                                                <select
                                                    aria-label="Match"
                                                    value={current.id}
                                                    onChange={(e) => pick(e.target.value)}
                                                >
                                                    {editable.map((g) => (
                                                        <option key={g.id} value={g.id}>
                                                            {label(g.home)} v {label(g.away)}
                                                        </option>
                                                    ))}
                                                </select>
                                                <Centre
                                                    key={current.id + current.version}
                                                    teams={list}
                                                    g={current}
                                                    r={r}
                                                    save={(score) =>
                                                        send('score', {
                                                            score,
                                                            id: current.id,
                                                            version: current.version,
                                                        })
                                                    }
                                                />
                                            </>
                                        ) : (
                                            <p>No editable matches.</p>
                                        ))}
                                    {view === 'Fixtures' && manager && !done.length && (
                                        <details>
                                            <summary>Review rules · Revision {data.revisionNo}</summary>
                                            <Setup key={data.revision} data={data} send={send} />
                                        </details>
                                    )}
                                    {view === 'Fixtures' && (
                                        <article>
                                            <h2>Schedule · {plan(r).booking} min slots</h2>
                                            {games.map(fixture)}
                                            {manager &&
                                                r.stage === 'Knockout' &&
                                                !next.length &&
                                                editable.length + byes.length > 1 && (
                                                    <button
                                                        onClick={() =>
                                                            void send('advance', {
                                                                games: serial(
                                                                    generator.advanceContest(
                                                                        r,
                                                                        games,
                                                                        courts,
                                                                        byes,
                                                                    ),
                                                                ),
                                                            }).catch(() => {})
                                                        }
                                                    >
                                                        Draw next round
                                                    </button>
                                                )}
                                        </article>
                                    )}
                                    {view === 'AI Tournament Director' && advice}
                                    {view === 'Standings' && standings()}
                                    {(view === 'Dashboard' || spectator) && (
                                        <>
                                            <div className="metrics">
                                                {[
                                                    [list.length, 'Teams'],
                                                    [courts.length, 'Courts'],
                                                    [done.length + '/' + games.length, 'Completed'],
                                                    [report.booking + 'm', 'Booking'],
                                                ].map(([v, k]) => (
                                                    <div key={k}>
                                                        <strong>{v}</strong>
                                                        <small>{k}</small>
                                                    </div>
                                                ))}
                                            </div>
                                            <div className="layout">
                                                <div>
                                                    <article className="feature">
                                                        <small>
                                                            {focus.score ? 'Final' : 'Next game'} ·{' '}
                                                            {focus.court} · {hours(focus.start)}
                                                        </small>
                                                        <div className="versus">
                                                            {label(focus.home)}
                                                            <strong>
                                                                {focus.score
                                                                    ? total(focus.score.parts).join(
                                                                          ' – ',
                                                                      )
                                                                    : 'v'}
                                                            </strong>
                                                            {label(focus.away)}
                                                        </div>
                                                        {focus.score && (
                                                            <div className="splits">
                                                                {focus.score.parts.map((p, i) => (
                                                                    <div key={i}>
                                                                        <small>
                                                                            {i >= r.periods
                                                                                ? 'OT' +
                                                                                  (i - r.periods + 1)
                                                                                : (r.periods === 4
                                                                                      ? 'Q'
                                                                                      : 'P') +
                                                                                  (i + 1)}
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
                                                        <h2>Fixtures & results</h2>
                                                        {[...next, ...done].map(fixture)}
                                                    </article>
                                                    {!spectator && advice}
                                                </div>
                                            </div>
                                        </>
                                    )}
                                </>
                            )}
                        </>
                    )}
                </fieldset>
            </main>
        </div>
    )
}
