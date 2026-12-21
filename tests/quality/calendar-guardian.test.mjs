import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { PGlite } from '@electric-sql/pglite'

const migration = await readFile(new URL('../../supabase/migrations/20261215000300_guardian_calendar_safeguarding.sql', import.meta.url), 'utf8')
const followups = await readFile(new URL('../../supabase/migrations/20261216000100_calendar_rsvp_followups.sql', import.meta.url), 'utf8')
const id = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')

test('calendar reminders require a verified guardian for youth and unclassified teams', async () => {
    const db = new PGlite()
    const org = id(1), team = id(2), season = id(3), event = id(4)
    const guardian = id(5), child = id(6), direct = id(7), otherOrg = id(8), sibling = id(9)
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
            create function extensions.digest(text,text) returns bytea language sql as $$ select decode(md5($1),'hex') $$;
            create table organisations(id uuid primary key,name text,status text,subscription_status text default 'active',
                trial_end timestamptz, pilot_expires_at timestamptz, enabled_modules text[] default array['Calendar']);
            create table club_calendar_events(id uuid primary key,organisation_id uuid,team_id uuid,season_id uuid,
                title text default 'Training', starts_at timestamptz default now()+interval '1 day',
                ends_at timestamptz default now()+interval '25 hours', timezone text default 'Europe/London',
                venue text default 'Synthetic pitch', status text default 'scheduled');
            create table club_players(id uuid primary key,organisation_id uuid,first_name text);
            create table club_squad_members(id uuid primary key,player_id uuid,organisation_id uuid,team_id uuid,season_id uuid,registration_status text,active boolean default true);
            create table club_calendar_reminders(event_id uuid,contact_id uuid,channel text,
                id uuid primary key default gen_random_uuid(),token_hash text,response text,responded_at timestamptz,status text default 'accepted',
                unique(event_id,contact_id,channel));
            create table communication_contacts(id uuid primary key,organisation_id uuid,team_id uuid,active boolean,
                subject_type text,email text,phone_e164 text,whatsapp_e164 text,
                operational_email_enabled boolean,operational_whatsapp_enabled boolean);
            insert into teams values ('${team}','${org}','Under-16');
            insert into organisations(id,name,status) values ('${org}','Test club','active');
            insert into club_calendar_events(id,organisation_id,team_id,season_id) values ('${event}','${org}','${team}','${season}');
            insert into club_players values ('${child}','${org}','First'),('${sibling}','${org}','Second');
            insert into club_squad_members values ('${id(10)}','${child}','${org}','${team}','${season}','registered'),
                ('${id(11)}','${sibling}','${org}','${team}','${season}','registered');
            insert into communication_contacts values
                ('${guardian}','${org}','${team}',true,'guardian','guardian@example.invalid','+447700900123',null,true,true),
                ('${direct}','${org}','${team}',true,'player','player@example.invalid','+447700900124',null,true,true),
                ('${otherOrg}','${otherOrg}','${team}',true,'guardian','other@example.invalid','+447700900125',null,true,true);
        `)
        await db.exec(migration)
        await db.exec(followups)
        const allowed = async (contact, channel = 'email') =>
            (await db.query('select public.calendar_contact_is_eligible($1,$2,$3) as yes', [event, contact, channel])).rows[0].yes
        const verify = (contact, revoke = false) =>
            db.query('select public.verify_calendar_guardian($1,$2,$3)', [contact, child, revoke])
        const fixtureTargets = (club = org, fixtureSeason = season) => db.query('select * from public.fixture_guardian_email_targets($1,$2,$3) order by squad_member_id', [club, team, fixtureSeason])
        assert.deepEqual((await fixtureTargets()).rows, [])
        assert.equal(await allowed(guardian), false)
        assert.equal(await allowed(direct), false)
        await assert.rejects(verify(direct), { code: '42501' })
        await assert.rejects(verify(otherOrg), { code: '42501' })
        await verify(guardian)
        assert.deepEqual((await fixtureTargets()).rows, [{ squad_member_id: id(10), email: 'guardian@example.invalid' }])
        assert.deepEqual((await fixtureTargets(otherOrg)).rows, [])
        assert.deepEqual((await fixtureTargets(org, id(77))).rows, [])
        assert.equal(await allowed(guardian), true)
        assert.equal(await allowed(guardian, 'whatsapp'), true)
        await db.query('select public.verify_calendar_guardian($1,$2,false)', [guardian, sibling])
        const targets = () => db.query('select * from public.calendar_guardian_targets($1,$2,$3) order by squad_member_id', [event, guardian, 'email'])
        assert.deepEqual((await targets()).rows, [{ squad_member_id: id(10) }, { squad_member_id: id(11) }])
        const firstToken = 'a'.repeat(64), secondToken = 'b'.repeat(64)
        await db.query(`insert into club_calendar_reminders(event_id,contact_id,channel,squad_member_id,token_hash)
            values ($1,$2,'email',$3,md5($5)),($1,$2,'email',$4,md5($6))`, [event, guardian, id(10), id(11), firstToken, secondToken])
        await assert.rejects(db.query('insert into club_calendar_reminders(event_id,contact_id,channel,squad_member_id) values ($1,$2,$3,$4)',
            [event, guardian, 'email', id(10)]), { code: '23505' })
        const respond = async (token, response = null) =>
            (await db.query('select public.calendar_rsvp($1,$2) as result', [token, response])).rows[0].result
        assert.equal((await respond(firstToken,'no')).playerName, 'First')
        assert.equal((await respond(secondToken)).response, null)
        const queue = async (eventId = event) =>
            (await db.query('select public.queue_calendar_rsvp_followups($1) as total', [eventId])).rows[0].total
        await assert.rejects(queue(id(88)), { code:'42501' })
        assert.equal(await queue(), 1)
        assert.equal(await queue(), 0)
        assert.equal((await db.query("select has_function_privilege('authenticated','public.claim_calendar_rsvp_followups(integer)','EXECUTE') as allowed")).rows[0].allowed, false)
        const claimed = (await db.query('select * from public.claim_calendar_rsvp_followups(25)')).rows
        assert.equal(claimed.length, 1)
        assert.equal((await db.query('select public.calendar_followup_eligible($1) as eligible', [claimed[0].job_id])).rows[0].eligible, true)
        assert.equal((await db.query('select * from public.claim_calendar_rsvp_followups(25)')).rows.length, 0)
        await db.query('update communication_contacts set operational_email_enabled=false where id=$1', [guardian])
        assert.equal((await db.query('select public.calendar_followup_eligible($1) as eligible', [claimed[0].job_id])).rows[0].eligible, false)
        await db.query('update communication_contacts set operational_email_enabled=true where id=$1', [guardian])
        assert.equal((await respond(secondToken,'yes')).playerName, 'Second')
        assert.equal((await db.query('select public.calendar_followup_eligible($1) as eligible', [claimed[0].job_id])).rows[0].eligible, false)
        assert.equal((await respond(firstToken)).response, 'no')
        await db.query("update communication_contacts set phone_e164='+447700900126' where id=$1", [guardian])
        assert.equal(await allowed(guardian, 'whatsapp'), false)
        await verify(guardian, true)
        assert.deepEqual((await fixtureTargets()).rows, [{ squad_member_id: id(11), email: 'guardian@example.invalid' }])
        assert.equal(await respond(firstToken), null)
        assert.equal((await respond(secondToken)).response, 'yes')
        assert.deepEqual((await targets()).rows, [{ squad_member_id: id(11) }])
        await db.query('select public.verify_calendar_guardian($1,$2,true)', [guardian, sibling])
        assert.equal(await allowed(guardian), false)
        await db.exec(`
            create table public.profiles(id uuid primary key,active boolean);
            create table public.organisation_memberships(organisation_id uuid,user_id uuid,active boolean,role text);
            create table public.club_team_seasons(organisation_id uuid,season_id uuid,team_id uuid,status text);
            insert into public.profiles values ('${id(99)}',true);
            insert into public.organisation_memberships values ('${org}','${id(99)}',true,'super_admin');
            insert into public.club_team_seasons values ('${org}','${season}','${team}','active');
            alter table public.club_players alter column id set default gen_random_uuid(),
                add column last_name text, add column photo_url text, add column public_name_enabled boolean,
                add column email text, add column phone text, add column active boolean default true, add column updated_at timestamptz;
            alter table public.club_squad_members alter column id set default gen_random_uuid(),
                add column squad_number integer, add column position text, add column sign_on_fee_amount numeric,
                add column sign_on_fee_status text, add column notes text, add column updated_at timestamptz;
            alter table public.communication_contacts alter column id set default gen_random_uuid(), alter column active set default true,
                add column relationship_label text, add column operational_sms_enabled boolean, add column display_name text;
        `)
        await db.exec(await readFile(new URL('../../supabase/migrations/20261218000300_guardian_verification_membership.sql', import.meta.url), 'utf8'))
        await db.exec(await readFile(new URL('../../supabase/migrations/20261218000400_squad_guardian_matching.sql', import.meta.url), 'utf8'))
        await db.exec(await readFile(new URL('../../supabase/migrations/20261220001700_atomic_squad_player_registration.sql', import.meta.url), 'utf8'))
        const save = (name, age, guardians, club = org) => db.query(
            'select public.save_squad_player_registration($1,$2,$3,null,$4::jsonb,$5,$6::jsonb)',
            [club, season, team, JSON.stringify({ first_name: name, registration_status: 'registered', sign_on_fee_status: 'not_due' }),
                age, JSON.stringify(guardians)],
        )
        const freshGuardian = { name: 'Synthetic adult', relationship: 'Parent', email: 'atomic@example.invalid',
            preference: 'email', email_consent: true, authorised: true }
        await assert.rejects(save('Missing', 'minor', []), { code: '22023' })
        await assert.rejects(save('Misclassified', 'adult', []), { code: '22023' })
        await assert.rejects(save('Rollback', 'minor', [freshGuardian,{...freshGuardian,email:'invalid'}]), { code: '22023' })
        assert.equal((await db.query("select count(*)::int n from club_players where first_name='Rollback'")).rows[0].n,0)
        assert.equal((await db.query("select count(*)::int n from communication_contacts where email='atomic@example.invalid'")).rows[0].n,0)
        await save('Atomic child one','minor',[freshGuardian])
        const contact = (await db.query("select id from communication_contacts where email='atomic@example.invalid'")).rows[0].id
        await save('Atomic child two','minor',[{ contact_id: contact, authorised:true }])
        assert.equal((await db.query("select count(*)::int n from club_calendar_guardians where contact_id=$1 and revoked_at is null",[contact])).rows[0].n,2)
        await assert.rejects(save('Duplicate','minor',[freshGuardian]),{ code:'23505' })
        await assert.rejects(save('Other club','minor',[{ contact_id: contact, authorised:true }],otherOrg),{ code:'42501' })
        await db.exec("update teams set age_group='Adults'")
        await save('Explicit adult','adult',[])
        await db.exec(await readFile(new URL('../../supabase/migrations/20261220001800_squad_guardian_statuses.sql', import.meta.url), 'utf8'))
        await db.exec("update teams set age_group='U15'")
        const statuses = async (club = org) => (await db.query('select * from public.list_squad_guardian_statuses($1,$2,$3)',
            [club,team,season])).rows
        assert.ok((await statuses()).some(row => row.guardian_status === 'matched'))
        assert.ok((await statuses()).some(row => row.guardian_status === 'required'))
        await db.query("update communication_contacts set email='changed@example.invalid' where id=$1",[contact])
        assert.equal((await statuses()).filter(row => row.guardian_status === 'pending').length,2)
        assert.deepEqual(await statuses(otherOrg),[])
        await db.exec("update teams set age_group='Adults'")
        assert.ok((await statuses()).some(row => row.guardian_status === 'direct'))

        await db.exec(await readFile(new URL('../../supabase/migrations/20261220001300_calendar_event_participants.sql', import.meta.url), 'utf8'))
        await db.exec(await readFile(new URL('../../supabase/migrations/20261220001900_calendar_participant_channel_preview.sql', import.meta.url), 'utf8'))
        const roster = async (selected = null, eventId = event) => (await db.query(
            'select public.calendar_event_participants($1,$2) as participants', [eventId,selected])).rows[0].participants
        await assert.rejects(roster([],otherOrg),{code:'42501'})
        await assert.rejects(roster([otherOrg]),{code:'22023'})
        await db.query('select public.verify_calendar_guardian($1,$2,false)', [guardian, sibling])
        const rows = await roster([id(11),id(11)])
        assert.equal(rows.filter(row => row.selected).length,1)
        assert.equal(rows.find(row => row.id===id(11)).emailRecipients,1)
        assert.equal(rows.find(row => row.id===id(11)).recipientType,'guardian')
        assert.equal(rows.find(row => row.name==='Explicit adult').recipientType,'player')
        assert.equal(rows.find(row => row.name==='Explicit adult').emailRecipients,0)
        assert.equal((await roster([])).filter(row => row.selected).length,0)
        await db.exec('delete from public.organisation_memberships')
        await db.exec('update teams set age_group = null')
        assert.equal(await allowed(direct), false)
        await db.exec("update teams set age_group = 'Vets'")
        assert.equal(await allowed(direct), true)
        assert.equal(await allowed(otherOrg), false)
        await db.exec('set role authenticated')
        await assert.rejects(db.query('select * from public.club_calendar_guardians'), { code: '42501' })
        await assert.rejects(allowed(guardian), { code: '42501' })
        await db.exec(`
            reset role;
            alter table public.organisations add column organisation_type text not null default 'club';
            create table public.club_calendar_coaches(organisation_id uuid, team_id uuid, user_id uuid);
        `)
        await db.exec(await readFile(new URL('../../supabase/migrations/20261220000600_calendar_workspace_authority.sql', import.meta.url), 'utf8'))
        const canManage = async (club = org, squad = team) =>
            (await db.query('select public.calendar_can_manage($1,$2) as allowed', [club,squad])).rows[0].allowed
        assert.equal(await canManage(), false)
        await assert.rejects(db.query('select public.queue_calendar_rsvp_followups($1)', [event]), { code: '42501' })
        await db.query("insert into public.organisation_memberships values ($1,$2,true,'super_admin')", [org,id(99)])
        assert.equal(await canManage(), true)
        assert.equal(await canManage(otherOrg), false)
        await db.exec("update public.organisation_memberships set role='match_official'")
        assert.equal(await canManage(), false)
        await db.query('insert into public.club_calendar_coaches values ($1,$2,$3)',[org,team,id(99)])
        assert.equal(await canManage(), true)
        await db.exec(`
            alter table public.communication_contacts add column subject_id uuid;
            create table public.organisation_whatsapp_connections(organisation_id uuid,waba_id text,phone_number_id text);
            create function extensions.gen_random_bytes(integer) returns bytea language sql as
                $$ select decode(md5(gen_random_uuid()::text) || md5(gen_random_uuid()::text),'hex') $$;
        `)
        for (const file of ['20261220000700_calendar_rsvp_deadlines','20261220000800_calendar_rsvp_history',
            '20261220000900_calendar_whatsapp_responses','20261220001400_canonical_calendar_rsvp',
            '20261220002000_calendar_first_valid_rsvp','20261220002100_calendar_roster_email_queue']) {
            await db.exec(await readFile(new URL('../../supabase/migrations/'+file+'.sql', import.meta.url), 'utf8'))
        }
        await db.exec("update teams set age_group='Adults'")
        const adultMember=(await db.query(`select sm.id from public.club_squad_members sm join public.club_players p on p.id=sm.player_id
            where p.first_name='Explicit adult'`)).rows[0].id
        await db.query(`update public.club_players set email='adult-rsvp@example.invalid',squad_email_consent=true
            where id=(select player_id from public.club_squad_members where id=$1)`,[adultMember])
        const rosterEvent=id(45)
        await db.query('insert into club_calendar_events(id,organisation_id,team_id,season_id) values ($1,$2,$3,$4)',[rosterEvent,org,team,season])
        await db.query('select public.calendar_event_participants($1,$2)',[rosterEvent,[adultMember]])
        const preview = async () => (await db.query('select public.preview_calendar_roster_email($1) as rows',[rosterEvent])).rows[0].rows
        assert.equal((await preview())[0].status,'eligible')
        const queueEmail = async (confirmed) => (await db.query('select public.queue_calendar_roster_email($1,$2,$3) as n',
            [rosterEvent,[adultMember],confirmed])).rows[0].n
        await assert.rejects(queueEmail(false),{code:'22023'})
        assert.equal(await queueEmail(true),1)
        assert.equal(await queueEmail(true),0)
        assert.equal((await preview())[0].status,'already_queued_or_invited')
        const claim=(await db.query('select * from public.claim_calendar_roster_email(25)')).rows[0]
        await db.query("update public.club_calendar_reminders set status='processing' where id=$1",[claim.job_id])
        assert.equal((await db.query('select public.calendar_roster_email_still_eligible($1) as allowed',[claim.job_id])).rows[0].allowed,true)
        await db.query("update public.club_calendar_reminders set status='dry_run' where id=$1",[claim.job_id])
        assert.equal((await respond(claim.token,'yes')).response,'yes')
        assert.equal((await respond(claim.token,'no')).response,'yes')
        assert.equal((await preview())[0].status,'responded')
        assert.equal(await queueEmail(true),0)
        await db.exec('update public.profiles set active=false')
        assert.equal(await canManage(), false)
    } finally {
        await db.close()
    }
})
