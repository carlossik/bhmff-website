import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { PGlite } from '@electric-sql/pglite'
import { validateDocuments } from '../../supabase/functions/platform-customer-communications/documents.ts'

const migration = await readFile(new URL('../../supabase/migrations/20261212000100_platform_customer_communications.sql', import.meta.url), 'utf8')
const senderReservation = await readFile(new URL('../../supabase/migrations/20261214000100_reserve_platform_whatsapp_sender.sql', import.meta.url), 'utf8')
const whatsappDiagnostics = await readFile(new URL('../../supabase/migrations/20261215000100_platform_whatsapp_failure_diagnostics.sql', import.meta.url), 'utf8')
const composerRecipients = await readFile(new URL('../../supabase/migrations/20261215000200_platform_composer_recipients.sql', import.meta.url), 'utf8')
const pdf = Buffer.from('%PDF-1.7\n%%EOF').toString('base64')
// Synthetic ZIP with the two required Word package entries.
const docx = 'UEsDBBQAAAAIAFi4jF1E0CGIDgAAAAwAAAATAAAAW0NvbnRlbnRfVHlwZXNdLnhtbLMprswryUgtyUzWtwMAUEsDBBQAAAAIAFi4jF1E0CGIDgAAAAwAAAARAAAAd29yZC9kb2N1bWVudC54bWyzKa7MK8lILclM1rcDAFBLAQIUABQAAAAIAFi4jF1E0CGIDgAAAAwAAAATAAAAAAAAAAAAAAAAAAAAAABbQ29udGVudF9UeXBlc10ueG1sUEsBAhQAFAAAAAgAWLiMXUTQIYgOAAAADAAAABEAAAAAAAAAAAAAAAAAPwAAAHdvcmQvZG9jdW1lbnQueG1sUEsFBgAAAAACAAIAgAAAAHwAAAAAAA=='

test('customer documents enforce type, count and overall size', () => {
    assert.equal(validateDocuments([{ filename: 'GDPR pack.pdf', content: pdf }, { filename: 'Guide.docx', content: docx }]).length, 2)
    assert.throws(() => validateDocuments([{ filename: '../GDPR.pdf', content: pdf }]), /Invalid document/)
    assert.throws(() => validateDocuments([{ filename: 'GDPR.docx', content: pdf }]), /valid PDF or Word/)
    assert.throws(() => validateDocuments(Array(6).fill({ filename: 'GDPR.pdf', content: pdf })), /five documents/)
    const oversized = Buffer.from('%PDF-1.7\n' + ' '.repeat(5 * 1024 * 1024) + '%%EOF').toString('base64')
    assert.throws(() => validateDocuments([{ filename: 'GDPR.pdf', content: oversized }]), /5 MiB/)
})

test('the database reserves the platform sender on tenant inserts and updates', async () => {
    const db = new PGlite()
    try {
        await db.exec(`
            create role service_role bypassrls;
            create table public.organisation_whatsapp_connections (
                organisation_id text primary key, phone_number_id text not null unique
            );
            grant select, insert, update on public.organisation_whatsapp_connections to service_role;
            insert into public.organisation_whatsapp_connections values ('existing-club', '48111');
        `)
        await db.exec(senderReservation)
        await db.exec('set role service_role')
        const reserved = { code: '23514', constraint: 'organisation_whatsapp_connections_exclude_platform_sender' }
        await assert.rejects(db.exec("insert into public.organisation_whatsapp_connections values ('club', '1338033572733418')"), reserved)
        await assert.rejects(db.exec("update public.organisation_whatsapp_connections set phone_number_id = '1338033572733418'"), reserved)
        await db.exec("update public.organisation_whatsapp_connections set phone_number_id = '48112'")
        assert.deepEqual((await db.query('select phone_number_id from public.organisation_whatsapp_connections')).rows,
            [{ phone_number_id: '48112' }])
    } finally {
        await db.close()
    }
})

