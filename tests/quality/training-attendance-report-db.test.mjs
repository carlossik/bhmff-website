import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PGlite } from '@electric-sql/pglite'

test('THQ-79 filters historical training by inclusive event-local dates and tenant scope', async () => {
    const db = new PGlite()
    const id = n => '00000000-0000-4000-8000-' + String(n).padStart(12,'0')
    const [org,other,team,otherTeam,season,member,player] = [1,2,3,4,5,6,7].map(id)
    try {
        await db.exec(`
            create role anon; create role authenticated; create role service_role;
            create function calendar_can_manage(uuid,uuid) returns boolean language sql stable as
                $$ select $1::text=current_setting('test.org',true) and $2::text=current_setting('test.team',true) $$;
            create table club_calendar_events(id uuid,organisation_id uuid,team_id uuid,season_id uuid,
                event_type text,status text,starts_at timestamptz,timezone text);
            create table club_calendar_attendance(event_id uuid,squad_member_id uuid,attendance text);
            create table club_squad_members(id uuid,player_id uuid,organisation_id uuid,team_id uuid,season_id uuid);
            create table club_players(id uuid,organisation_id uuid,first_name text,last_name text);
            grant select on club_calendar_events,club_calendar_attendance,club_squad_members,club_players to authenticated;
            alter table club_calendar_events enable row level security;
            create policy club_calendar_events_access on club_calendar_events for select to authenticated
                using(calendar_can_manage(organisation_id,team_id));
            insert into club_players values ('${player}','${org}','Test','Player');
            insert into club_squad_members values ('${member}','${player}','${org}','${team}','${season}');
        `)
        const sessions = [
            [10,'2020-01-01T23:00:00Z','present'],
            [11,'2020-01-02T00:30:00Z','late'],
            [12,'2020-01-02T12:00:00Z','absent'],
            [13,'2020-01-02T13:00:00Z','excused'],
            [14,'2020-01-02T14:00:00Z','unknown'],
            [15,'2020-01-02T12:00:00Z','absent','cancelled'],
            [16,'2100-01-02T12:00:00Z','present'],
            [17,'2020-01-02T15:00:00Z','absent','scheduled','club_event'],
            [18,'2020-01-02T12:00:00Z','present','scheduled','training',other,otherTeam],
        ]
        for (const [n,start,attendance,status='scheduled',type='training',tenant=org,assignedTeam=team] of sessions) {
            await db.query("insert into club_calendar_events values ($1,$2,$3,$4,$5,$6,$7,'America/Los_Angeles')",
                [id(n),tenant,assignedTeam,season,type,status,start])
            await db.query('insert into club_calendar_attendance values ($1,$2,$3)',[id(n),member,attendance])
        }
        for (const file of ['20261220009100_training_attendance.sql','20261220013400_training_attendance_report_range.sql']) {
            await db.exec(await readFile(new URL('../../supabase/migrations/'+file,import.meta.url),'utf8'))
        }
        await db.exec(`set test.org='${org}'; set test.team='${team}'; set role authenticated;`)
        const report = async (tenant=org,from=null,to=null,selectedTeam=team,selectedSeason=season) => (await db.query(
            'select training_attendance_report_range($1,$2,$3,$4,$5) as data',
            [tenant,selectedTeam,selectedSeason,from,to])).rows[0].data
        const whole = await report()
        const original = (await db.query('select * from training_attendance_summary($1,$2,$3)',[org,team,season])).rows
        assert.deepEqual(whole.summary,original)
        assert.deepEqual(whole.sessions.map(x=>x.id),[14,13,12,11,10].map(id))
        const first = await report(org,'2020-01-01','2020-01-01')
        assert.deepEqual(first.sessions.map(x=>x.id),[11,10].map(id))
        assert.deepEqual(first.summary.map(({present,late,absent,excused})=>[present,late,absent,excused]),[[1,1,0,0]])
        const second = await report(org,'2020-01-02')
        assert.deepEqual(second.summary.map(({present,late,absent,excused})=>[present,late,absent,excused]),[[0,0,1,1]])
        assert.deepEqual(await report(other,null,null,otherTeam),{summary:[],sessions:[]})
        assert.deepEqual(await report(org,null,null,otherTeam),{summary:[],sessions:[]})
        assert.deepEqual(await report(org,null,null,team,id(99)),{summary:[],sessions:[]})
        await assert.rejects(report(org,'2020-01-02','2020-01-01'),/start date must be on or before/)
        await db.exec('reset role; set role anon')
        await assert.rejects(report(),/permission denied/)
        await db.exec('reset role')
        assert.equal((await db.query('select count(*)::int as count from club_calendar_attendance')).rows[0].count,sessions.length)
    } finally {
        await db.close()
    }
})
