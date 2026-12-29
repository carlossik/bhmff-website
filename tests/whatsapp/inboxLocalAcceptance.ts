// Explicit disposable acceptance only. Use a fresh thq-wa126-auth stack with the
// complete reviewed schema + 126. Tear down this test stack after the run.
import { createClient } from 'npm:@supabase/supabase-js@^2'

const origin = 'http://127.0.0.1:48121'
function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message)
}
check(Deno.env.get('SUPABASE_URL') === origin, 'Local test stack only')
const rawFetch = globalThis.fetch
globalThis.fetch = (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input))
  check(url.origin === origin && /^\/(auth|rest)\/v1\//.test(url.pathname), 'Unexpected network access')
  return rawFetch(input, { ...init, redirect: 'error' })
}
const admin = createClient(origin, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false, autoRefreshToken: false },
})
const anon = Deno.env.get('SUPABASE_ANON_KEY')!
const sql = async (query: string) => {
  const proc = new Deno.Command('docker', {
    args: [
      'exec',
      '-i',
      'supabase_db_thq-wa126-auth',
      'psql',
      '-U',
      'postgres',
      '-X',
      '-qAt',
      '-v',
      'ON_ERROR_STOP=1',
    ],
    stdin: 'piped',
    stdout: 'piped',
    stderr: 'piped',
  }).spawn()
  const writer = proc.stdin.getWriter()
  await writer.write(new TextEncoder().encode(query))
  await writer.close()
  const out = await proc.output()
  check(out.success, new TextDecoder().decode(out.stderr).split('\n')[0])
  return new TextDecoder().decode(out.stdout).trim()
}
check(await sql('select count(*) from public.organisations') === '0', 'Expected empty disposable database')
const roles = ['shared', 'customer', 'dedicated', 'otherShared']
const accounts = []
for (const label of roles) {
  const email = crypto.randomUUID() + '@example.invalid'
  const password = crypto.randomUUID() + '!9a'
  const created = await admin.auth.admin.createUser({ email, password, email_confirm: true })
  check(created.data.user, 'Local synthetic user creation failed')
  const client = createClient(origin, anon, { auth: { persistSession: false, autoRefreshToken: false } })
  const { data: { session } } = await client.auth.signInWithPassword({ email, password })
  check(session && /^[0-9a-f-]{36}$/.test(session.user.id), 'Local password login failed')
  accounts.push({ label, org: crypto.randomUUID(), id: session.user.id, token: session.access_token, client })
}
const providerAt = '2026-01-02T12:00:00Z'
await sql(
  'begin;' + accounts.map(({ org, id, label }, i) => {
    const shared = i === 0 || i === 3
    const waba = shared ? '91001' : String(91001 + i), phone = shared ? '92001' : String(92001 + i)
    return `
    insert into public.profiles(id,active) values('${id}',true) on conflict(id) do update set active=true;
    insert into public.organisations(id,name,slug,organisation_type,status) values('${org}','Test ${label}','${org}','club','active');
    insert into public.organisation_memberships(organisation_id,user_id,role,active)
      values('${org}','${id}','${i === 1 ? 'competition_manager' : 'super_admin'}',true);
    ${
      shared
        ? `insert into public.managed_whatsapp_inbound_bindings values('${org}','${waba}','${phone}');`
        : `insert into public.organisation_whatsapp_connections(organisation_id,waba_id,phone_number_id,display_phone_number,token_ciphertext,onboarding_mode,connected_by)
       values('${org}','${waba}','${phone}','synthetic','invalid','${
          i === 1 ? 'business_app' : 'platform'
        }','${id}');`
    }
    insert into public.communication_messages(id,organisation_id,body_template) values('${org}','${org}','Test ${label}');
    insert into public.communication_recipients(id,message_id,organisation_id,recipient_name,whatsapp_e164)
      values('${org}','${org}','${org}','Example','+447700900001');
    insert into public.communication_deliveries(organisation_id,message_id,recipient_id,channel,provider,status,whatsapp_phone_number_id,whatsapp_waba_id,provider_message_id)
      values('${org}','${org}','${org}','whatsapp','meta','delivered','${phone}','${waba}','out-${label}');
    select public.route_workspace_whatsapp_reply('${waba}','${phone}','in-${label}','out-${label}','+447700900001','Reply ${label}','${providerAt}',null,null);
    `
  }).join('\n') + `
select public.route_workspace_whatsapp_reply('91001','92001','orphan',null,'+447700900001','STOP',now(),null,null);
commit;`,
)
let handler!: (r: Request) => Promise<Response>
const original = Deno.serve
try {
  Object.assign(Deno, {
    serve: (fn: typeof handler) => {
      handler = fn
    },
  })
  await import('../../supabase/functions/communications/index.ts')
} finally {
  Object.assign(Deno, { serve: original })
}
const inbox = (token: string, organisationId: string) =>
  handler(
    new Request(origin + '/functions/v1/communications', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'whatsapp_club_inbox', organisationId }),
    }),
  )
for (const [index, a] of accounts.entries()) {
  const response = await inbox(a.token, a.org)
  const body = await response.json()
  check(response.ok, 'Inbox failed ' + response.status + ' ' + String(body.error).slice(0, 140))
  check(
    body.connected && body.sharedInboundOnly === a.label.toLowerCase().includes('shared'),
    'Wrong sender mode',
  )
  check(body.inbound.length === 1 && body.inbound[0].body === 'Reply ' + a.label, 'Inbound isolation')
  check(Date.parse(body.inbound[0].provider_received_at) === Date.parse(providerAt), 'Provider time')
  check(
    body.outbound.length === 1 && body.outbound[0].communication_messages.body_template === 'Test ' + a.label,
    'Outbound isolation',
  )
  check((await inbox(a.token, accounts[(index + 1) % 4].org)).status === 403, 'Foreign access')
  for (
    const table of [
      'managed_whatsapp_inbound_bindings',
      'managed_whatsapp_inbound_receipts',
      'organisation_whatsapp_replies',
    ]
  ) {
    const { data, error } = await a.client.from(table).select('*')
    check(error?.code === '42501' || data?.length === 0, 'Unexpected direct read ' + table)
  }
  console.log(a.label, 'signed-in inbox, provider time, direct and cross-club checks passed')
}
check((await inbox('invalid', accounts[0].org)).status === 401, 'Invalid session')
await sql(`update public.organisation_memberships set active=false where user_id='${accounts[0].id}'`)
check((await inbox(accounts[0].token, accounts[0].org)).status === 403, 'Revoked membership')
check(
  await sql(
    "select count(*) from public.managed_whatsapp_inbound_receipts where disposition='missing_context'",
  ) === '1',
  'Unassigned event',
)
console.log('Invalid session, membership revocation and unassigned isolation passed')

await sql(`begin;
do $$
declare customer uuid:=gen_random_uuid(); outcome text;
begin
insert into public.platform_customer_contacts(id,name,phone,whatsapp_allowed) values(customer,'Synthetic opt-out','+447700900008',true);
insert into public.platform_customer_messages(id,contact_id,sender_id,recipient,subject,body,channel,status,provider_id,submitted_at)
 values(gen_random_uuid(),customer,gen_random_uuid(),'+447700900008','Test','Test','whatsapp','sent','test-previous',now()-interval '1 hour');
for i in 1..2 loop
perform public.route_meta_customer_reply('93007','93007','synthetic-stop','test-previous','+447700900008','STOP',true,now()-interval '1 minute');
end loop;
if (select whatsapp_allowed from public.platform_customer_contacts where id=customer) is distinct from false then raise exception 'STOP did not suppress'; end if;
if (select count(*) from public.platform_customer_preference_audit where contact_id=customer and not allowed)<>1 then raise exception 'Opt-out audit count';end if;
if (select count(*) from public.platform_customer_replies where provider_id='synthetic-stop' and provider_received_at=now()-interval '1 minute')<>1 then raise exception 'Wrong STOP receipt';end if;
raise notice 'Platform STOP: suppressed, one audit event and original timestamp after retry';
update public.communication_deliveries set whatsapp_waba_id=null where provider_message_id='out-shared';
select public.route_workspace_whatsapp_reply('91001','92001','old-null','out-shared','+447700900001','test',now(),null,null) into outcome;
if outcome is distinct from 'unmatched' then raise exception 'Absent history routed'; end if;
update public.communication_deliveries set whatsapp_waba_id='99999' where provider_message_id='out-shared';
select public.route_workspace_whatsapp_reply('91001','92001','old-different','out-shared','+447700900001','test',now(),null,null) into outcome;
if outcome is distinct from 'unmatched' then raise exception 'Different history routed';end if;
raise notice 'Absent and mismatched historical WABA both unmatched';
select public.route_workspace_whatsapp_reply('91002','92002','in-customer',null,'+447700900001','changed',now(),null,null) into outcome;
if outcome is distinct from 'duplicate' or not exists(select from public.organisation_whatsapp_replies where provider_message_id='in-customer' and provider_received_at='2026-01-02 12:00Z' and historical_waba_id='91002' and body='Reply customer') then raise exception 'Customer duplicate mutated history'; end if;
raise notice 'Customer duplicate preserved WABA, original timestamp and content';
select public.route_workspace_whatsapp_reply('91002','92002','synthetic-media',null,'+447700900001','caption',now()-interval '1 minute','image','123456') into outcome;
if outcome is distinct from 'routed' or not exists(select from public.organisation_whatsapp_replies where provider_message_id='synthetic-media' and media_type='image' and provider_media_id='123456' and historical_waba_id='91002') then raise exception 'Media mismatch';end if;
select public.route_workspace_whatsapp_reply('91002','92002','synthetic-future',null,'+447700900001','future',now()+interval '1 day',null,null) into outcome;
if outcome is distinct from 'routed' or not exists(select from public.organisation_whatsapp_replies where provider_message_id='synthetic-future' and provider_received_at is null) then raise exception 'Future timestamp accepted';end if;
raise notice 'Customer media retained and future clock excluded';
end $;
rollback;`)
console.log('STOP, history, replay, media and future timestamp checks passed')