test('customer records are private and signed provider events can arrive before the send response', async () => {
    const db = new PGlite()
    try {
        await db.exec(`
            create role anon;
            create role authenticated;
            create role service_role bypassrls;
            create table public.platform_admins(user_id uuid, active boolean);
            create table public.organisations(id uuid primary key, name text);
            create table public.organisation_acquisition(organisation_id uuid);
            create table public.organisation_whatsapp_connections(organisation_id uuid, phone_number_id text);
            create table public.demo_requests(id uuid, organisation_id uuid, contact_name text, organisation text, email text, phone text, created_at timestamptz);
        `)
        await db.exec(migration)
        await db.exec(whatsappDiagnostics)
        await db.exec(composerRecipients)
        await db.exec(`
            insert into public.organisations values ('00000000-0000-4000-8000-000000000004','Synthetic tenant');
            insert into public.organisation_whatsapp_connections values ('00000000-0000-4000-8000-000000000004','48111');
            insert into public.demo_requests values
                ('00000000-0000-4000-8000-000000000005',null,'Platform lead','Prospective FC','lead@example.invalid',null,now()),
                ('00000000-0000-4000-8000-000000000006','00000000-0000-4000-8000-000000000004','Tenant lead','Tenant FC','tenant@example.invalid',null,now());
        `)
        for (const role of ['anon', 'authenticated']) {
            await db.exec('set role ' + role)
            await assert.rejects(db.query('select documents from public.platform_customer_messages'), { code: '42501' })
            await assert.rejects(db.query('select * from public.organisation_whatsapp_replies'), { code: '42501' })
            await assert.rejects(db.query('select public.list_platform_customer_leads()'), { code: '42501' })
            await assert.rejects(db.query('select public.list_platform_customer_organisations()'), { code: '42501' })
            await assert.rejects(db.query("select public.record_platform_customer_delivery('p','sent',now(),null)"), { code: '42501' })
            await assert.rejects(db.query("select public.finish_platform_whatsapp_rejection(null,'failed',400,132012,null,null)"), { code: '42501' })
            await assert.rejects(db.query("select public.resolve_platform_composer_recipient('email','test@example.invalid',false,null,null)"), { code: '42501' })
            await db.exec('reset role')
        }
        await db.exec(`
            insert into public.platform_customer_contacts(id,name,email)
            values ('00000000-0000-4000-8000-000000000001','Synthetic club','prospect@example.invalid');
            insert into public.platform_customer_messages(id,contact_id,sender_id,recipient,subject,body,status)
            values ('00000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000001',
                '00000000-0000-4000-8000-000000000003','prospect@example.invalid','GDPR','Synthetic','draft');
            set role service_role;
        `)
        const claim = "update public.platform_customer_messages set status='sending', submitted_at=now() where status='draft' returning id"
        assert.equal((await db.query(claim)).rows.length, 1)
        assert.equal((await db.query(claim)).rows.length, 0)
        const event = "select public.record_platform_customer_delivery('abc',$1,$2,'00000000-0000-4000-8000-000000000002')"
        await db.query(event, ['delivered', '2026-12-12T13:00:01Z'])
        await db.query(event, ['sent', '2026-12-12T13:00:00Z'])
        await db.query(event, ['delivered', '2026-12-12T13:00:01Z'])
        await db.query("select public.finish_platform_customer_send('00000000-0000-4000-8000-000000000002','abc','sent')")
        assert.deepEqual((await db.query('select status, provider_id from public.platform_customer_messages')).rows,
            [{ status: 'delivered', provider_id: 'abc' }])
        assert.deepEqual((await db.query('select name from public.list_platform_customer_leads()')).rows, [{ name: 'Platform lead' }])
        await db.exec(`
            reset role;
            insert into public.platform_admins values ('00000000-0000-4000-8000-000000000003',true);
            update public.platform_customer_contacts set phone = '+447700900345'
            where id = '00000000-0000-4000-8000-000000000001';
            insert into public.platform_customer_messages(id,contact_id,sender_id,recipient,channel,subject,body)
            values ('00000000-0000-4000-8000-000000000007','00000000-0000-4000-8000-000000000001',
                '00000000-0000-4000-8000-000000000003','+447700900345','whatsapp','Onboarding','Synthetic');
            set role service_role;
        `)
        const claimWhatsApp = "select id from public.claim_platform_customer_send('00000000-0000-4000-8000-000000000007','00000000-0000-4000-8000-000000000003')"
        const resolve = (actor, evidence, save = false) => db.query(
            "select public.resolve_platform_composer_recipient('email','direct@example.invalid',$1,$2,$3) as id",
            [save, actor, evidence])
        const actor = '00000000-0000-4000-8000-000000000003'
        await assert.rejects(resolve('00000000-0000-4000-8000-000000000099', null), { code: '42501' })
        const direct = (await resolve(actor, null)).rows[0].id
        const readDirect = async () => (await db.query('select directory_visible, email_allowed from public.platform_customer_contacts where id=$1', [direct])).rows[0]
        assert.deepEqual(await readDirect(), { directory_visible: false, email_allowed: false })
        const operationalId = '00000000-0000-4000-8000-000000000027'
        await db.query(`insert into public.platform_customer_messages(id,contact_id,sender_id,recipient,channel,subject,body,operational_email)
            values ($1,$2,$3,'direct@example.invalid','email','Requested document','Synthetic',true)`, [operationalId, direct, actor])
        const claimEmail = () => db.query('select id from public.claim_platform_customer_send($1,$2)', [operationalId, actor])
        assert.equal((await claimEmail()).rows.length, 1)
        assert.equal((await claimEmail()).rows.length, 0)
        assert.equal((await readDirect()).email_allowed, false)
        await db.query("select public.finish_platform_customer_send($1,'synthetic-operational','sent')", [operationalId])
        await db.query("select public.record_platform_customer_complaint($1,'synthetic-operational')", [operationalId])
        assert.equal((await db.query("select count(*)::int as count from public.platform_customer_preference_audit where contact_id=$1 and channel='email' and not allowed", [direct])).rows[0].count, 1)
        const optOutDraftId = '00000000-0000-4000-8000-000000000028'
        await db.query(`insert into public.platform_customer_messages(id,contact_id,sender_id,recipient,channel,subject,body,operational_email)
            values ($1,$2,$3,'direct@example.invalid','email','Requested document','Synthetic',true)`, [optOutDraftId, direct, actor])
        assert.equal((await db.query('select id from public.claim_platform_customer_send($1,$2)', [optOutDraftId, actor])).rows.length, 0)
        await db.query("select public.set_platform_customer_preference($1,$2,'email',true,'Separately verified renewed service permission')", [direct, actor])
        assert.equal((await resolve(actor, 'Synthetic explicit consent', true)).rows[0].id, direct)
        assert.deepEqual(await readDirect(), { directory_visible: true, email_allowed: true })
        await db.query("select public.set_platform_customer_preference($1,$2,'email',false,'Synthetic opt-out')", [direct, actor])
        await assert.rejects(resolve(actor, 'Composer must not override opt-out'), { code: '23514' })
        assert.deepEqual(await readDirect(), { directory_visible: true, email_allowed: false })
        assert.equal((await db.query(claimWhatsApp)).rows.length, 0)
        await db.exec("select public.set_platform_customer_preference('00000000-0000-4000-8000-000000000001',null,'whatsapp',true,'Explicit synthetic opt-in')")
        assert.equal((await db.query(claimWhatsApp)).rows.length, 1)
        assert.equal((await db.query(claimWhatsApp)).rows.length, 0)
        await db.query("select public.finish_platform_whatsapp_rejection($1,'failed',400,132012,1234,$2)",
            ['00000000-0000-4000-8000-000000000007', 'https://example.invalid/?signature=private'])
        assert.deepEqual((await db.query("select status, provider_failure from public.platform_customer_messages where channel = 'whatsapp'")).rows,
            [{ status: 'failed', provider_failure: { kind: 'http_rejection', http_status: 400, code: 132012, subcode: 1234 } }])
        await db.exec("update public.platform_customer_messages set status = 'sending', provider_failure = null where channel = 'whatsapp'")
        await db.exec("select public.record_platform_customer_delivery('wamid.wa','delivered',now(),'00000000-0000-4000-8000-000000000007','resend')")
        assert.equal((await db.query("select status from public.platform_customer_messages where channel = 'whatsapp'")).rows[0].status, 'sending')
        await db.exec("select public.record_platform_customer_delivery('wamid.wa','delivered',now(),'00000000-0000-4000-8000-000000000007','meta')")
        const inbound = "select public.route_meta_customer_reply($1,'48111',$2,$3,'+447700900345','STOP',true)"
        await db.query(inbound, ['48111', 'wamid.tenant', null])
        assert.equal((await db.query('select count(*)::int as count from public.platform_customer_replies')).rows[0].count, 0)
        await db.query(inbound, ['48111', 'wamid.platform', 'wamid.wa'])
        await db.query(inbound, ['48111', 'wamid.platform', 'wamid.wa'])
        assert.equal((await db.query('select count(*)::int as count from public.platform_customer_replies')).rows[0].count, 1)
        assert.equal((await db.query('select whatsapp_allowed from public.platform_customer_contacts')).rows[0].whatsapp_allowed, false)
        await db.exec('reset role')
        assert.deepEqual((await db.query('select provider_message_id from public.organisation_whatsapp_replies')).rows,
            [{ provider_message_id: 'wamid.tenant' }])
    } finally {
        await db.close()
    }
})
