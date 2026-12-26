// REC-001 / REC-003. Disposable schema-only thq-rec-auth-080 only.
// No provider keys. Deno network permission must be restricted to 127.0.0.1:59321.
import assert from 'node:assert/strict'
import { createClient } from 'npm:@supabase/supabase-js@^2'
import { handleTrial } from '../../supabase/functions/trialist-admin/handler.ts'

const url = 'http://127.0.0.1:59321'
const uuid = () => crypto.randomUUID()
const options = { auth: { autoRefreshToken: false, persistSession: false } }
function ok<T>({ data, error }: { data: T; error: { message: string } | null }) {
  if (error) throw new Error(error.message)
  return data!
}

Deno.test('REC-001 and REC-003 authenticated staff acceptance on disposable Supabase', async () => {
  assert.equal(Deno.env.get('SUPABASE_URL'), url)
  const anon = Deno.env.get('SUPABASE_ANON_KEY')!
  const root = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, options)
  const guest = createClient(url, anon, options)
  const club = uuid(), other = uuid(), season = uuid(), team = uuid(), trial = uuid(), contact = uuid()
  const guardianEmail = 'guardian-' + trial + '@example.invalid'
  async function user() {
    const email = 'rec-' + uuid() + '@example.test'
    const password = uuid() + '!aB3'
    const created = await root.auth.admin.createUser({ email, password, email_confirm: true })
    if (created.error) throw new Error(created.error.message)
    const { user } = created.data
    ok(await root.from('profiles').upsert({ id: user.id, email, role: 'match_official', active: true }))
    const client = createClient(url, anon, options)
    const login = await client.auth.signInWithPassword({ email, password })
    if (login.error) throw new Error(login.error.message)
    const { session } = login.data
    assert.equal(session!.user.id, user.id)
    return { client, id: user.id, token: session!.access_token }
  }
  const staff = await user(), visitor = await user(), limited = await user(), finance = await user()
  const insert = async (table: string, rows: object) => ok(await root.from(table).insert(rows))
  for (const id of [club, other]) {
    await insert('organisations', {
      id,
      name: 'Synthetic ' + id.slice(0, 8),
      slug: 'rec-' + id,
      status: 'active',
      organisation_type: 'club',
      subscription_status: 'active',
      enabled_modules: ['Calendar', 'Trial Centre', 'Club Finance'],
      currency: 'GBP',
    })
  }
  for (
    const [account, organisation_id, role] of [
      [staff, club, 'super_admin'],
      [visitor, other, 'super_admin'],
      [limited, club, 'match_official'],
      [finance, club, 'match_official'],
    ] as const
  ) await insert('organisation_memberships', { organisation_id, user_id: account.id, role, active: true })
  await insert('club_finance_access', { organisation_id: club, user_id: finance.id, role: 'treasurer' })
  async function roster(organisation_id: string, team_id: string, season_id: string) {
    await insert('teams', {
      id: team_id,
      organisation_id,
      name: 'Synthetic ' + team_id.slice(0, 8),
      age_group: 'U14',
    })
    await insert('club_seasons', {
      id: season_id,
      organisation_id,
      name: 'Synthetic',
      season_label: 'Synthetic',
    })
    await insert('club_team_seasons', { organisation_id, season_id, team_id })
    return async (active = true) => {
      const player_id = uuid(), id = uuid()
      await insert('club_players', {
        id: player_id,
        organisation_id,
        first_name: 'Test',
        last_name: player_id.slice(0, 8),
      })
      await insert('club_squad_members', {
        id,
        organisation_id,
        season_id,
        team_id,
        player_id,
        active,
        registration_status: 'registered',
      })
      return { player_id, id }
    }
  }
  const member = await roster(club, team, season)
  const one = await member(), two = await member(), inactive = await member(false)
  const foreign = await (await roster(other, uuid(), uuid()))()
  console.log('Four Auth sessions and two synthetic club scopes ready')
  await insert('communication_contacts', {
    id: contact,
    organisation_id: club,
    team_id: team,
    subject_type: 'guardian',
    display_name: 'Synthetic guardian',
    email: guardianEmail,
    active: true,
    operational_email_enabled: true,
  })
  await insert('club_trialists', {
    id: trial,
    organisation_id: club,
    team_id: team,
    season_id: season,
    first_name: 'Trial',
    last_name: 'Synthetic',
    date_of_birth: '2017-01-01',
    guardian_email: guardianEmail,
    email: 'youth@example.invalid',
    linked_player_id: one.player_id,
    linked_squad_member_id: one.id,
  })
  const readTrial = (client: typeof guest) =>
    client.from('club_trialists').select('id,updated_at').eq('id', trial)
  const [row] = ok(await readTrial(staff.client))
  assert.equal(row.id, trial)
  assert.deepEqual(ok(await readTrial(visitor.client)), [])
  const anonymous = await readTrial(guest)
  assert.ok(anonymous.error?.code === '42501' || anonymous.data?.length === 0)
  const request = (token: string, body: object) =>
    new Request(url, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + token,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    })
  const verify = 'verify_guardian', revoke = 'revoke_guardian'
  async function invoke(token: string, action: string, status: number, extra = {}) {
    const result = await handleTrial(
      request(token, {
        organisationId: club,
        trialistId: trial,
        action,
        updatedAt: row.updated_at,
        confirmed: true,
        teamId: team,
        guardianEmail,
        ...extra,
      }),
      createClient,
      (name) => name.startsWith('SUPABASE_') ? Deno.env.get(name) : undefined,
    )
    const json = await result.json()
    assert.equal(result.status, status, action + ' ' + JSON.stringify(json))
    return json
  }
  const assignment = () =>
    staff.client.rpc('verify_calendar_guardian', {
      p_contact: contact,
      p_player: one.player_id,
      p_revoke: false,
    })
  const verified = async () =>
    ok(await root.from('club_trial_guardian_verifications').select('*').eq('trialist_id', trial))
  await invoke(anon, verify, 401)
  await invoke(visitor.token, verify, 403)
  await invoke(visitor.token, verify, 404, { organisationId: other })
  await invoke(limited.token, verify, 403)
  await invoke(staff.token, verify, 409)
  ok(await assignment())
  await invoke(staff.token, verify, 409, { confirmed: false })
  await invoke(staff.token, verify, 200)
  assert.equal((await verified())[0].verified_by, staff.id)
  for (const client of [staff.client, visitor.client, guest]) {
    const table = client.from('club_trial_guardian_verifications')
    assert.equal((await table.select('*')).error?.code, '42501')
    assert.equal((await table.delete().eq('trialist_id', trial)).error?.code, '42501')
  }
  await invoke(visitor.token, revoke, 403)
  assert.equal((await verified()).length, 1)
  ok(
    await staff.client.rpc('verify_calendar_guardian', {
      p_contact: contact,
      p_player: one.player_id,
      p_revoke: true,
    }),
  )
  await invoke(staff.token, 'send_report', 409)
  await invoke(staff.token, verify, 409)
  ok(await assignment())
  await invoke(staff.token, revoke, 200)
  assert.equal((await verified()).length, 0)
  await invoke(staff.token, 'send_invitation', 409)
  await invoke(staff.token, 'send_report', 409)
  await invoke(staff.token, verify, 200)
  ok(
    await staff.client.from('club_trialists').update({ guardian_email: 'changed@example.invalid' }).eq(
      'id',
      trial,
    ),
  )
  assert.equal((await verified()).length, 0)
  assert.deepEqual(ok(await root.from('club_trial_invitations').select('id').eq('trialist_id', trial)), [])
  console.log(
    'REC-001 verified, calendar and trial revocation, stale identity, staff and tenant denial passed',
  )

  // Capture the real Edge entry point without opening an HTTP listener.
  const original = Deno.serve
  let charges!: (r: Request) => Promise<Response>
  try {
    Object.defineProperty(Deno, 'serve', {
      value: (fn: typeof charges) => {
        charges = fn
      },
      configurable: true,
    })
    await import('../../supabase/functions/club-finance-charges/index.ts')
  } finally {
    Object.defineProperty(Deno, 'serve', { value: original, configurable: true })
  }
  const batch = {
    action: 'create_requests',
    requestId: uuid(),
    organisationId: club,
    currency: 'GBP',
    description: 'Synthetic contribution',
    amountDue: 12.34,
    dueDate: '2099-05-20',
    squadMemberIds: [one.id, two.id],
  }
  const submit = async (token: string, status: number, extra = {}) => {
    const response = await charges(request(token, { ...batch, ...extra }))
    const body = await response.json()
    assert.equal(response.status, status, 'charge ' + JSON.stringify(body))
    return body
  }
  const ledger = (client: typeof guest) =>
    client.from('club_player_charges').select('*').eq('organisation_id', club)
  const selected = ok(
    await finance.client.from('club_squad_members').select('id').eq('active', true).in('id', [
      one.id,
      two.id,
      inactive.id,
      foreign.id,
    ]),
  )
  assert.deepEqual(selected.map((m) => m.id).sort(), [one.id, two.id].sort())
  await submit(visitor.token, 403)
  await submit(limited.token, 403, { teamId: team })
  for (const id of [foreign.id, inactive.id, one.id]) {
    await submit(finance.token, 400, { squadMemberIds: [one.id, id] })
  }
  assert.equal(ok(await ledger(root)).length, 0)
  const { chargeIds } = await submit(finance.token, 201)
  assert.equal(chargeIds.length, 2)
  assert.ok(chargeIds.includes(batch.requestId))
  assert.equal(new Set(chargeIds).size, 2)
  await submit(finance.token, 400)
  const rows = ok(await ledger(finance.client))
  assert.equal(rows.length, 2)
  assert.deepEqual(rows.map((r) => r.squad_member_id).sort(), batch.squadMemberIds.sort())
  assert.deepEqual(ok(await ledger(visitor.client)), [])
  assert.deepEqual(ok(await ledger(limited.client)), [])
  for (const r of rows) {
    assert.equal(r.amount_due, 12.34)
    assert.equal(r.amount_paid, 0)
    assert.equal(r.payment_status, 'not_due')
    assert.equal(r.currency, 'GBP')
    assert.equal(r.created_by, finance.id)
    assert.equal(r.metadata.payment_request_id, batch.requestId)
    assert.equal(r.team_id, team)
    assert.equal(r.season_id, season)
  }
  const forged = {
    organisation_id: club,
    team_id: team,
    season_id: season,
    player_id: one.player_id,
    squad_member_id: one.id,
    amount_due: 10,
    charge_type: 'custom',
    currency: 'GBP',
  }
  assert.equal((await visitor.client.from('club_player_charges').insert(forged)).error?.code, '42501')
  assert.equal((await limited.client.from('club_player_charges').insert(forged)).error?.code, '42501')
  const mismatch = await finance.client.from('club_player_charges').insert({
    ...forged,
    player_id: foreign.player_id,
  })
  assert.ok(mismatch.error)
  const events = ok(
    await root.from('club_finance_audit_log').select('*').eq('organisation_id', club).in(
      'entity_id',
      chargeIds,
    ),
  )
  assert.equal(events.length, 2)
  for (const event of events) {
    assert.equal(event.action, 'insert')
    assert.equal(event.user_id, finance.id)
    assert.equal(event.after_state.amount_paid, 0)
    assert.equal(event.after_state.id, event.entity_id)
  }
  assert.equal(ok(await ledger(root)).length, 2)
  for (const table of ['club_finance_payments', 'club_finance_payment_allocations']) {
    assert.equal(ok(await root.from(table).select('*').eq('organisation_id',club)).length, 0)
  }
  console.log(
    'REC-003 two unpaid charges, two actor-attributed audit inserts, retry denial, tenant and scope denials, zero payments or allocations',
  )
  // FCFS-08 uses the same authenticated club, ledger and access fixtures as REC-003.
  if (!Deno.args.includes('--claims')) return
  const summary = async () => ok(await finance.client.rpc('club_finance_dashboard_summary',{
    p_organisation_id:club,p_season_id:season,p_team_id:team
  }))
  const individual = await submit(finance.token,201,{requestId:uuid(),squadMemberIds:[one.id],amountDue:10})
  assert.equal(individual.chargeIds.length,1)
  const charge=individual.chargeIds[0]
  const before=await summary()
  assert.equal(before.totalCharged,34.68)
  assert.equal(before.totalCollected,0)
  assert.equal(before.outstandingTotal,34.68)
  const args={p_org:club,p_charge:charge,p_method:'cash',p_reference:'Receipt 1',p_amount:6,p_currency:'GBP',p_received:'2026-01-01'}
  const claim=(client:typeof guest,patch={})=>client.rpc('submit_manual_claim',{...args,...patch})
  const review=(client:typeof guest,id:string,approve=true)=>client.rpc('review_manual_claim',{
    p_org:club,p_claim:id,p_approve:approve,p_note:'Checked cash register'
  })
  for(const client of [visitor.client,limited.client,guest])assert.ok((await claim(client)).error)
  for(const bad of [{p_currency:'USD'},{p_amount:6.123},{p_amount:11},{p_received:'2099-01-01'}])assert.ok((await claim(staff.client,bad)).error)
  const rejected=ok(await claim(staff.client))
  assert.ok((await claim(staff.client)).error)
  assert.ok((await review(staff.client,rejected)).error)
  assert.ok((await review(visitor.client,rejected)).error)
  assert.deepEqual(ok(await visitor.client.from('club_manual_claims').select('*').eq('organisation_id',club)),[])
  assert.ok((await staff.client.from('club_manual_claims').update({status:'approved'}).eq('id',rejected)).error)
  assert.equal((await summary()).totalCollected,0)
  ok(await review(finance.client,rejected,false))
  assert.equal((await summary()).outstandingTotal,34.68)
  const pending=ok(await claim(staff.client,{p_method:'bank_transfer',p_reference:'Bank 2'}))
  const decisions=await Promise.all([review(finance.client,pending),review(finance.client,pending)])
  assert.equal(decisions.filter(d=>!d.error).length,1,decisions.map(d=>d.error?.message).join(' '))
  const after=await summary()
  assert.equal(after.totalCollected,6)
  assert.equal(after.outstandingTotal,28.68)
  assert.equal(after.currency,'GBP')
  const payments=ok(await finance.client.from('club_finance_payments').select('*').eq('organisation_id',club))
  assert.equal(payments.length,1)
  assert.equal(payments[0].method,'bank_transfer')
  assert.equal(payments[0].amount,6)
  assert.equal(payments[0].currency,'GBP')
  assert.equal(payments[0].gateway_provider,null)
  assert.equal(ok(await finance.client.from('club_finance_payment_allocations').select('*').eq('payment_id',payments[0].id)).length,1)
  const audit=ok(await root.from('club_finance_audit_log').select('*').eq('entity_type','manual_claim').eq('organisation_id',club))
  assert.equal(audit.length,4)
  assert.equal(audit.filter(e=>e.user_id===finance.id && e.action==='update').length,2)
  assert.ok((await claim(staff.client,{p_amount:4,p_reference:'bank 2'})).error)
  console.log('FCFS-08 passed: individual and team fees, cash rejection, concurrent bank approval, balance and audit reconciliation')
})
