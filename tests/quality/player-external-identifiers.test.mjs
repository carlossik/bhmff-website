import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { PGlite } from '@electric-sql/pglite'

test('REG-016 preserves optional identifiers, isolates tenants and keeps conflicts for review', async () => {
    const db = new PGlite()
    const uuid = n => '00000000-0000-4000-8000-' + String(n).padStart(12,'0')
    const [org,otherOrg,team,otherTeam,admin,outsider,player,second,member,otherMember,link,first,duplicate,unknown,auto,autoPlayer,autoMember] =
        Array.from({ length:17 }, (_, index) => uuid(index+1))
    const secret = 'a'.repeat(64)
    try {
        await db.exec(`
            create role anon;
            create role authenticated;
            create role service_role;
            create schema auth;
            create schema extensions;
            create table auth.users(id uuid primary key);
            create function auth.uid() returns uuid language sql stable as
                'select nullif(current_setting(''test.user'',true),'''')::uuid';
            create function extensions.digest(text,text) returns bytea language sql immutable as 'select convert_to($1,''UTF8'')';
            create table public.organisations(id uuid primary key,sport text,organisation_type text);
            create table public.organisation_memberships(organisation_id uuid,user_id uuid,active boolean,role text);
            create table public.profiles(id uuid primary key,active boolean);
            create table public.teams(id uuid primary key,organisation_id uuid,name text);
            create table public.club_players(id uuid primary key);
            create table public.club_squad_members(id uuid primary key,organisation_id uuid,team_id uuid,player_id uuid);
            create table public.club_registration_links(id uuid primary key,organisation_id uuid,team_id uuid,season_id uuid,
                token_hash bytea,revoked_at timestamptz,expires_at timestamptz);
            create table public.club_registration_submissions(id uuid primary key,link_id uuid,member_id uuid);
            create function public.calendar_is_admin(uuid) returns boolean language sql stable as
                'select auth.uid()=''${admin}''::uuid and $1=''${org}''::uuid';
            create function public.calendar_can_manage(uuid,uuid) returns boolean language sql stable as
                'select public.calendar_is_admin($1) and $2=''${team}''::uuid';
            create function public.club_registration_pilot_enabled(uuid) returns boolean language sql stable as 'select true';
            create function public.club_registration_scope_active(uuid,uuid,uuid) returns boolean language sql stable as 'select true';
        `)
        await db.exec(await readFile(new URL('../../supabase/migrations/20261220006800_player_external_identifiers.sql',import.meta.url),'utf8'))
        await db.exec(`
            insert into auth.users values ('${admin}'),('${outsider}');
            insert into profiles values ('${admin}',true),('${outsider}',true);
            insert into organisation_memberships values ('${org}','${admin}',true,'super_admin'),('${org}','${outsider}',true,'match_official'),('${otherOrg}','${admin}',true,'super_admin');
            insert into organisations values ('${org}','Football','club'),('${otherOrg}','basketball','club');
            insert into teams values ('${team}','${org}','Football Team'),('${otherTeam}','${otherOrg}','Basketball Team');
            insert into club_player_identifier_settings values ('${org}','fa-fan',true),('${otherOrg}','fa-fan',true);
            insert into club_players values ('${player}'),('${second}'),('${autoPlayer}');
            insert into club_squad_members values ('${member}','${org}','${team}','${player}'),
                ('${otherMember}','${org}','${team}','${second}'),('${autoMember}','${org}','${team}','${autoPlayer}');
            insert into club_registration_links values ('${link}','${org}','${team}',null,
                extensions.digest('${secret}','sha256'),null,now()+interval '1 hour');
            begin;
            insert into club_registration_submissions values ('${first}','${link}',null),('${duplicate}','${link}',null),
                ('${unknown}','${link}',null),('${auto}','${link}','${autoMember}');
            select public.capture_registration_external_identifier('${first}','${secret}','001234');
            select public.capture_registration_external_identifier('${duplicate}','${secret}','001234');
            select public.capture_registration_external_identifier('${unknown}','${secret}',null);
            select public.capture_registration_external_identifier('${auto}','${secret}','ABC007');
            update club_registration_submissions set member_id='${member}' where id='${first}';
            update club_registration_submissions set member_id='${otherMember}' where id='${duplicate}';
            commit;
            select public.capture_registration_external_identifier('${unknown}','${secret}','REPLAY001');
            set "test.user"='${admin}';
            set role authenticated;
        `)
        const read = async (fn, params) => (await db.query('select public.' + fn + '(' + params.map((_,i)=>'$'+(i+1)).join(',') + ') as result', params)).rows[0].result
        assert.equal((await read('read_squad_external_identifier',[org,member])).value,'001234')
        assert.equal((await read('read_squad_external_identifier',[org,autoMember])).value,'ABC007')
        assert.equal((await read('read_squad_external_identifier',[org,otherMember])).value,null)
        assert.equal((await read('read_registration_external_identifier',[org,duplicate])).conflict,true)
        assert.equal(await read('read_registration_external_identifier',[org,unknown]),null)
        await assert.rejects(read('save_squad_external_identifier',[org,otherMember,'001234',true]),/already assigned/)
        await read('save_squad_external_identifier',[org,member,'001234',true])
        assert.equal((await read('read_squad_external_identifier',[org,member])).checked,true)
        await read('save_squad_external_identifier',[org,member,'000567',false])
        assert.equal((await read('read_squad_external_identifier',[org,member])).checked,false)
        assert.equal(await read('team_player_identifier_scheme',[otherOrg,otherTeam]),null)
        assert.deepEqual((await read('player_identifier_settings',[otherOrg])).schemes,[])
        await assert.rejects(db.query('select public.set_player_identifier_settings($1,$2,$3,$4::jsonb)',
            [otherOrg,'fa-fan',true,'[]']),/compatible scheme/)
        assert.equal((await read('player_identifier_settings',[org])).enabled,true)
        await db.query('select public.set_player_identifier_settings($1,$2,$3,$4::jsonb)',
            [org,'fa-fan',false,JSON.stringify([{id:team,enabled:true}])])
        assert.equal((await read('team_player_identifier_scheme',[org,team])).code,'fa-fan')
        await db.query('select public.set_player_identifier_settings($1,$2,$3,$4::jsonb)',[org,'fa-fan',false,'[]'])
        assert.equal(await read('team_player_identifier_scheme',[org,team]),null)
        await assert.rejects(db.query('select public.set_player_identifier_settings($1,$2,$3,$4::jsonb)',
            [org,'fa-fan',true,JSON.stringify([{id:otherTeam,enabled:true}])]),/valid teams/)
        await db.query('select public.set_player_identifier_settings($1,$2,$3,$4::jsonb)',[org,'fa-fan',true,'[]'])
        await db.exec(`reset role; set "test.user"='${outsider}'; set role authenticated;`)
        assert.equal(await read('read_squad_external_identifier',[org,member]),null)
        await assert.rejects(db.query('select public.set_player_identifier_settings($1,$2,$3,$4::jsonb)',[org,'fa-fan',true,'[]']),/Only an authorised/)
        await assert.rejects(read('save_squad_external_identifier',[org,member,'OTHER',true]))
        await assert.rejects(db.query('select * from public.player_external_identifiers'),/permission denied/)
        await db.exec('reset role; set role anon;')
        assert.equal((await read('registration_player_identifier_scheme',[secret])).code,'fa-fan')
        assert.equal(await read('registration_player_identifier_scheme',['bad-token']),null)
        await assert.rejects(db.query('select * from public.registration_player_identifiers'),/permission denied/)
    } finally {
        await db.close()
    }
})
