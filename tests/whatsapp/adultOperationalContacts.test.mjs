import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { PGlite } from '@electric-sql/pglite'

const id = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
const [org, foreign, team, season, actor, staff, player, youth, fixture, opponent, template, message, recipient, delivery, operation] =
    Array.from({ length: 15 }, (_, index) => id(index + 1))
const number = '+447700900018'

async function withAdultContacts(work) {
    const db = new PGlite()
    const migration = path => readFile(new URL('../../supabase/migrations/' + path, import.meta.url), 'utf8')
    try {
        await db.exec(`
            create role anon; create role authenticated; create role service_role bypassrls;
            create schema auth;
            create function auth.uid() returns uuid language sql stable as
                $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
            create function calendar_can_manage(uuid,uuid) returns boolean language sql stable as $$ select true $$;
            create table organisations(id uuid primary key,status text,enabled_modules text[]);
            create table profiles(id uuid primary key,active boolean,full_name text);
            create table organisation_memberships(organisation_id uuid,user_id uuid,active boolean,role text);
            create table teams(id uuid primary key,organisation_id uuid,name text);
            create table club_team_seasons(organisation_id uuid,team_id uuid,season_id uuid,status text);
            create table club_calendar_coaches(organisation_id uuid,team_id uuid,user_id uuid);
            create table club_players(id uuid primary key,organisation_id uuid,active boolean,
                squad_age_classification text,first_name text,last_name text);
            create table club_squad_members(player_id uuid,organisation_id uuid,team_id uuid,season_id uuid,
                active boolean,registration_status text);
            create table club_opponents(id uuid primary key,organisation_id uuid,name text);
            create table club_fixtures(id uuid primary key,organisation_id uuid,team_id uuid,season_id uuid,
                opponent_id uuid,fixture_date date,kickoff_time time,home_away text,venue_name text,venue_address text,
                published boolean,status text);
            create table communication_contacts(id uuid primary key default gen_random_uuid(),organisation_id uuid,
                team_id uuid,subject_type text,subject_id uuid,display_name text,whatsapp_e164 text,phone_e164 text,
                active boolean default true,operational_whatsapp_enabled boolean default false,
                operational_email_enabled boolean,operational_sms_enabled boolean,updated_at timestamptz,email text,
                unique(organisation_id,id));
            create table club_calendar_guardians(contact_id uuid,player_id uuid,revoked_at timestamptz,
                verified_at timestamptz,verified_by uuid,whatsapp_phone text,email text);
            create table managed_whatsapp_inbound_bindings(phone_number_id text,waba_id text,organisation_id uuid,
                primary key(phone_number_id,waba_id,organisation_id));
            create table organisation_whatsapp_connections(phone_number_id text);
            create table whatsapp_workspace_templates(id uuid primary key,organisation_id uuid,waba_id text,
                revision integer,name text,locale text,local_state text,provider_id text,provider_state text,
                provider_category text,needs_sync boolean,synced_at timestamptz);
            create table communication_messages(id uuid primary key,organisation_id uuid,message_class text,
                source_type text,source_id uuid,body_template text);
            create table communication_recipients(id uuid primary key,organisation_id uuid,message_id uuid,
                contact_id uuid,player_id uuid,whatsapp_e164 text,phone_e164 text);
            create table communication_deliveries(id uuid primary key,organisation_id uuid,message_id uuid,
                recipient_id uuid,status text,provider text,channel text,provider_message_id text,
                whatsapp_phone_number_id text,whatsapp_waba_id text,whatsapp_template_name text,whatsapp_template_language text);
        `)
        await db.exec(await migration('20261220012700_managed_whatsapp_outbound_controls.sql'))
        await db.exec(await migration('20261220013300_adult_operational_contacts.sql'))
        await db.exec(await migration('20261220013500_verified_shared_whatsapp_contacts.sql'))
        await db.exec(`
            insert into organisations values ('${org}','active',array['Communications']),('${foreign}','active',array['Communications']);
            insert into profiles values ('${actor}',true,'Test Admin'),('${staff}',true,'Test Coach');
            insert into organisation_memberships values ('${org}','${actor}',true,'super_admin'),
                ('${org}','${staff}',true,'match_official');
            insert into teams values ('${team}','${org}','Internal Team');
            insert into club_team_seasons values ('${org}','${team}','${season}','active');
            insert into club_calendar_coaches values ('${org}','${team}','${staff}');
            insert into club_players values ('${player}','${org}',true,'adult','Adult','Player'),
                ('${youth}','${org}',true,'minor','Youth','Player');
            insert into club_squad_members values ('${player}','${org}','${team}','${season}',true,'registered'),
                ('${youth}','${org}','${team}','${season}',true,'registered');
            insert into club_opponents values ('${opponent}','${org}','Internal Opponent');
            insert into club_fixtures values ('${fixture}','${org}','${team}','${season}','${opponent}',
                current_date+1,'12:00','home','Test Venue','',true,'scheduled');
            insert into managed_whatsapp_inbound_bindings values ('20','10','${org}',true);
            insert into whatsapp_workspace_templates values ('${template}','${org}','10',1,'fixture_update',
                'en','submitted','100','APPROVED','UTILITY',false,now());
            insert into managed_whatsapp_template_authorisations
                (organisation_id,waba_id,phone_number_id,template_id,template_revision,approved_by)
                values ('${org}','10','20','${template}',1,'${actor}');
            grant update,select on communication_contacts to authenticated;
            set request.jwt.claim.sub to '${actor}';
            set role authenticated;
        `)
        await work(db, migration)
    } finally { await db.close() }
}

