const test = require('node:test')
const assert = require('node:assert/strict')
const ts = require('typescript')
const fs = require('node:fs')
require.extensions['.ts'] = (mod, file) =>
    mod._compile(
        ts.transpileModule(fs.readFileSync(file, 'utf8'), {
            compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
        }).outputText,
        file,
    )
const {
    basketball: r,
    football,
    sports,
    plan,
    finalScore,
    statistics,
    shotTotals,
    advance,
    schedule,
    rankBasketball,
    recommend,
} = require('../src/multisport/domain.ts')
const score = (...parts) => ({ parts, shots: [] })
const short = { ...r, periods: 2, minutes: 6 }
const teams = ['A', 'B', 'C', 'D'],
    courts = ['East', 'West']
test('football uses original standings including draw points and difference', () => {
    const rows = sports.football.rank(
        teams.map((id) => ({ id, name: id, manager: '', logoUrl: '' })),
        [
            { homeTeamId: 'A', awayTeamId: 'B', homeScore: 3, awayScore: 1 },
            { homeTeamId: 'C', awayTeamId: 'D', homeScore: 2, awayScore: 2 },
        ],
    )
    assert.deepEqual(
        rows.map((t) => [t.id, t.points, t.goalDifference]),
        [
            ['A', 3, 2],
            ['C', 1, 0],
            ['D', 1, 0],
            ['B', 0, -2],
        ],
    )
    assert.equal(plan(football).playing, 90)
})
test('short youth periods and regulation draws', () => {
    assert.equal(plan(short).playing, 12)
    assert.deepEqual(finalScore({ ...short, allowDraw: true }, score([5, 7], [2, 0])), [7, 7])
})
test('incomplete, negative, fractional or tied final rejected', () => {
    for (const s of [
        score([1, 2]),
        score([1, 2], [-1, 0]),
        score([1, 2], [0.5, 1]),
        score([1, 2], [1, 0]),
    ])
        assert.throws(() => finalScore(short, s))
    assert.throws(() => plan({ ...short, minutes: 0 }))
})
test('knockout requires a winner even with league draws enabled', () => {
    const k = { ...short, stage: 'Knockout', allowDraw: true }
    assert.throws(() => finalScore(k, score([1, 1], [2, 2])))
    assert.deepEqual(finalScore(k, score([1, 1], [2, 2], [3, 3], [2, 1])), [8, 7])
    assert.throws(() => finalScore(k, score([1, 2], [0, 2], [1, 0])))
})
test('made shots reconcile by team, player and period', () => {
    const shots = [1, 2, 3].map((value) => ({ player: 'P', side: 0, value, period: 0 }))
    shots.push({ player: 'P', side: 1, value: 2, period: 1 })
    const parts = shotTotals(shots, 2)
    assert.deepEqual(finalScore({ ...short, detailed: true }, { shots, parts }), [6, 2])
    assert.deepEqual(
        statistics(shots).map((x) => x.points),
        [6, 2],
    )
    parts[0][0]++
    assert.throws(() => finalScore({ ...short, detailed: true }, { shots, parts }))
    assert.throws(() => shotTotals([{ ...shots[0], value: 4 }], 2))
})
test('ranking policy controls tied teams and excludes unplayed games', () => {
    const games = [
        { home: 'A', away: 'C', score: score([8, 1], [0, 0]) },
        { home: 'B', away: 'D', score: score([9, 8], [0, 0]) },
        { home: 'A', away: 'B' },
    ]
    const table = rankBasketball({ ...short, win: 4, loss: 0 }, teams, games)
    assert.deepEqual(
        table.map((x) => [x.team, x.points]),
        [
            ['A', 4],
            ['B', 4],
            ['D', 0],
            ['C', 0],
        ],
    )
    assert.equal(rankBasketball({ ...short, ties: ['scored'] }, teams, games)[0].team, 'B')
    assert.equal(rankBasketball({ ...short, ties: [] }, teams, games)[1].rank, 1)
})
test('two groups stay separate with no double bookings', () => {
    const games = schedule({ ...r, stage: 'Groups' }, { A: teams, B: ['E', 'F', 'G', 'H'] }, courts, 540)
    assert.equal(games.length, 12)
    assert.ok(games.every((g) => teams.includes(g.home) === teams.includes(g.away)))
    assert.equal(new Set(games.map((g) => [g.home, g.away].sort().join())).size, 12)
    assert.deepEqual(recommend(r, games, courts).blocks, [])
    games[1].court = games[0].court
    assert.ok(recommend(r, games, courts).blocks.length)
})
test('overtime beyond reservation creates a recovery warning', () => {
    const games = schedule({ ...short, reserve: 0 }, { League: teams }, courts, 0)
    games[0].score = score([0, 0], [0, 0], [2, 0])
    assert.match(recommend({ ...short, reserve: 0 }, games, courts).blocks.join(), /recovery/)
})
test('advance only confirmed winners and preserve fixture ids', () => {
    const k = { ...short, stage: 'Knockout' }
    const games = schedule(k, { Cup: teams }, courts, 0)
    const ids = games.map((g) => g.id)
    assert.throws(() => advance(k, games, courts))
    games.forEach((g) => (g.score = score([0, 1], [2, 2])))
    const [final] = advance(k, games, courts)
    assert.deepEqual(
        [final.home, final.away],
        games.map((g) => g.away),
    )
    assert.deepEqual(
        games.map((g) => g.id),
        ids,
    )
    assert.ok(!ids.includes(final.id))
})

test('a five-entry knockout carries all three byes into the semifinals', () => {
    const k = { ...short, stage: 'Knockout' }
    const entrants = [...teams, 'E']
    const games = schedule(k, { Knockout: entrants }, courts, 0)
    assert.equal(games.length, 1)
    games[0].score = score([2, 0], [0, 0])
    const semis = advance(k, games, courts, entrants.slice(0, 3))
    assert.equal(semis.length, 2)
    assert.deepEqual(semis.flatMap((g) => [g.home, g.away]).sort(), teams)
})
