// One-shot acceptance on an empty sports fixture or the guarded synthetic FCFS stack only.
// Use local CLI status values. No production URLs, service emails or live sends.
const fs = require('fs'),
    assert = require('node:assert/strict'),
    { execFileSync } = require('node:child_process')
const env = process.env
const url = env.API_URL
const isolated = process.argv.includes('--isolated-local')
const fcfs = isolated || process.argv.includes('--fcfs-local')
assert.equal(url, isolated ? 'http://127.0.0.1:60321' : fcfs ? 'http://127.0.0.1:59321' : 'http://127.0.0.1:58321')
const sql = (input) =>
    execFileSync(
        'docker',
        [
            'exec',
            '-i',
            isolated ? 'supabase_db_thq-basketball-regression-uat' : fcfs ? 'supabase_db_thq-rec-auth-080' : 'supabase_db_thq-contest-060-uat',
            'psql',
            '-qXAt',
            '-U',
            'supabase_admin',
            '-d',
            'postgres',
            '-v',
            'ON_ERROR_STOP=1',
        ],
        { input, encoding: 'utf8' },
    ).trim()
const { createClient } = require('@supabase/supabase-js')
const client = (key = env.ANON_KEY) =>
    createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
const password = require('node:crypto').randomBytes(24).toString('base64url') + 'Aa1!'
const email = (i) => 'sports' + i + '@example.test'
const login = async (i) => {
    const c = client()
    if (i) {
        const { error } = await c.auth.signInWithPassword({ email: email(i), password })
        if (error) throw error
    }
    return c
}
const ok = ({ error, data }) => {
    if (error) throw error
    return data
}
const id = (s) =>
    require('node:crypto')
        .createHash('md5')
        .update(s)
        .digest('hex')
        .replace(/(.{8})(.{4})(.{4})(.{4})(.{12})/, '$1-$2-$3-$4-$5')

