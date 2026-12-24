import {
    generateSingleRoundRobin,
    generateKnockoutFirstRound,
} from '../components/admin/TournamentGenerator/competitionEngine'
import { calculateStandings } from '../utils/calculateStandings'

export const sports = {
    football: {
        label: 'Football',
        unit: 'goals',
        period: 'Half',
        resource: 'Pitch',
        start: 'Kickoff',
        rank: calculateStandings,
    },
    basketball: {
        label: 'Basketball',
        unit: 'points',
        period: 'Quarter',
        resource: 'Court',
        start: 'Tip-off',
        rank: rankBasketball,
    },
}
export type Stage = 'League' | 'Groups' | 'Knockout'
export type Tie = 'difference' | 'scored' | 'wins'
export type Rules = {
    sport: keyof typeof sports
    stage: Stage
    periods: number
    minutes: number
    overtime: number
    reserve: number
    buffer: number
    rest: number
    win: number
    loss: number
    draw: number
    allowDraw: boolean
    detailed: boolean
    ties: Tie[]
}
export const basketball: Rules = {
    sport: 'basketball',
    stage: 'League',
    periods: 4,
    minutes: 10,
    overtime: 5,
    reserve: 10,
    buffer: 15,
    rest: 20,
    win: 2,
    loss: 1,
    draw: 0,
    allowDraw: false,
    detailed: false,
    ties: ['difference', 'scored'],
}
export const football: Rules = {
    ...basketball,
    sport: 'football',
    periods: 2,
    minutes: 45,
    overtime: 15,
    reserve: 0,
    win: 3,
    loss: 0,
    draw: 1,
    allowDraw: true,
    ties: ['difference', 'scored'],
}
function check(ok: unknown, message: string): asserts ok {
    if (!ok) throw Error(message)
}
const natural = (n: number) => Number.isSafeInteger(n) && n >= 0
export function validate(r: Rules) {
    check(
        [r.periods, r.minutes, r.overtime].every((n) => natural(n) && n > 0),
        'Enter positive whole numbers for periods and playing times.',
    )
    check(
        [r.reserve, r.buffer, r.rest, r.win, r.loss, r.draw].every(natural),
        'Allowances and table points must be non-negative integers.',
    )
    check(r.periods <= 12 && r.minutes <= 120 && r.overtime <= 60, 'Check period count and duration.')
    check(r.sport === 'basketball' || !r.detailed, 'Shot tracking requires basketball.')
}
export type Pair = [number, number]
export type Shot = { side: 0 | 1; player: string; period: number; value: 1 | 2 | 3 }
export type Score = { parts: Pair[]; shots: Shot[] }
export function shotTotals(shots: Shot[], count: number) {
    const parts: Pair[] = Array.from({ length: count }, () => [0, 0])
    for (const s of shots) {
        check(
            natural(s.period) &&
                s.period < count &&
                [0, 1].includes(s.side) &&
                [1, 2, 3].includes(s.value) &&
                s.player.trim(),
            'Invalid shot, period or player.',
        )
        parts[s.period][s.side] += s.value
    }
    return parts
}
export function statistics(shots: Shot[]) {
    const rows = new Map<
        string,
        { side: number; player: string; made: [number, number, number]; points: number }
    >()
    for (const s of shots) {
        const key = s.side + '-' + s.player
        const row = rows.get(key) ?? {
            side: s.side,
            player: s.player,
            made: [0, 0, 0] as [number, number, number],
            points: 0,
        }
        row.made[s.value - 1]++
        row.points += s.value
        rows.set(key, row)
    }
    return [...rows.values()].sort((a, b) => b.points - a.points)
}
export function total(parts: Pair[]) {
    return parts.reduce<Pair>((a, b) => [a[0] + b[0], a[1] + b[1]], [0, 0])
}
export function finalScore(r: Rules, score: Score): Pair {
    validate(r)
    const { parts, shots } = score
    check(parts.length >= r.periods, 'Complete all regulation periods.')
    const detailed = r.detailed ? shotTotals(shots, parts.length) : null
    check(detailed || !shots.length, 'Enable detailed scoring first.')
    const draws = r.allowDraw && r.stage !== 'Knockout'
    let sum: Pair = [0, 0]
    parts.forEach((p, i) => {
        check(p.length === 2 && p.every(natural), 'Complete each score with non-negative whole numbers.')
        if (detailed)
            check(
                p.every((n, j) => n === detailed[i][j]),
                'Shot totals do not match.',
            )
        if (i >= r.periods)
            check(!draws && sum[0] === sum[1], 'Overtime requires a tied score and a deciding game.')
        sum = total([sum, p])
        check(sum.every(natural), 'Score exceeds supported range.')
    })
    check(draws || sum[0] !== sum[1], 'Tied game. Add overtime before confirming.')
    return sum
}

