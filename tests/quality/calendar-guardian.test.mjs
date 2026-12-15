import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { PGlite } from '@electric-sql/pglite'

const migration = await readFile(new URL('../../supabase/migrations/20261215000300_guardian_calendar_safeguarding.sql', import.meta.url), 'utf8')
const id = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')

test('calendar reminders require a verified guardian for youth and unclassified teams', async () => {
    const db = new PGlite()
    const org = id(1), team = id(2), season = id(3), event = id(4)
    const guardian = id(5), child = id(6), direct = id(7), otherOrg = id(8)
    try {
        await db.exec(`
            create role anon;
            create role authenticated;
            create role service_role;
            create schema auth;
            create schema extensions;
            create function auth.uid() returns uuid language sql as $$ select '${id(99)}'::uuid $$;
            create function public.calendar_is_admin(uuid) returns boolean language sql as $$ select $1='${org}'::uuid $$;
            create function public.calendar_can_manage(uuid,uuid) returns boolean language sql as $$ select $1='${org}'::uuid and $2='${team}'::uuid $$;
            create table teams(id uuid primary key,organisation_id uuid,age_group text);
            create table club_calendar_events(id uuid primary key,organisation_id uuid,team_id uuid,season_id uuid);
            create table club_players(id uuid primary key);
            create table club_squad_members(player_id uuid,organisation_id uuid,team_id uuid,season_id uuid,registration_status text);
            create table communication_contacts(id uuid primary key,organisation_id uuid,team_id uuid,active boolean,
                subject_type text,email text,phone_e164 text,whatsapp_e164 text,
                operational_email_enabled boolean,operational_whatsapp_enabled boolean);
            insert into teams values ('${team}','${org}','Under-16');
            insert into club_calendar_events values ('${event}','${org}','${team}','${season}');
            insert into club_players values ('${child}');
            insert into club_squad_members values ('${child}','${org}','${team}','${season}','registered');
            insert into communication_contacts values
                ('${guardian}','${org}','${team}',true,'guardian','guardian@example.invalid','+447700900123',null,true,true),
                ('${direct}','${org}','${team}',true,'player','player@example.invalid','+447700900124',null,true,true),
                ('${otherOrg}','${otherOrg}','${team}',true,'guardian','other@example.invalid','+447700900125',null,true,true);
        `)
        await db.exec(migration)
        const allowed = async (contact, channel = 'email') =>
            (await db.query('select public.calendar_contact_is_eligible($1,$2,$3) as yes', [event, contact, channel])).rows[0].yes
        const verify = (contact, revoke = false) =>
            db.query('select public.verify_calendar_guardian($1,$2,$3)', [contact, child, revoke])
        assert.equal(await allowed(guardian), false)
        assert.equal(await allowed(direct), false)
        await assert.rejects(verify(direct), { code: '42501' })
        await assert.rejects(verify(otherOrg), { code: '42501' })
        await verify(guardian)
        assert.equal(await allowed(guardian), true)
        assert.equal(await allowed(guardian, 'whatsapp'), true)
        await db.query("update communication_contacts set phone_e164='+447700900126' where id=$1", [guardian])
        assert.equal(await allowed(guardian, 'whatsapp'), false)
        await verify(guardian, true)
        assert.equal(await allowed(guardian), false)
        await db.exec('update teams set age_group = null')
        assert.equal(await allowed(direct), false)
        await db.exec("update teams set age_group = 'Vets'")
        assert.equal(await allowed(direct), true)
        assert.equal(await allowed(otherOrg), false)
        await db.exec('set role authenticated')
        await assert.rejects(db.query('select * from public.club_calendar_guardians'), { code: '42501' })
        await assert.rejects(allowed(guardian), { code: '42501' })
    } finally {
        await db.close()
    }
})
