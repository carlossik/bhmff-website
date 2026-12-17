import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PGlite } from '@electric-sql/pglite'

const migration = await readFile(new URL('../../supabase/migrations/20261217000200_whatsapp_workspace_templates.sql', import.meta.url), 'utf8')

test('workspace review persistence denies direct access and deduplicates provider notices', async () => {
    const store = new PGlite()
    const orgA = '00000000-0000-0000-0000-000000000001'
    const orgB = '00000000-0000-0000-0000-000000000002'
    const actor = '00000000-0000-0000-0000-000000000003'
    try {
        await store.exec(`
            create role anon;
            create role authenticated;
            create role service_role bypassrls;
            create table public.organisations(id uuid primary key);
            create table public.organisation_whatsapp_connections(
                organisation_id uuid primary key, waba_id text, onboarding_mode text, phone_number_id text default '91'
            );
            create table public.organisation_whatsapp_replies(
                organisation_id uuid, phone_number_id text, sender_phone text, created_at timestamptz
            );
            grant select on public.organisation_whatsapp_connections to service_role;
        `)
        await store.exec(migration)
        await store.query('insert into public.organisations values ($1),($2)', [orgA, orgB])
        await store.query("insert into public.organisation_whatsapp_connections(organisation_id,waba_id,onboarding_mode) values ($1,'11','business_app')", [orgA])
        await assert.rejects(store.query("insert into public.organisation_whatsapp_connections(organisation_id,waba_id,onboarding_mode) values ($1,'11','business_app')", [orgB]), /another workspace/)
        const { rows } = await store.query(`insert into public.whatsapp_workspace_templates(organisation_id,waba_id,name,locale,draft)
            values ($1,'11','booking_confirmation','en_GB','{}') returning id`, [orgA])
        const id = rows[0].id
        await store.exec('set role authenticated')
        await assert.rejects(store.query('select * from public.whatsapp_workspace_templates'), /permission denied/)
        await assert.rejects(store.query('select * from public.whatsapp_template_review_events'), /permission denied/)
        await store.exec('reset role; set role service_role')
        const claim = (org, waba) => store.query('select * from public.claim_whatsapp_template_submission($1,$2,$3,1,$4)', [org,waba,id,actor])
        assert.equal((await claim(orgB,'11')).rows.length, 0)
        assert.equal((await claim(orgA,'12')).rows.length, 0)
        const attempts = await Promise.all([claim(orgA,'11'), claim(orgA,'11')])
        assert.equal(attempts.reduce((total, item) => total + item.rows.length, 0), 1)
        const audit = await store.query("select content_hash from public.whatsapp_template_review_events where source='submission'")
        assert.match(audit.rows[0].content_hash, /^[a-f0-9]{64}$/)
        await store.query(`update public.whatsapp_workspace_templates set local_state='submitted', provider_id='71', provider_state='APPROVED',
            synced_at='2026-12-16 12:00Z', observed_at='2026-12-16 12:00Z' where id=$1`, [id])
        const observe = (waba, key, at, state) => store.query(
            'select public.observe_whatsapp_template_review($1,$2,$3,$4,null,$5) as matched',
            [waba,'71',key.repeat(64),state,at])
        assert.equal((await observe('12','a','2026-12-16T13:00:00Z','REJECTED')).rows[0].matched, false)
        await observe('11','b','2026-12-16T11:00:00Z','REJECTED')
        const get = async () => (await store.query('select needs_sync,provider_state from public.whatsapp_workspace_templates where id=$1',[id])).rows[0]
        assert.deepEqual(await get(), {needs_sync:false,provider_state:'APPROVED'})
        await observe('11','c','2026-12-16T13:00:00Z','PAUSED')
        await observe('11','c','2026-12-16T13:00:00Z','PAUSED')
        assert.deepEqual(await get(), {needs_sync:true,provider_state:'APPROVED'})
        assert.equal((await store.query("select count(*)::int as total from public.whatsapp_template_review_events where source='webhook'")).rows[0].total, 2)
    } finally { await store.close() }
})