test('THQ-76 links adult identities, reuses contacts and revalidates the fixture at atomic claim', async () => {
    await withAdultContacts(async db => {
        const save = (kind, person, consent = 'grant', tenant = org) => db.query(
            'select save_adult_operational_contact($1,$2,$3,$4,$5,$6,$7,$8) as id',
            [tenant, team, season, kind, person, number, consent, true])
        const list = await db.query('select * from list_adult_operational_contacts($1,$2,$3)', [org, team, season])
        assert.deepEqual(list.rows.map(row => row.person_id), [player, staff])
        await assert.rejects(db.query('select * from list_adult_operational_contacts($1,$2,$3)', [foreign, team, season]), /cannot manage/)
        await assert.rejects(db.query('select save_adult_operational_contact($1,$2,$3,$4,$5,$6,$7,false)',
            [org, team, season, 'official', staff, number, 'grant']), /staff member is an adult/)
        await assert.rejects(save('player', youth), /no longer eligible/)
        await assert.rejects(save('player', player, 'grant', foreign), /cannot manage/)
        const contact = (await save('player', player)).rows[0].id
        assert.equal((await save('player', player, 'unchanged')).rows[0].id, contact)
        await assert.rejects(save('official', staff), /Review the current number associations/)
        await assert.rejects(db.query('update communication_contacts set operational_whatsapp_enabled=false where id=$1', [contact]), /Manage this contact/)
        const review = async () => (await db.query('select review_adult_operational_fixture($1,$2,$3,$4,$5,true) as ok',
            [org, fixture, contact, player, number])).rows[0].ok
        assert.equal(await review(), true)
        await db.exec(`reset role;
            insert into communication_messages values ('${message}','${org}','service','club_fixture_whatsapp_reminder','${fixture}','Fixture at noon');
            insert into communication_recipients values ('${recipient}','${org}','${message}','${contact}','${player}','${number}',null);
            insert into communication_deliveries values ('${delivery}','${org}','${message}','${recipient}','queued','meta','whatsapp',
                null,'20','10','fixture_update','en');`)
        const claim = async (deliveryId=delivery,contactId=contact,operationId=operation) => {
            await db.exec('set role service_role')
            try {
                return (await db.query('select claim_managed_whatsapp_dispatch($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) as ok',
                    [org, actor, operationId, deliveryId, contactId, '10', '20', number, template, 1, 'en'])).rows[0].ok
            } finally { await db.exec('reset role') }
        }
        await db.exec(`update club_squad_members set active=false where player_id='${player}'`)
        assert.equal(await claim(), false)
        await db.exec(`update club_squad_members set active=true where player_id='${player}';
            insert into managed_whatsapp_stop_events values ('20','stop','10','${number}',clock_timestamp());`)
        assert.equal(await claim(), false)
        await db.exec('set role authenticated')
        assert.equal(await review(), false)
        await save('player', player, 'unchanged')
        await db.exec('reset role')
        assert.equal(await claim(), false)
        await db.exec('set role authenticated')
        await save('player', player, 'grant')
        await save('player', player, 'withdraw')
        assert.equal(await review(), false)
        await db.exec('reset role')
        assert.equal(await claim(), false)
        await db.exec('set role authenticated')
        await save('player', player, 'grant')
        await db.exec('reset role')
        assert.equal(await claim(), true)
        assert.equal(await claim(), false)
        assert.equal((await db.query('select count(*)::int as count from managed_whatsapp_dispatch_claims')).rows[0].count, 1)

        // THQ-82 adds explicit evidence for all existing associations, without changing
        // the guardian's consent or the original player's participation.
        const guardian=id(20), newMessage=id(21), newRecipient=id(22), newDelivery=id(23), newOperation=id(24), otherStaff=id(25)
        await db.exec(`
            delete from managed_whatsapp_stop_events;
            insert into communication_contacts(id,organisation_id,team_id,subject_type,display_name,phone_e164,email)
                values ('${guardian}','${org}','${team}','guardian','Synthetic Guardian','${number}','guardian@example.invalid');
            insert into club_calendar_guardians values ('${guardian}','${youth}',null,now(),'${actor}','${number}','guardian@example.invalid');
            insert into profiles values ('${otherStaff}',true,'Another Coach');
            insert into organisation_memberships values ('${org}','${otherStaff}',true,'match_official');
            insert into club_calendar_coaches values ('${org}','${team}','${otherStaff}');
            set role authenticated;
        `)
        const scope = [org,team,season,'official',staff,number]
        const numberReview = async () => (await db.query('select review_adult_contact_phone($1,$2,$3,$4,$5,$6) as review',scope)).rows[0].review
        const saveReviewed = (token,consent='unchanged') => db.query(
            'select save_reviewed_adult_operational_contact($1,$2,$3,$4,$5,$6,$7,true,$8,$9,$10) as id',
            [...scope,consent,token,'shared_number','Contact review CR-0001'])
        await assert.rejects(db.query('select * from verified_whatsapp_contact_pairs'), /permission denied/)
        const reviewed = await numberReview()
        assert.equal(reviewed.associations.length,2)
        assert.equal(reviewed.associations.find(item=>item.id===guardian).guardianLinks,1)
        assert.equal(reviewed.associations.find(item=>item.id===guardian).whatsappEnabled,false)
        await assert.rejects(saveReviewed('stale'), /Review the current number associations/)
        const differentTarget = (await db.query('select review_adult_contact_phone($1,$2,$3,$4,$5,$6) as review',
            [org,team,season,'official',otherStaff,number])).rows[0].review
        assert.deepEqual(differentTarget.associations,reviewed.associations)
        assert.notEqual(differentTarget.token,reviewed.token)
        await assert.rejects(saveReviewed(differentTarget.token), /Review the current number associations/)
        await db.exec(`reset role; update organisation_memberships set role='competition_manager' where user_id='${actor}'; set role authenticated;`)
        assert.deepEqual(await numberReview(),{requiresClubAdmin:true})
        await assert.rejects(saveReviewed(reviewed.token), /active Club Admin/)
        await db.exec(`reset role; update organisation_memberships set role='super_admin' where user_id='${actor}'; set role authenticated;`)
        const staffContact=(await saveReviewed(reviewed.token)).rows[0].id
        const staffReview=async (shared=true)=>(await db.query('select review_adult_operational_fixture($1,$2,$3,null,$4,$5) as ok',
            [org,fixture,staffContact,number,shared])).rows[0].ok
        assert.equal(await staffReview(),false)
        assert.equal((await save('official',staff,'grant')).rows[0].id,staffContact)
        assert.equal(await staffReview(),true)
        assert.equal(await staffReview(false),false)
        await db.exec(`reset role;
            insert into communication_messages values ('${newMessage}','${org}','service','club_fixture_whatsapp_reminder','${fixture}','Fixture at noon');
            insert into communication_recipients values ('${newRecipient}','${org}','${newMessage}','${staffContact}',null,'${number}',null);
            insert into communication_deliveries values ('${newDelivery}','${org}','${newMessage}','${newRecipient}','queued','meta','whatsapp',
                 null,'20','10','fixture_update','en');`)
        assert.equal(await claim(newDelivery,staffContact,newOperation),false)
        await db.exec(`update communication_messages set body_template='Fixture at one' where id='${newMessage}';
            update club_calendar_guardians set verified_at=clock_timestamp() where contact_id='${guardian}';
            set role authenticated;`)
        assert.equal(await staffReview(),false)
        await assert.rejects(saveReviewed(reviewed.token),/Review the current number associations/)
        await saveReviewed((await numberReview()).token)
        assert.equal(await staffReview(),true)
        await db.exec(`reset role;
            insert into managed_whatsapp_stop_events values ('20','stop-after-sharing','10','${number}',clock_timestamp());
            set role authenticated;`)
        await save('official',staff,'grant')
        assert.equal(await staffReview(),false)
        await save('official',staff,'withdraw')
        await db.exec('reset role')
        assert.equal(await claim(newDelivery,staffContact,newOperation),false)
        assert.equal((await db.query('select count(*)::int as count from verified_whatsapp_contact_pairs')).rows[0].count,2)
        const savedGuardian=(await db.query(`select c.subject_type,c.operational_whatsapp_enabled,g.whatsapp_phone
            from communication_contacts c join club_calendar_guardians g on g.contact_id=c.id where c.id=$1`,[guardian])).rows[0]
        assert.deepEqual(savedGuardian,{subject_type:'guardian',operational_whatsapp_enabled:false,whatsapp_phone:number})
    })
})