export type Fixture = {
    id: string
    home: string
    away: string
    round: number
    group: string
    court: string
    start: number
    score?: Score
}
export function rankBasketball(r: Rules, teams: string[], games: Fixture[]) {
    const rows = teams.map((team) => ({
        team,
        played: 0,
        wins: 0,
        losses: 0,
        draws: 0,
        scored: 0,
        against: 0,
        difference: 0,
        points: 0,
        rank: 0,
    }))
    for (const g of games) {
        if (!g.score) continue
        const pair = finalScore(r, g.score)
        ;[g.home, g.away].forEach((team, i) => {
            const row = rows.find((x) => x.team === team)
            check(row, 'Unknown team in standings.')
            const diff = pair[i] - pair[1 - i]
            row.played++
            row.scored += pair[i]
            row.against += pair[1 - i]
            row.difference += diff
            if (diff > 0) row.wins++
            else if (diff < 0) row.losses++
            else row.draws++
            row.points += diff > 0 ? r.win : diff < 0 ? r.loss : r.draw
        })
    }
    const compare = (a: (typeof rows)[number], b: (typeof rows)[number]) => {
        for (const k of ['points' as const, ...r.ties]) if (a[k] !== b[k]) return b[k] - a[k]
        return 0
    }
    rows.sort(compare)
    rows.forEach(
        (row, i) => (row.rank = i && compare(row, rows[i - 1]) === 0 ? rows[i - 1].rank : i + 1),
    )
    return rows
}

// Shared scheduling contract. Times are elapsed minutes from the competition day start.
export function plan(r: Rules) {
    validate(r)
    const playing = r.periods * r.minutes
    const booking = playing + r.reserve + r.buffer
    return { playing, booking, rest: r.rest, resource: sports[r.sport].resource }
}
export function conflicts(r: Rules, games: Fixture[]) {
    const { booking, rest } = plan(r)
    const errors: string[] = []
    games.forEach((g, i) => {
        const extra = Math.max(0, ((g.score?.parts.length ?? 0) - r.periods) * r.overtime - r.reserve)
        for (const h of games.slice(i + 1)) {
            const gap = h.start - g.start
            if (g.court === h.court && gap < booking + extra)
                errors.push(g.court + ' overlaps at ' + h.id)
            if (r.stage === 'Knockout' && g.round > h.round)
                errors.push('A later round cannot start before its qualifier.')
            if (
                [h.home, h.away].some((t) => t === g.home || t === g.away) &&
                gap < booking + extra + rest
            )
                errors.push('Insufficient recovery before ' + h.id)
        }
    })
    return errors
}
export function recommend(r: Rules, games: Fixture[], courts: string[]) {
    const { booking, playing, rest, resource } = plan(r)
    const blocks = conflicts(
        r,
        [...games].sort((a, b) => a.start - b.start),
    )
    const peak = Math.max(0, ...games.map((g) => games.filter((h) => h.round === g.round).length))
    return {
        blocks,
        booking,
        advice: [
            'Book each ' +
                resource.toLowerCase() +
                ' for ' +
                booking +
                ' minutes. Allow ' +
                playing +
                ' for play, ' +
                r.reserve +
                ' for overtime and ' +
                r.buffer +
                ' for breaks and changeover.',
            peak > courts.length
                ? 'Stagger starts or add ' +
                  (peak - courts.length) +
                  ' more playing areas for parallel rounds.'
                : 'Keep ' + courts.length + ' playing areas available for this draw.',
            'Protect ' + rest + ' minutes of team recovery after each booking.',
            ...((!r.allowDraw || r.stage === 'Knockout') && r.reserve < r.overtime
                ? ['Reserve at least one overtime period.']
                : []),
            ...(r.stage === 'Knockout' ? ['Confirm all winners before advancing the bracket.'] : []),
        ],
    }
}
export function schedule(
    r: Rules,
    groups: Record<string, string[]>,
    courts: string[],
    start: number,
    round = 1,
) {
    const { booking, rest } = plan(r)
    check(
        courts.length && new Set(courts).size === courts.length && courts.every((c) => c.trim()),
        'Use distinct named playing areas.',
    )
    check(natural(start), 'Choose a start time.')
    const teams = Object.values(groups).flat()
    check(new Set(teams).size === teams.length, 'Duplicate team.')
    const pairs = Object.entries(groups)
        .flatMap(([group, ids]) => {
            check(ids.length >= 2, 'Each pool needs two teams.')
            const draw = r.stage === 'Knockout' ? generateKnockoutFirstRound(ids, false) : null
            check(!draw?.byeTeamIds.length, 'Pilot knockout requires a power of two teams.')
            return (draw?.fixtures ?? generateSingleRoundRobin(ids)).map((p) => ({ ...p, group }))
        })
        .sort((a, b) => a.roundNumber - b.roundNumber)
    const games: Fixture[] = []
    let next = start
    pairs.forEach((p, i) => {
        if (i && p.roundNumber !== pairs[i - 1].roundNumber) next = games[i - 1].start + booking + rest
        const same = games.filter((g) => g.start === next).length
        if (same === courts.length) next += booking
        games.push({
            id: 'R' + (round + p.roundNumber - 1) + '-' + (i + 1),
            round: round + p.roundNumber - 1,
            group: p.group,
            home: p.homeTeamId,
            away: p.awayTeamId,
            court: courts[same % courts.length],
            start: next,
        })
    })
    return games
}
export function advance(r: Rules, games: Fixture[], courts: string[]) {
    const round = Math.max(...games.map((g) => g.round))
    const last = games.filter((g) => g.round === round)
    check(r.stage === 'Knockout' && last.length > 1, 'No further round.')
    const winners = last.map((g) => {
        check(g.score, 'Confirm all results first.')
        const [a, b] = finalScore(r, g.score)
        return a > b ? g.home : g.away
    })
    const end = Math.max(
        ...last.map(
            (g) =>
                g.start +
                plan(r).booking +
                Math.max(0, (g.score!.parts.length - r.periods) * r.overtime - r.reserve),
        ),
    )
    return schedule(r, { Knockout: winners }, courts, end + r.rest, round + 1)
}