;(async () => {
    assert.ok(env.SERVICE_ROLE_KEY && env.ANON_KEY)
    if (fcfs) {
        assert.equal(sql("select count(*) from auth.users where email is null or email !~ '@example[.](invalid|test)$' or email like 'sports%@example.test'"),'0')
        assert.equal(sql("select count(*) from organisations where name not like 'Synthetic %'"),'0')
        assert.equal(sql('select count(*) from competitions'),'0')
        assert.equal(sql('select count(*) from sports'),'0')
    } else assert.equal(sql('select count(*) from auth.users'), '0', 'Requires empty disposable Auth')
    const admin = client(env.SERVICE_ROLE_KEY)
    for (let i = 1; i <= 4; i++) {
        const { error } = await admin.auth.admin.createUser({
            email: email(i),
            password,
            email_confirm: true,
        })
        if (error) throw error
    }
    const users = sql(
        "select id from auth.users where email like 'sports%@example.test' order by email",
    ).split(/\r?\n/)
    assert.equal(users.length, 4)
    let s = fs
        .readFileSync('tests/multi-sport-local.sql', 'utf8')
        .split('commit;')[0]
        .split('insert into public.profiles')[1]
    s = "begin;set local request.jwt.claim.role='service_role'; insert into public.profiles" + s
    s = s
        .replaceAll(
            "md5('user'||i)::uuid",
            "(select id from auth.users where email='sports'||i||'@example.test')",
        )
        .replaceAll("md5('user1')::uuid", "'" + users[0] + "'")
        .replaceAll("md5('user3')::uuid", "'" + users[2] + "'")
        .replaceAll('generate_series(1,3)i', 'generate_series(1,4)i')
        .replaceAll("case when i=3 then 'match_official'", "case when i in(3,4) then 'match_official'")
    s += `
update public.organisation_memberships set role='content_editor' where user_id=(select id from auth.users where email='sports4@example.test');
insert into public.sports(id,name,slug) values(md5('football')::uuid,'Football','football');
update public.organisations set public_site_enabled=true,subscription_status='active',enabled_modules=enabled_modules||array['Auto Fixture Generator','Match Centre','AI Tournament Director','Goals','Standings'] where id in ('c9dfebb2-b512-4f51-a635-68c1038f8a88'::uuid,md5('org2')::uuid);
insert into public.club_seasons(id,organisation_id,name,season_label) values(md5('old')::uuid,'c9dfebb2-b512-4f51-a635-68c1038f8a88'::uuid,'Previous','2026');
insert into public.club_team_seasons(organisation_id,season_id,team_id) values('c9dfebb2-b512-4f51-a635-68c1038f8a88'::uuid,md5('old')::uuid,md5('team1')::uuid);
insert into public.club_squad_members(id,organisation_id,season_id,team_id,player_id,registration_status,squad_number) values(md5('wrong')::uuid,'c9dfebb2-b512-4f51-a635-68c1038f8a88'::uuid,md5('old')::uuid,md5('team1')::uuid,md5('player1')::uuid,'registered',99);
commit;notify pgrst,'reload schema';`
    sql(s)
    console.log('seeded')
    const [manager, other, official, outsider, anon] = await Promise.all([1, 2, 3, 4, 0].map(login))
    const org = 'c9dfebb2-b512-4f51-a635-68c1038f8a88',
        venue = id('venue'),
        sport = id('football')
    const create = async (name, format = 'LEAGUE', sport_id = sport) =>
        ok(
            await manager
                .from('competitions')
                .insert({
                    name,
                    slug: name.toLowerCase().replaceAll(' ', '-'),
                    sport_id,
                    organisation_id: org,
                    format,
                    season: '2027',
                    start_date: '2027-01-11',
                })
                .select('*,sport:sports(*)')
                .single(),
        )
    const foreignOrg = id('org2')
    assert.equal(ok(await other.rpc('basketball_pilot_access', { org: foreignOrg })), null)
    assert.equal(ok(await manager.rpc('basketball_pilot_access', { org })).manager, true)
    assert.ok(
        (
            await other
                .from('competitions')
                .insert({
                    organisation_id: foreignOrg,
                    sport_id: id('sport'),
                    name: 'Forbidden',
                    slug: 'forbidden',
                    format: 'LEAGUE',
                })
        ).error,
    )
    for (const op of ['generate', 'revise', 'advance', 'score', 'publish', 'move']) {
        assert.match(
            (await other.rpc('contest_workspace', { cid: id('cup1'), op, payload: {} })).error.message,
            /Access denied/,
        )
    }
    const football = await create('Football ' + Date.now())
    const fc = football.id
    ok(
        await manager
            .from('competitions')
            .update({ published: true, status: 'ACTIVE', name: 'Football Cup' })
            .eq('id', fc)
            .select()
            .single(),
    )
    const teams = [1, 2, 3, 4].map((i) => id('team' + i))
    const entered = ok(
        await manager
            .from('competition_teams')
            .insert(teams.map((team_id) => ({ competition_id: fc, team_id, status: 'confirmed' })))
            .select(),
    )
    const kickoff = '2027-01-11T08:00:00Z'
    const fixtures = ok(
        await manager
            .from('fixtures')
            .insert(
                [
                    [0, 1],
                    [2, 3],
                ].map(([h, a], i) => ({
                    competition_id: fc,
                    home_competition_team_id: entered[h].id,
                    away_competition_team_id: entered[a].id,
                    stage: 'League',
                    kickoff_time: i ? '2027-01-11T14:00:00Z' : kickoff,
                    status: 'scheduled',
                    venue_id: venue,
                    duration_minutes: 60,
                })),
            )
            .select(),
    )
    const fid = fixtures[0].id
    ok(
        await manager
            .from('fixtures')
            .update({ published: true, kickoff_time: '2027-01-11T07:15:00Z' })
            .eq('id', fid)
            .select()
            .single(),
    )
    assert.equal(
        ok(await manager.rpc('can_write_competition_match', { p_competition: fc, p_fixture: fid })),
        true,
    )
    const res = ok(
        await manager
            .from('results')
            .insert({ fixture_id: fid, competition_id: fc, home_score: 3, away_score: 1 })
            .select()
            .single(),
    )
    ok(
        await manager
            .from('results')
            .update({ published: true, home_score: 4 })
            .eq('id', res.id)
            .select()
            .single(),
    )
    ok(await manager.from('fixtures').update({ status: 'completed' }).eq('id', fid).select().single())
    for (const [table, key] of [
        ['competitions', fc],
        ['fixtures', fid],
        ['public_results', res.id],
    ]) {
        const result = await anon.from(table).select('id').eq('id', key)
        assert.equal(ok(result).length, 1)
        console.log('football public', table, 'pass')
    }
    const rpc = (c, cid, op, payload = {}) => c.rpc('contest_workspace', { cid, op, payload })
    const cup = id('cup2'),
        knock = (c, op, p) => rpc(c, cup, op, p)
    const rules = {
        sport: 'basketball',
        stage: 'Knockout',
        periods: 4,
        minutes: 8,
        reserve: 5,
        rest: 10,
        overtime: 3,
        buffer: 8,
        win: 2,
        loss: 1,
        draw: 0,
        ties: ['difference'],
        detailed: true,
        allowDraw: false,
    }
    const entries = [1, 2, 3, 4, 5].map((i) => id('ct2' + i))
    const fixture = (home, away, start, round = 1, court = 1) => ({
        home: entries[home - 1],
        away: entries[away - 1],
        round,
        group: 'Knockout',
        start,
        court,
    })
    const denied = async (req, msg) => {
        const { error } = await req
        assert.ok(error && error.message.includes(msg), error?.message ?? 'incorrectly accepted ' + msg)
    }
    const one = async (reqs) => {
        const rs = await Promise.all(reqs)
        assert.equal(rs.filter((x) => x.error).length, 1, JSON.stringify(rs.map((x) => x.error)))
        return rs.find((x) => !x.error).data
    }
    const draw = { rules, entries, count: 2, venue, games: [fixture(4, 5, 540)] }
    await denied(knock(manager, 'generate', { ...draw, venue: id('no venue') }), 'Unknown venue')
    await denied(
        knock(manager, 'generate', { ...draw, games: [fixture(4, 5, 450)] }),
        'Existing venue booking',
    )
    let d = await one([1, 2].map(() => knock(manager, 'generate', draw)))
    const payload = (x) => ({ revision: d.revision, drawToken: d.drawToken, ...x })
    const cmd = (op, x, c = manager) => knock(c, op, payload(x))
    const first = d.games[0].id
    const move = (start, court = 1) => cmd('move', { games: [{ start, court, id: first }] })
    d = await one([move(545), move(550)])
    assert.equal(d.games[0].id, first)
    d = await one([6, 7].map((minutes) => cmd('revise', { rules: { ...rules, minutes } })))
    assert.equal(d.games[0].id, first)
    assert.equal(d.revisionNo, 2)
    assert.deepEqual(
        d.teams.find((t) => t.id === entries[0]).members.map((m) => m.number),
        [1],
    )
    const score = (player, value) => ({
        parts: [
            [0, 0],
            [0, 0],
            [0, 0],
            [0, 0],
            [value, 0],
        ],
        shots: [{ player, side: 0, value, period: 4 }],
    })
    const post = (player, value, version = 0, game = first, c = manager) =>
        cmd('score', { id: game, version, score: score(player, value) }, c)
    for (const c of [anon, other, outsider, official]) await denied(knock(c, 'read'), 'Access denied')
    await denied(knock(anon, 'public'), 'Not published')
    await denied(post(id('member4'), 2, 0, first, other), 'Access denied')
    d = await one([2, 3].map((value) => post(id('member4'), value)))
    assert.equal(d.games[0].version, 1)
    await denied(cmd('revise', { rules }), 'Revision frozen')
    d = ok(await cmd('score', { id: first, version: 1, score: score(id('member4'), 1) }))
    assert.equal(d.games[0].version, 2)
    const next = (when, ar = 2) =>
        cmd('advance', { games: [fixture(1, 2, when, 2), fixture(3, 4, when, 2, ar)] })
    await denied(next(d.games[0].start + 4 * d.rules.minutes + 14), 'insufficient recovery')
    await denied(next(620, 1), 'Court conflict')
    d = ok(await next(620))
    assert.equal(d.games.length, 3)
    await denied(post(id('wrong'), 2, 0, d.games[1].id), 'Invalid shot')
    d = ok(await post(id('member1'), 2, 0, d.games[1].id))
    await denied(post(id('member4'), 3, 2), 'Downstream')
    d = ok(await cmd('publish', {}))
    const pub = ok(await knock(anon, 'public'))
    assert.equal(pub.games[0].score.parts[4][0], 1)
    assert.equal(pub.games[0].score.shots.length, 0)
    assert.ok(pub.teams.every((t) => !t.members))
    console.log('booking / revision / scoring races, eligibility, byes, privacy passed')
    const cid = id('cup1')
    const ids = [1, 2, 3, 4].map((i) => id('ct1' + i))
    let l = ok(
        await rpc(manager, cid, 'generate', {
            ...draw,
            entries: ids,
            rules: { ...rules, detailed: false, stage: 'League' },
            games: [
                [0, 1],
                [2, 3],
                [0, 2],
                [1, 3],
                [0, 3],
                [1, 2],
            ].map(([h, a], i) => ({
                home: ids[h],
                away: ids[a],
                group: 'League',
                start: 540 + 90 * Math.floor(i / 2),
                round: 1 + Math.floor(i / 2),
                court: (i % 2) + 1,
            })),
        }),
    )
    const game = l.games[0]
    const args = {
        id: game.id,
        drawToken: l.drawToken,
        revision: l.revision,
        version: 0,
        score: {
            parts: [
                [1, 0],
                [2, 3],
                [4, 4],
                [3, 2],
            ],
            shots: [],
        },
    }
    await denied(rpc(official, cid, 'score', { ...args, id: l.games[1].id }), 'Assignment required')
    l = ok(await rpc(official, cid, 'score', args))
    assert.equal(l.games.length, 3)
    await denied(
        rpc(official, cid, 'score', { ...args, drawToken: l.drawToken, version: 1 }),
        'manager correction',
    )
    await denied(rpc(official, cid, 'publish', {}), 'Access denied')
    for (const c of [other, outsider, official])
        assert.equal(
            ok(await c.from('results').update({ home_score: 99 }).eq('fixture_id', game.id).select())
                .length,
            0,
        )
    console.log('official assignment, correction and publication restrictions passed')

    const visitor = await login(0)
    const foreign = id('org2')
    const foreignVenue = ok(
        await other
            .from('venues')
            .insert({ name: 'Visitors court', organisation_id: foreign })
            .select('id')
            .single(),
    )
    const test = await create('Season Check ' + Date.now(), 'KNOCKOUT', id('sport'))
    const participants = ok(
        await manager
            .from('competition_teams')
            .insert(
                teams
                    .slice(0, 2)
                    .map((team_id) => ({ competition_id: test.id, team_id, status: 'confirmed' })),
            )
            .select(),
    )
    const bad = await outsider
        .from('competition_teams')
        .insert({ competition_id: test.id, team_id: teams[2] })
    assert.ok(bad.error)
    const p = {
        rules,
        entries: participants.map((t) => t.id),
        count: 1,
        venue: foreignVenue.id,
        games: [
            {
                home: participants[0].id,
                away: participants[1].id,
                group: 'Knockout',
                court: 1,
                start: 1100,
                round: 1,
            },
        ],
    }
    await denied(rpc(manager, test.id, 'generate', p), 'Unknown venue')
    ok(
        await manager
            .from('competitions')
            .update({ season: 'unmapped' })
            .eq('id', test.id)
            .select()
            .single(),
    )
    await denied(rpc(manager, test.id, 'generate', { ...p, venue }), 'unique matching club season')
    ok(
        await manager
            .from('competitions')
            .update({ season: '2027', eligibility_born_from: '2010-01-01' })
            .eq('id', test.id)
            .select()
            .single(),
    )
    const configured = ok(await rpc(manager, test.id, 'generate', { ...p, venue }))
    assert.ok(configured.teams.every((t) => !t.members))
    await denied(rpc(visitor, test.id, 'public'), 'Not published')
    console.log('foreign venue, pre-draw entrant scope, missing season, unverified eligibility denied')

    assert.equal(
        sql(
            "select count(*) from contest_private.detail d join public.results z on z.id=d.result_id where z.competition_id=md5('cup2')::uuid and d.actor=(select id from auth.users where email='sports1@example.test')",
        ),
        '3',
    )
    console.log('audit actor and version count passed')
    try {
        if (process.argv.includes('--browser')) {
            const { basketballJourney } = await import('./quality/basketball-journey.mjs')
            await basketballJourney({url,anon:env.ANON_KEY,password,cid,manager,official})
        }
    } finally {
        sql('update contest_private.basketball_pilot set enabled=false')
    }
    assert.equal(ok(await manager.rpc('basketball_pilot_access',{org})),null)
    for (const op of ['generate','revise','advance','score','publish','move','public']) {
        await denied(rpc(manager,cup,op),'Basketball pilot unavailable')
    }
    assert.equal(ok(await visitor.from('public_results').select('id').eq('competition_id',cup)).length,0)
    assert.equal(sql("select count(*) from contest_private.detail d join public.results z on z.id=d.result_id where z.competition_id=md5('cup2')::uuid"),'3')
    console.log('Pilot off, unpublished and history preserved')
})().catch((e) => {
    console.error(e.message)
    process.exitCode = 1
})