test('THQ-82 staff with two guardians keeps consent separate through pre-claim recovery', async () => {
    await withAdultContacts(async (db, migration) => {
        await db.exec('reset role')
        const schema = await migration('20261220012800_managed_whatsapp_registration_outcomes.sql')
        await db.exec(schema.slice(schema.indexOf('create table public.managed_whatsapp_operations'),
            schema.indexOf('-- Resolve an active')))
        await db.exec(await migration('20261220013100_finance_whatsapp_dedicated_retry.sql'))
        const one = async (sql, args=[]) => (await db.query(sql,args)).rows[0]
        for (const [guardian, enabled] of [[id(41),false],[id(42),true]]) {
            await db.query("insert into communication_contacts(id,organisation_id,team_id,subject_type,phone_e164,operational_whatsapp_enabled) values ($1,$2,$3,'guardian',$4,$5)",[guardian,org,team,number,enabled])
            await db.query("insert into club_calendar_guardians values ($1,$2,null,now(),$3,$4,null)",[guardian,youth,actor,number])
        }
        const guardianSnapshot = () => one("select jsonb_agg(jsonb_build_array(c,g) order by c.id) as records from communication_contacts c join club_calendar_guardians g on g.contact_id=c.id")
        const before=await guardianSnapshot()
        await db.exec('set role authenticated')
        const scope=[org,team,season,'official',staff,number]
        const {review}=await one('select review_adult_contact_phone($1,$2,$3,$4,$5,$6) as review',scope)
        const {contact}=await one("select save_reviewed_adult_operational_contact($1,$2,$3,$4,$5,$6,'grant',true,$7,'shared_number','Synthetic review') as contact",[...scope,review.token])
        await db.exec('reset role')
        const reserve=async (hash='a',tenant=org)=>(await one('select reserve_managed_whatsapp_operation($1,$2,$3,$4,$5) as r',[tenant,actor,operation,contact,hash.repeat(64)])).r
        const claim=async ()=>(await one("select claim_managed_whatsapp_dispatch($1,$2,$3,$4,$5,'10','20',$6,$7,1,'en') as ok",[org,actor,operation,delivery,contact,number,template])).ok
        await db.exec('set role service_role')
        assert.equal((await reserve()).state,'reserved')
        assert.equal((await reserve('b')).state,'conflict')
        assert.equal((await reserve('a',foreign)).state,'denied')
        assert.deepEqual(await reserve(),{state:'replay',messageId:null,deliveryStatus:null})
        await db.exec('reset role')
        const insert = async () => db.query("insert into communication_messages values ($1,$2,'service','club_fixture_whatsapp_reminder',$3,'Test')",[operation,org,fixture])
        await insert()
        await assert.rejects(insert(),/duplicate key/)
        await db.query('insert into communication_recipients values ($1,$2,$3,$4,null,$5,null)',[recipient,org,operation,contact,number])
        await db.query("insert into communication_deliveries values ($1,$2,$3,$4,'queued','meta','whatsapp',null,'20','10','fixture_update','en')",[delivery,org,operation,recipient])
        for(const mutation of [
            "insert into managed_whatsapp_stop_events values ('20','stop','10','"+number+"',now())",
            'update managed_whatsapp_recipient_permissions set revoked_at=now()',
            'update club_calendar_guardians set revoked_at=now()',
            'delete from verified_whatsapp_contact_pairs',
        ]) {
            await db.exec('begin; '+mutation+'; set local role service_role')
            assert.equal(await claim(),false,mutation)
            await db.exec('rollback')
        }
        await db.exec('set role service_role')
        assert.equal(await claim(),true)
        assert.equal(await claim(),false)
        assert.equal((await reserve()).deliveryStatus,'queued')
        await db.exec("reset role; update communication_deliveries set status='accepted'; set role service_role")
        assert.deepEqual(await reserve(),{state:'replay',messageId:operation,deliveryStatus:'accepted'})
        await db.exec('reset role')
        assert.deepEqual(await guardianSnapshot(),before)
    })
})
