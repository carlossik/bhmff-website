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
                id uuid primary key default gen_random_uuid(),token_hash text,response text,responded_at timestamptz,status text default 'accepted',error_message text,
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
        await db.exec('alter table public.communication_contacts add column display_name text')
        await db.exec(migration)
        await db.exec(followups)
        await db.exec(await readFile(new URL('../../supabase/migrations/20261220000700_calendar_rsvp_deadlines.sql', import.meta.url), 'utf8'))
        await db.exec(await readFile(new URL('../../supabase/migrations/20261220000800_calendar_rsvp_history.sql', import.meta.url), 'utf8'))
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
        await db.exec(await readFile(new URL('../../supabase/migrations/20261220001100_calendar_email_broadcast_preview.sql', import.meta.url), 'utf8'))
        const previewEmail = async eventId =>
            (await db.query('select public.preview_calendar_email_broadcast($1) as audience', [eventId])).rows[0].audience
        await assert.rejects(previewEmail(otherOrg), { code: '42501' })
        const audience = await previewEmail(event)
        assert.equal(audience.length, 2)
        assert.equal(audience.find(contact => contact.contactId === guardian).eligibility, 'eligible')
        assert.equal(audience.find(contact => contact.contactId === direct).eligibility, 'recipient_not_verified')
        assert.equal(audience.some(contact => Object.hasOwn(contact, 'email')), false)
        await db.query('update communication_contacts set operational_email_enabled=false where id=$1', [guardian])
        assert.equal((await previewEmail(event)).find(contact => contact.contactId === guardian).eligibility, 'email_not_permitted')
        await db.query('update communication_contacts set operational_email_enabled=true where id=$1', [guardian])
        await db.exec('alter table public.club_players add column active boolean not null default true')
        await db.exec('alter table public.club_players add column last_name text')
        await db.exec(await readFile(new URL('../../supabase/migrations/20261220001300_calendar_event_participants.sql', import.meta.url), 'utf8'))
        const participants = async (eventId, players = null) =>
            (await db.query('select public.calendar_event_participants($1,$2) as roster', [eventId, players])).rows[0].roster
        await assert.rejects(participants(otherOrg), { code: '42501' })
        await assert.rejects(participants(event, [otherOrg]), { code: '22023' })
        assert.equal((await participants(event, [id(10), id(10), id(11)])).filter(row => row.selected).length, 2)
        assert.equal((await participants(event, [id(11)])).filter(row => row.selected)[0].id, id(11))
        await verify(guardian, true)
        assert.equal((await participants(event)).find(row => row.id === id(10)).guardianCount, 0)
        assert.equal((await participants(event)).find(row => row.id === id(11)).guardianCount, 1)
        await verify(guardian)
        assert.equal((await db.query("select has_table_privilege('authenticated', 'public.club_calendar_event_participants', 'select') allowed")).rows[0].allowed, false)
        const firstToken = 'a'.repeat(64), secondToken = 'b'.repeat(64)
        await db.query(`insert into club_calendar_reminders(event_id,contact_id,channel,squad_member_id,token_hash)
            values ($1,$2,'email',$3,md5($5)),($1,$2,'email',$4,md5($6))`, [event, guardian, id(10), id(11), firstToken, secondToken])
        await assert.rejects(db.query('insert into club_calendar_reminders(event_id,contact_id,channel,squad_member_id) values ($1,$2,$3,$4)',
            [event, guardian, 'email', id(10)]), { code: '23505' })
        const respond = async (token, response = null) =>
            (await db.query('select public.calendar_rsvp($1,$2) as result', [token, response])).rows[0].result
        assert.equal((await respond(firstToken,'no')).playerName, 'First')
        assert.equal((await respond(firstToken,'no')).response, 'no')
        const history = (await db.query('select * from public.get_calendar_rsvp_history($1) as history', [event])).rows[0].history
        assert.equal(history.length, 1)
        assert.equal(history[0].previousResponse, null)
        assert.equal(history[0].response, 'no')
        assert.equal(history[0].playerName, 'First')
        await assert.rejects(db.query('select public.get_calendar_rsvp_history($1)', [otherOrg]), {code: '42501'})

        assert.equal((await respond(secondToken)).response, null)
        await db.query('update public.club_calendar_events set rsvp_cutoff_minutes=2880 where id=$1',[event])
        assert.ok(Date.parse((await respond(secondToken)).responseDeadline) < Date.now())
        await assert.rejects(respond(secondToken,'yes'), /no longer accepting replies/)
        assert.equal((await db.query('select public.queue_calendar_rsvp_followups($1) as queued',[event])).rows[0].queued,0)
        await db.query('update public.club_calendar_events set rsvp_cutoff_minutes=0 where id=$1',[event])
        const queue = async (eventId = event) =>
            (await db.query('select public.queue_calendar_rsvp_followups($1) as total', [eventId])).rows[0].total
        await assert.rejects(queue(id(88)), { code:'42501' })
        await db.exec(await readFile(new URL('../../supabase/migrations/20261220001000_selected_calendar_rsvp_followups.sql', import.meta.url), 'utf8'))
        const queueSelected = async (keys, eventId = event) =>
            (await db.query('select public.queue_selected_calendar_rsvp_followups($1,$2) as total', [eventId, keys])).rows[0].total
        await assert.rejects(queueSelected([id(11)], otherOrg), { code: '42501' })
        await assert.rejects(queueSelected([]), { code: '22023' })
        assert.equal(await queueSelected([id(10), otherOrg]), 0)
        assert.equal(await queueSelected([id(11), id(11)]), 1)
        assert.equal(await queueSelected([id(11)]), 0)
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
        await db.exec('update teams set age_group = null')
        assert.equal(await allowed(direct), false)
        await db.exec("update teams set age_group = 'Vets'")
        assert.equal(await allowed(direct), true)
        assert.equal(await allowed(otherOrg), false)
        await db.exec("update teams set age_group='Under-16'")
        await verify(guardian)
        await db.query('select public.verify_calendar_guardian($1,$2,false)', [guardian, sibling])
        await db.exec('create table public.organisation_whatsapp_connections(organisation_id uuid, waba_id text, phone_number_id text)')
        await db.query('insert into public.organisation_whatsapp_connections values ($1,$2,$3)',[org,'70001','80001'])
        await db.exec(await readFile(new URL('../../supabase/migrations/20261220000900_calendar_whatsapp_responses.sql', import.meta.url), 'utf8'))
        await db.exec(await readFile(new URL('../../supabase/migrations/20261220001400_canonical_calendar_rsvp.sql', import.meta.url), 'utf8'))
        assert.equal((await respond(firstToken)).response, 'no')
        assert.equal((await respond(secondToken)).response, 'yes')
        const secondGuardian = id(44), secondGuardianToken = 'd'.repeat(64)
        await db.query(`insert into communication_contacts(id,organisation_id,team_id,active,subject_type,email,operational_email_enabled)
            values ($1,$2,$3,true,'guardian','second@example.invalid',true)`, [secondGuardian, org, team])
        await verify(secondGuardian)
        await db.query(`insert into club_calendar_reminders(event_id,contact_id,channel,squad_member_id,token_hash)
            values ($1,$2,'email',$3,md5($4))`, [event, secondGuardian, id(10), secondGuardianToken])
        assert.equal((await respond(secondGuardianToken)).response, 'no')
        assert.equal((await respond(secondGuardianToken, 'maybe')).response, 'maybe')
        assert.equal((await respond(firstToken)).response, 'maybe')
        assert.equal((await respond(secondToken)).response, 'yes')
        assert.equal((await db.query('select count(*)::int n from club_calendar_current_rsvps')).rows[0].n, 2)
        await verify(secondGuardian, true)
        assert.equal(await respond(secondGuardianToken, 'no'), null)
        assert.equal((await db.query("select has_table_privilege('authenticated','public.club_calendar_current_rsvps','SELECT') allowed")).rows[0].allowed, false)
        await db.exec("update club_calendar_current_rsvps set responded_at=now()-interval '1 minute'")
        const whatsappToken = 'c'.repeat(64)
        await db.query(`insert into club_calendar_reminders(event_id,contact_id,channel,squad_member_id,token_hash)
            values ($1,$2,'whatsapp',$3,md5($4))`,[event,guardian,id(10),whatsappToken])
        const meta = async (message, secondsAgo, response, sender = '+447700900126', waba = '70001') =>
            (await db.query("select public.record_calendar_whatsapp_response($1,'80001',$2,$3,now()-make_interval(secs=>$4),$5,$6) as recorded",
                [waba,sender,message,secondsAgo,whatsappToken,response])).rows[0].recorded
        assert.equal(await meta('unknown-waba',5,'yes','+447700900126','99999'),false)
        assert.equal(await meta('unknown-sender',5,'yes','+447700900666'),false)
        assert.equal(await meta('first',5,'yes'),true)
        assert.equal(await meta('first',5,'no'),false)
        assert.equal(await meta('stale',6,'no'),false)
        assert.equal(await meta('second',1,'maybe'),true)
        assert.equal((await respond(firstToken)).response,'maybe')
        assert.equal((await respond(secondToken)).response,'yes')
        assert.equal((await db.query("select count(*)::int n from public.club_calendar_rsvp_history where source='whatsapp'")).rows[0].n,2)
        await db.exec(await readFile(new URL('../../supabase/migrations/20261220001500_calendar_canonical_followups.sql', import.meta.url), 'utf8'))
        const summary = (await db.query('select public.get_calendar_responses($1) as responses', [event])).rows[0].responses
        assert.ok(summary.filter(row => row.playerId === id(10)).length >= 2)
        assert.ok(summary.filter(row => row.playerId === id(10)).every(row => row.response === 'maybe' && row.responseSource === 'whatsapp'))
        assert.equal(await queue(), 0)
        await verify(secondGuardian)
        const maybe = async eventId =>
            (await db.query('select public.queue_calendar_maybe_followups($1) as count', [eventId])).rows[0].count
        await assert.rejects(maybe(otherOrg), { code: '42501' })
        await db.query(`insert into public.club_calendar_rsvp_followups(event_id,invitation_id,recipient_key,requested_by,status)
            select event_id,id,squad_member_id,$3,'accepted' from public.club_calendar_reminders
            where event_id=$1 and squad_member_id=$2 and channel='email' limit 1`, [event,id(10),id(99)])
        assert.equal(await maybe(event), 0, 'legacy deduplication blocks a later Maybe')
        await db.exec(await readFile(new URL('../../supabase/migrations/20261220001600_calendar_reminder_category_deduplication.sql', import.meta.url), 'utf8'))
        assert.equal(await maybe(event), 1, 'a previously reminded child can receive one Maybe reminder')
        assert.equal(await maybe(event), 0)
        const pendingMaybe = (await db.query("select invitation_id from club_calendar_rsvp_followups where reminder_kind='maybe'")).rows[0]
        const maybeEligible = async () => (await db.query("select public.calendar_followup_eligible($1,'maybe') as eligible",
            [pendingMaybe.invitation_id])).rows[0].eligible
        assert.equal(await maybeEligible(), true)
        assert.equal((await respond(secondGuardianToken,'yes')).response, 'yes')
        assert.equal(await maybeEligible(), false)
        assert.equal(await meta('delayed-after-web',30,'no'),false)
        assert.equal((await respond(firstToken)).response,'yes')
        await verify(guardian,true)
        assert.equal(await meta('revoked',0,'yes'),false)
        await verify(guardian)
        await db.exec(await readFile(new URL('../../supabase/migrations/20261220002000_calendar_first_valid_rsvp.sql', import.meta.url), 'utf8'))
        const current = async () => (await db.query(
            'select response,source from club_calendar_current_rsvps where event_id=$1 and squad_member_id=$2', [event,id(10)],
        )).rows[0]
        const resetChild = async () => {
            await db.query('delete from club_calendar_current_rsvps where event_id=$1 and squad_member_id=$2',[event,id(10)])
            await db.query('update club_calendar_reminders set response=null where event_id=$1 and squad_member_id=$2',[event,id(10)])
            await db.exec('delete from club_calendar_whatsapp_response_receipts')
        }
        assert.equal((await respond(firstToken)).alreadyResponded,true)
        assert.equal((await respond(firstToken,'no')).response,'yes')
        await resetChild()
        assert.equal((await respond(firstToken,'no')).alreadyResponded,false)
        assert.equal(await meta('after-first-email',1,'yes'),false)
        assert.equal((await respond(secondGuardianToken,'yes')).alreadyResponded,true)
        assert.deepEqual(await current(),{response:'no',source:'web'})
        assert.equal((await respond(secondToken)).response,'yes')

        await resetChild()
        assert.equal(await meta('first-whatsapp',1,'maybe'),true)
        assert.equal((await respond(firstToken,'yes')).response,'maybe')
        assert.equal(await meta('second-whatsapp',0,'no'),false)
        assert.deepEqual(await current(),{response:'maybe',source:'whatsapp'})

        await resetChild()
        const simultaneous = await Promise.all([respond(firstToken,'yes'),respond(secondGuardianToken,'no')])
        assert.equal(simultaneous.filter(result => !result.alreadyResponded).length,1)
        assert.equal(new Set(simultaneous.map(result => result.response)).size,1)
        const override = (eventId, memberId, reason) => db.query(
            "select public.override_calendar_participant_rsvp($1,$2,'maybe',$3)",[eventId,memberId,reason])
        await assert.rejects(override(otherOrg,id(10),'Synthetic reason'),{code:'42501'})
        await assert.rejects(override(event,id(10),''),{code:'22023'})
        await override(event,id(10),'Synthetic reason')
        assert.deepEqual(await current(),{response:'maybe',source:'admin'})
        assert.equal((await db.query("select count(*)::int n from club_calendar_rsvp_history where source='admin' and actor_user_id=$1 and override_reason='Synthetic reason'",[id(99)])).rows[0].n,1)
        assert.equal((await respond(firstToken,'no')).response,'maybe')

        assert.equal((await db.query("select has_function_privilege('authenticated','public.record_calendar_whatsapp_response(text,text,text,text,timestamptz,text,text)','execute') allowed")).rows[0].allowed,false)
        await db.exec('set role authenticated')
        await assert.rejects(db.query('select * from public.club_calendar_guardians'), { code: '42501' })
        await assert.rejects(allowed(guardian), { code: '42501' })
        await db.exec(`
            reset role;
            alter table public.organisations add column organisation_type text not null default 'club';
            create table public.profiles(id uuid primary key, active boolean not null);
            create table public.organisation_memberships(organisation_id uuid, user_id uuid, active boolean, role text);
            create table public.club_calendar_coaches(organisation_id uuid, team_id uuid, user_id uuid);
            insert into public.profiles values ('${id(99)}',true);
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
            alter table public.club_players add column squad_age_classification text;
            create function extensions.gen_random_bytes(integer) returns bytea language sql as $$ select decode(md5(gen_random_uuid()::text) || md5(gen_random_uuid()::text),'hex') $$;
        `)
        await db.exec(await readFile(new URL('../../supabase/migrations/20261220002100_calendar_roster_email_queue.sql', import.meta.url), 'utf8'))
        await db.query('insert into club_calendar_events(id,organisation_id,team_id,season_id) values ($1,$2,$3,$4)',[id(45),org,team,season])
        await db.query('select public.calendar_event_participants($1,$2)',[id(45),[id(10),id(11)]])
        const enqueue = async (members, confirmed=true) => (await db.query(
            'select public.queue_calendar_roster_email($1,$2,$3) as n',[id(45),members,confirmed])).rows[0].n
        await assert.rejects(enqueue([id(10)],false),{code:'22023'})
        await assert.rejects(enqueue([otherOrg]),{code:'22023'})
        assert.equal(await enqueue([id(10),id(10)]),2, 'each of two verified guardians is queued once')
        assert.equal(await enqueue([id(10)]),0)
        const claims = (await db.query('select job_id from public.claim_calendar_roster_email(25)')).rows
        assert.equal(claims.length,2)
        for (const claim of claims) {
            assert.equal((await db.query('select squad_member_id from public.club_calendar_reminders where id=$1',[claim.job_id])).rows[0].squad_member_id,id(10))
        }
        assert.equal((await db.query('select job_id from public.claim_calendar_roster_email(25)')).rows.length,0)
        assert.equal((await db.query("select has_function_privilege('authenticated','public.claim_calendar_roster_email(integer)','EXECUTE') allowed")).rows[0].allowed,false)
        await db.exec('update public.profiles set active=false')
        assert.equal(await canManage(), false)
    } finally {
        await db.close()
    }
})
