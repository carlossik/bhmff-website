import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'

test('REC-001 trial attestation is private, scope bound and invalidated on identity changes', async () => {
    const db = new PGlite()
    const id = n => "'00000000-0000-4000-8000-"+String(n).padStart(12,'0')+"'"
    try {
        await db.exec(`
            create role anon; create role authenticated; create role service_role bypassrls;
            create table organisations(id uuid primary key);
            create table club_trialists(id uuid primary key, organisation_id uuid, team_id uuid, season_id uuid,
                first_name text,last_name text,date_of_birth date,guardian_name text,guardian_email text,
                linked_player_id uuid,linked_squad_member_id uuid,updated_at timestamptz);
            create table communication_contacts(id uuid primary key, organisation_id uuid, team_id uuid,active boolean,
                operational_email_enabled boolean, subject_type text, email text);
            insert into organisations values (${id(1)}),(${id(2)});
            insert into club_trialists(id,organisation_id,team_id,guardian_email,updated_at)
                values (${id(3)},${id(1)},${id(4)},'adult@example.invalid','2026-01-01');
            insert into communication_contacts values (${id(5)},${id(1)},${id(4)},true,true,'guardian','adult@example.invalid');
            grant select,update on club_trialists,communication_contacts to service_role;
        `)
        await db.exec(readFileSync('supabase/migrations/20261220008000_trialist_guardian_verification.sql','utf8'))
        for(const role of ['authenticated','anon']) {
            await db.exec('set role '+role)
            await assert.rejects(db.exec('select * from club_trial_guardian_verifications'), /permission denied/)
            await assert.rejects(db.exec('delete from club_trial_guardian_verifications'), /permission denied/)
            await db.exec('reset role')
        }
        await db.exec('set role service_role')
        const verify = (org, version='2026-01-01') => db.exec(`insert into club_trial_guardian_verifications
            values (${id(3)},${id(org)},${id(4)},${id(5)},'adult@example.invalid','${version}',${id(6)},now())`)
        await assert.rejects(verify(2),/contact changed/)
        await assert.rejects(verify(1,'2025-01-01'),/contact changed/)
        await verify(1)
        await db.exec("update club_trialists set first_name='Changed'")
        assert.equal((await db.query('select * from club_trial_guardian_verifications')).rows.length,0)
    } finally { await db.close() }
})
