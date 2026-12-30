import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PGlite } from '@electric-sql/pglite'

test('shared sender correlates explicit replies while dedicated sender routes independently', async () => {
    const db = new PGlite()
    const id = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
    const [a, b, customer] = [1, 2, 3].map(id)
    const sender = '+447700900001'
    try {
        await db.exec(`
            create role anon; create role authenticated; create role service_role bypassrls;
            create table organisations (id uuid primary key, status text default 'active');
            create table organisation_whatsapp_connections (organisation_id uuid, waba_id text, phone_number_id text unique);
            create table communication_messages (id uuid primary key, organisation_id uuid);
            create table communication_recipients (id uuid primary key, message_id uuid, organisation_id uuid,
                whatsapp_e164 text, phone_e164 text);
            create table communication_deliveries (id uuid primary key, message_id uuid, recipient_id uuid,
                organisation_id uuid, provider text, channel text, whatsapp_phone_number_id text, provider_message_id text);
            create table organisation_whatsapp_replies (phone_number_id text, provider_message_id text,
                organisation_id uuid, sender_phone text, body text, primary key(phone_number_id,provider_message_id));
        `)
        await db.exec(await readFile(new URL('../../supabase/migrations/20261220012600_managed_whatsapp_inbound_routing.sql', import.meta.url), 'utf8'))
        await db.exec(await readFile(new URL('../../supabase/migrations/20261220013200_exact_managed_whatsapp_sender.sql', import.meta.url), 'utf8'))
        await db.query('insert into organisations(id) values ($1),($2),($3)', [a,b,customer])
        await db.query("insert into managed_whatsapp_inbound_bindings values ($1,'10','20'),($2,'10','20')", [a,b])
        await db.query("insert into organisation_whatsapp_connections values ($1,'11','21')", [customer])
        const delivery = async (n, org, replyId, recipientOrg = org, waba = '10') => {
            await db.query('insert into communication_messages values ($1,$2)', [id(n),org])
            await db.query('insert into communication_recipients values ($1,$2,$3,$4,null)', [id(n+1),id(n),recipientOrg,sender])
            await db.query("insert into communication_deliveries values ($1,$2,$3,$4,'meta','whatsapp','20',$5,$6)",
                [id(n+2),id(n),id(n+1),org,replyId,waba])
        }
        await delivery(10,a,'out-a')
        await delivery(20,b,'out-b')
        await delivery(30,b,'foreign-recipient',a)
        await delivery(40,a,'collision')
        await delivery(50,b,'collision')
        await delivery(60,b,'old-waba',b,'12')
        await delivery(70,b,'unknown-waba',b,null)
        const at = '2026-01-01T00:00:00Z'
        const route = async (incoming, context, phone = '20', waba = '10', from = sender, timestamp = at, media = null) =>
            (await db.query('select route_workspace_whatsapp_reply($1,$2,$3,$4,$5,$6,$7,$8,$9) as result',
                [waba,phone,incoming,context,from,'Synthetic reply',timestamp,media,media ? '123' : null])).rows[0].result
        await db.exec('set role authenticated')
        await assert.rejects(route('forged','out-a'), /permission denied/)
        await assert.rejects(db.query('select * from managed_whatsapp_inbound_receipts'), /permission denied/)
        await db.exec('reset role; set role service_role')
        assert.equal(await route('in-a','out-a'), 'routed')
        assert.equal(await route('in-a','out-b'), 'duplicate')
        assert.equal(await route('in-b','out-b'), 'routed')
        assert.equal(await route('untargeted',null), 'missing_context')
        assert.equal(await route('untargeted','out-a'), 'duplicate')
        assert.equal(await route('collision','collision'), 'ambiguous')
        assert.equal(await route('forged-recipient','foreign-recipient'), 'unmatched')
        assert.equal(await route('wrong-sender','out-a','20','10','+447700900002'), 'unmatched')
        assert.equal(await route('wrong-waba','out-a','20','12'), 'ambiguous')
        assert.equal(await route('old-binding','old-waba'), 'unmatched')
        assert.equal(await route('unknown-binding','unknown-waba'), 'unmatched')
        assert.equal(await route('dedicated-wrong-waba',null,'21','10'), 'ignored')
        assert.equal(await route('dedicated',null,'21','11',sender,'2999-01-01T00:00:00Z','document'), 'routed')
        assert.equal(await route('dedicated',null,'21','11'), 'duplicate')
        await db.exec('reset role')
        assert.deepEqual((await db.query('select provider_message_id, organisation_id from organisation_whatsapp_replies order by 1')).rows, [
            { provider_message_id:'dedicated', organisation_id:customer },
            { provider_message_id:'in-a', organisation_id:a },
            { provider_message_id:'in-b', organisation_id:b },
        ])
        assert.deepEqual((await db.query("select delivery_id from managed_whatsapp_inbound_receipts where disposition='routed' order by 1")).rows,
            [{delivery_id:id(12)},{delivery_id:id(22)}])
        assert.equal((await db.query("select count(*)::int as total from managed_whatsapp_inbound_receipts where disposition<>'routed' and delivery_id is not null")).rows[0].total, 0)
        const stored = (await db.query('select historical_waba_id, provider_received_at, media_type, provider_media_id from organisation_whatsapp_replies where provider_message_id=$1', ['dedicated'])).rows[0]
        assert.equal(stored.historical_waba_id, '11')
        assert.equal(new Date(stored.provider_received_at).toISOString(), '2026-01-01T00:00:00.000Z')
        assert.equal(stored.media_type, 'document')
        assert.equal(stored.provider_media_id, '123')
        await db.query("update organisation_whatsapp_connections set waba_id='13' where organisation_id=$1", [customer])
        assert.equal((await db.query("select historical_waba_id from organisation_whatsapp_replies where provider_message_id='dedicated'")).rows[0].historical_waba_id, '11')
    } finally {
        await db.close()
    }
})
