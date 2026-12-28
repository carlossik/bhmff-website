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
  if (Deno.args.includes('--links')) {
    const platform=await user()
    ok(await root.from('profiles').update({role:'super_admin'}).eq('id',platform.id))
    const rpc='finance_manual_methods'
    const args={p_org:club,p_action:'save',p_data:{kind:'link',enabled:false,details:{provider:'Test bank',label:'Fees',url:'https://pay.example/fee'}}}
    const [link]=ok(await staff.client.rpc(rpc,args))
    assert.equal(link.enabled,false)
    const change={...args,p_data:{...link,enabled:true}}
    ok(await finance.client.rpc(rpc,change))
    assert.match((await staff.client.rpc(rpc,change)).error!.message,/Refresh payment methods/)
    ok(await root.from('organisation_memberships').update({active:false}).eq('organisation_id',club).eq('user_id',finance.id))
    for(const client of [guest,visitor.client,limited.client,finance.client,platform.client]){
      assert.ok((await client.rpc(rpc,{p_org:club})).error)
      assert.ok((await client.rpc(rpc,args)).error)
      const result=await client.rpc('finance_issue_methods',{p_issue:uuid(),p_staff_org:club})
      assert.ok(result.error||result.data.length===0)
    }
    assert.equal(ok(await staff.client.rpc(rpc,{p_org:club}))[0].enabled,true)
    console.log('Link revision, persistence, revoked, unrelated, unauthorised and platform-only denial passed')
    return
  }
  if (Deno.args.includes('--methods')) {
    const api='finance_manual_methods'
    const link={kind:'link',details:{provider:'Local Bank',label:'Pay fees',url:'https://pay.example/club?token=synthetic'}}
    const args={p_org:club,p_action:'save',p_data:link}
    for(const c of [guest,visitor.client,limited.client]){
      assert.ok((await c.rpc(api,args)).error)
      assert.ok((await c.rpc('finance_category',{p_org:club,p_group:'income',p_name:'Blocked'})).error)
    }
    for(const url of ['http://pay.example','https://a@pay.example','javascript:alert(1)','https://bad','https://127.0.0.1/','https://pay.example/%0a','https://xn--bad.example/']){
      assert.ok((await staff.client.rpc(api,{...args,p_data:{...link,details:{...link.details,url}}})).error)
    }
    const [saved]=ok(await staff.client.rpc(api,args))
    const edited={...saved,enabled:false,details:{...saved.details,label:'Revised'}}
    ok(await finance.client.rpc(api,{...args,p_data:edited}))
    assert.ok((await staff.client.rpc(api,{...args,p_data:edited})).error)
    const bank={kind:'bank',details:{holder:'Test club',instructions:'Use reference',sort:'000000',account:'00000000',currency:'GBP'}}
    ok(await staff.client.rpc(api,{...args,p_data:bank}))
    ok(await staff.client.rpc(api,{...args,p_data:{kind:'cash',details:{instructions:'At training'}}}))
    const methods=ok(await finance.client.rpc(api,{p_org:club}))
    assert.equal(methods.length,3)
    assert.equal(methods.find((x:{kind:string})=>x.kind==='link').enabled,false)
    assert.ok((await staff.client.from('club_manual_methods').select('*')).error)
    const logs=ok(await root.from('club_finance_audit_log').select('*').eq('organisation_id',club).eq('action','manual_method_saved'))
    assert.equal(logs.length,4)
    assert.doesNotMatch(JSON.stringify(logs.map(row=>row.after_state)),/00000000|token=synthetic/)
    for(const [group,count] of [['income',10],['expense',13]] as const){
      const table='club_finance_'+group+'_categories'
      const base=ok(await finance.client.from(table).select('id').eq('organisation_id',club))
      assert.equal(base.length,count)
      const category={p_org:club,p_group:group,p_name:'  Special   award '}
      const id=ok(await finance.client.rpc('finance_category',category))
      assert.ok((await staff.client.rpc('finance_category',{...category,p_name:'special award'})).error)
      assert.ok((await staff.client.rpc('finance_category',{...category,p_name:'  '})).error)
      assert.ok((await staff.client.from(table).delete().eq('id',id)).error)
      ok(await staff.client.rpc('finance_category',{p_org:club,p_group:group,p_archive:id}))
      assert.equal(ok(await staff.client.from(table).select('active').eq('id',id).single()).active,false)
    }
    console.log('THQ-30/67 synthetic Auth and PostgREST: role, privacy, malformed URLs, revision, audit and category guards passed')
    return
  }
  if (Deno.args.includes('--receipts') || Deno.args.includes('--correction')) {
    const {receiptIdentity} = await import('../../supabase/functions/_shared/financeReceipt.ts')
    const original = Deno.serve
    let handler!: (request:Request)=>Promise<Response>
    try {
      Object.defineProperty(Deno,'serve',{value:(fn:typeof handler)=>{handler=fn},configurable:true})
      await import('../../supabase/functions/club-finance-expenses/index.ts')
    } finally { Object.defineProperty(Deno,'serve',{value:original,configurable:true}) }
    const call=(token:string,body:object)=>handler(new Request(url,{method:'POST',
      headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
      body:JSON.stringify({organisationId:club,...body})}))
    const bucket='club-finance-receipts'
    const store=staff.client.storage.from(bucket)
    async function upload(text:string){
      const file=new Blob(['%PDF-1.4\n% Synthetic fixture '+text+'\n%%EOF'],{type:'application/pdf'})
      const {path}=await receiptIdentity(club,file)
      ok(await store.upload(path,file,{contentType:file.type,upsert:false}))
      assert.ok((await store.upload(path,file,{upsert:false})).error)
      const saved=ok(await finance.client.storage.from(bucket).download(path))
      assert.equal(await saved.text(),await file.text())
      const signed=ok(await store.createSignedUrl(path,300))
      assert.equal(new URL(signed.signedUrl).origin,url)
      assert.equal(await (await fetch(signed.signedUrl)).text(),await file.text())
      for (const user of [visitor,limited]) {
        assert.ok((await user.client.storage.from(bucket).download(path)).error)
        assert.ok((await user.client.storage.from(bucket).createSignedUrl(path,300)).error)
      }
      return path
    }
    if(Deno.args.includes('--correction')){
      const platform=await user()
      ok(await root.from('profiles').update({role:'super_admin'}).eq('id',platform.id))
      const old=await upload('original'), next=await upload('corrected')
      const created=await call(staff.token,{action:'create',description:'Equipment purchase',amount:58,status:'paid',currency:'GBP',receiptPath:old})
      assert.equal(created.status,201)
      const {expenseId}=await created.json()
      async function read(){
        const {updated_at,updated_by,receipt_url,...fields}=ok(await staff.client.from('club_finance_expenses').select('*').eq('id',expenseId).single())
        assert.equal(Number(fields.amount),58)
        return {fields,receipt_url}
      }
      await insert('club_finance_payments',{organisation_id:club,amount:20,method:'cash',created_by:staff.id})
      async function checkReport(){
        const scope={p_organisation_id:club,p_season_id:null,p_team_id:null}
        const months=ok(await finance.client.rpc('club_finance_monthly_trend',{...scope,p_months:1}))
        const summary=ok(await finance.client.rpc('club_finance_dashboard_summary',scope))
        assert.deepEqual([months[0].total_income,months[0].expenses,months[0].net,summary.outstandingTotal],[20,58,-38,0])
      }
      await checkReport()
      const initial=await read()
      const remove={expenseId,action:'remove_receipt',expectedReceipt:old}
      const change={...remove,action:'replace_receipt',receiptPath:next}
      const rpc='correct_validated_finance_receipt'
      const params={p_actor:staff.id,p_org:club,p_expense:expenseId,p_expected:old,p_next:null}
      for(const client of [staff.client,finance.client,guest,platform.client])assert.ok((await client.rpc(rpc,params)).error)
      for(const account of [visitor,limited,platform]){
        assert.ok([403,404].includes((await call(account.token,remove)).status))
        assert.ok((await root.rpc(rpc,{...params,p_actor:account.id})).error)
      }
      assert.ok((await root.rpc(rpc,{...params,p_org:other})).error)
      assert.ok((await staff.client.from('club_finance_expenses').update({receipt_url:null}).eq('id',expenseId)).error)
      assert.equal((await call(staff.token,{...change,receiptPath:other+'/receipt-'+'0'.repeat(64)})).status,400)
      assert.equal((await call(staff.token,{...change,receiptPath:club+'/receipt-'+'1'.repeat(64)})).status,400)
      assert.ok((await root.rpc(rpc,{...params,p_next:club+'/receipt-'+'2'.repeat(64)})).error)
      assert.deepEqual(await read(),initial)
      ok(await store.download(old))
      const race=await Promise.all([finance,staff].map(account=>call(account.token,change)))
      assert.deepEqual(race.map(r=>r.status).sort(),[200,409])
      assert.equal((await call(finance.token,remove)).status,409)
      const access=()=>finance.client.rpc('finance_receipt_access',{p_org:club,p_expense:expenseId})
      await checkReport()
      assert.equal(ok(await access()),next)
      ok(await store.download(next))
      assert.ok((await store.download(old)).error)
      assert.ok((await store.createSignedUrl(old,300)).error)
      assert.equal((await call(finance.token,{...remove,expectedReceipt:next})).status,200)
      await checkReport()
      assert.ok((await access()).error)
      assert.ok((await store.download(next)).error)
      ok(await root.storage.from(bucket).download(old))
      assert.deepEqual(await read(),{fields:initial.fields,receipt_url:null})
      assert.ok((await root.rpc('commit_validated_finance_receipt',{p_actor:staff.id,p_org:club,p_expense:expenseId,p_create:null,p_path:old})).error)
      const events=ok(await root.from('club_finance_audit_log').select('action,user_id,before_state,after_state').eq('entity_id',expenseId)
          .in('action',['receipt_replaced','receipt_removed']).order('occurred_at'))
      assert.equal(events.length,2)
      assert.equal(events[0].user_id,race[0].status===200?finance.id:staff.id)
      assert.equal(events[1].user_id,finance.id)
      assert.equal(events[0].after_state.object_id,events[1].before_state.object_id)
      assert.equal(events[1].after_state.object_id,null)
      assert.equal((await call(staff.token,{expenseId,action:'attach_receipt',receiptPath:await upload('fresh')})).status,200)
      assert.deepEqual((await read()).fields,initial.fields)
      console.log('125: authenticated 58.00 preserved, race 200/409, restricted history, role denial, retirement and fresh attachment passed')
      return
    }
    const receiptPath=await upload('new')
    // Even an administrator with the exact valid object key cannot skip validation.
    const expenses=staff.client.from('club_finance_expenses')
    const direct={organisation_id:club,description:'Unvalidated receipt',amount:5,
      created_by:staff.id,expense_date:'2026-12-27',receipt_url:receiptPath}
    assert.equal((await expenses.insert(direct)).error?.code,'42501')
    const payload={action:'create',description:'Synthetic equipment',amount:12.34,status:'paid',currency:'GBP'}
    const race=await Promise.all([staff,finance].map(u=>call(u.token,{...payload,receiptPath})))
    for(const r of race) if(![201,409].includes(r.status))console.log(r.status,await r.text())
    assert.deepEqual(race.map(r=>r.status).sort(),[201,409])
    const manual=await call(finance.token,payload)
    assert.equal(manual.status,201)
    const {expenseId}=await manual.json()
    const attach={action:'attach_receipt',expenseId,receiptPath:await upload('existing')}
    assert.equal((await call(visitor.token,attach)).status,403)
    assert.equal((await call(limited.token,attach)).status,403)
    assert.equal((await call(visitor.token,{...attach,organisationId:other})).status,400)
    assert.equal((await call(staff.token,{...attach,action:'update'})).status,400)
    const key=attach.receiptPath
    const commit='commit_validated_finance_receipt'
    const args={p_actor:staff.id,p_org:club,p_expense:expenseId,p_path:key,p_create:null}
    for(const client of [guest,staff.client,finance.client,visitor.client]){
      const attempt=await client.rpc(commit,args)
      assert.ok(attempt.error && ['42501','PGRST202'].includes(attempt.error.code),attempt.error?.message ?? 'Unexpected RPC access')
    }
    for(const user of [staff,finance]){
      const update=await user.client.from('club_finance_expenses').update({receipt_url:key}).eq('id',expenseId)
      assert.equal(update.error?.code,'42501')
    }
    // Exercise the database contract separately from the HTTP checks using the local fixture's trusted client.
    assert.equal((await root.rpc(commit,{...args,p_actor:visitor.id})).error?.code,'42501')
    assert.equal((await root.rpc(commit,{...args,p_actor:limited.id})).error?.code,'42501')
    assert.equal((await root.rpc(commit,{...args,p_path:club+'/receipt-'+'0'.repeat(64)})).error?.code,'23514')
    const foreign=new Blob(['%PDF-1.4 Synthetic foreign document'],{type:'application/pdf'})
    const foreignKey=(await receiptIdentity(other,foreign)).path
    ok(await visitor.client.storage.from(bucket).upload(foreignKey,foreign))
    assert.equal((await root.rpc(commit,{...args,p_path:foreignKey})).error?.code,'23514')
    assert.equal((await root.rpc(commit,{...args,p_org:other,p_actor:visitor.id,p_path:foreignKey})).error?.code,'23514')
    assert.equal((await call(staff.token,{...attach,receiptPath:foreignKey})).status,400)
    const before=ok(await expenses.select('receipt_url').eq('id',expenseId).single())
    assert.equal(before.receipt_url,null)
    const results=await Promise.all([staff,finance].map(u=>call(u.token,attach)))
    assert.deepEqual(results.map(r=>r.status).sort(),[200,409])
    assert.equal((await call(staff.token,{...attach,receiptPath:await upload('replacement')})).status,409)
    const winner=results[0].status===200?staff:finance
    const attachmentAudit=ok(await root.from('club_finance_audit_log').select('user_id,after_state')
      .eq('entity_id',expenseId).eq('action','update'))
    assert.equal(attachmentAudit.length,1)
    assert.equal(attachmentAudit[0].user_id,winner.id)
    assert.equal(attachmentAudit[0].after_state.receipt_url,key)
    const edited=ok(await expenses.update({description:'Updated equipment',notes:'Synthetic dispute - retain evidence'})
      .eq('id',expenseId).select('description,receipt_url').single())
    assert.equal(edited.description,'Updated equipment')
    assert.equal(edited.receipt_url,key)
    await insert('organisation_memberships',{organisation_id:other,user_id:staff.id,role:'super_admin',active:true})
    for(const patch of [{receipt_url:null},{receipt_url:foreignKey},{receipt_url:receiptPath},
        {organisation_id:other},{id:uuid()}]){
      assert.equal((await expenses.update(patch).eq('id',expenseId)).error?.code,'23514')
    }
    assert.equal((await expenses.delete().eq('id',expenseId)).error?.code,'23514')
    assert.equal((await call(staff.token,{action:'delete',expenseId})).status,400)
    assert.ok((await store.update(key,foreign)).error)
    const list=await (await call(finance.token,{action:'list'})).json()
    assert.equal(list.expenses.length,2)
    assert.equal(list.expenses.find((x:{id:string})=>x.id===expenseId).receiptPath,attach.receiptPath)
    assert.equal(list.expenses.find((x:{id:string})=>x.id===expenseId).amount,12.34)
    const auditArgs={p_org:club,p_expense:expenseId}
    assert.ok((await visitor.client.rpc('finance_receipt_access',auditArgs)).error)
    assert.ok((await limited.client.rpc('finance_receipt_access',auditArgs)).error)
    assert.equal(ok(await finance.client.rpc('finance_receipt_access',auditArgs)),attach.receiptPath)
    const logs=ok(await root.from('club_finance_audit_log').select('user_id,occurred_at')
        .eq('entity_id',expenseId).eq('action','receipt_preview_requested'))
    assert.equal(logs.length,1)
    assert.equal(logs[0].user_id,finance.id)
    assert.ok(logs[0].occurred_at)
    await store.remove([attach.receiptPath])
    ok(await store.download(attach.receiptPath))
    const fake=new Blob(['unsupported'],{type:'application/pdf'})
    const invalid=(await receiptIdentity(club,fake)).path
    ok(await store.upload(invalid,fake))
    assert.equal((await call(staff.token,{...payload,receiptPath:invalid})).status,400)
    const second=await call(staff.token,payload)
    const third=await call(staff.token,payload)
    const shared=await upload('shared')
    const ids=await Promise.all([second,third].map(async r=>(await r.json()).expenseId))
    const sharedRace=await Promise.all(ids.map(id=>call(staff.token,{...attach,expenseId:id,receiptPath:shared})))
    assert.deepEqual(sharedRace.map(r=>r.status).sort(),[200,409])
    const legacy=club+'/'+uuid()+'-legacy.pdf'
    ok(await store.upload(legacy,foreign))
    await store.remove([legacy])
    ok(await store.download(legacy))
    assert.ok((await store.update(legacy,foreign)).error)
    assert.equal((await call(staff.token,{...payload,receiptPath:legacy})).status,400)
    console.log('120: direct INSERT/UPDATE, RPC, wrong club, missing file, changed ID, removal and overwrite denied')
    console.log('120: audited create/attach, metadata edit, signed read, duplicate races, legacy and disputed evidence passed')
    return
  }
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
  if (Deno.args.includes('--seasons')) {
    const admin=staff.client
    const next=uuid()
    const data={organisation_id:club,id:next,name:'Next',season_label:'New',status:'draft'}
    const create=(client:typeof admin)=>client.from('club_seasons').insert(data).select().single()
    assert.ok((await create(visitor.client)).error)
    assert.ok((await create(limited.client)).error)
    assert.equal(ok(await create(admin)).status,'draft')
    const ids=[team]
    for(const age of ['U8','U11','U16']){
      ids.push(ok(await admin.rpc('save_team_setup',{p_org:club,p_team:null,p_season:null,p_new_venue:'Training ground '+age,
        p_data:{name:'Synthetic '+age,age_group:age,participation_status:'interested',published:false,show_public_player_names:false}})))
    }
    const links=ids.map(team_id=>({organisation_id:club,season_id:next,team_id,status:'active'}))
    const foreignLink=ok(await root.from('club_team_seasons').select('season_id,team_id').eq('organisation_id',other).single())
    const write=(client:typeof admin,rows:typeof links)=>client.from('club_team_seasons').upsert(rows,
        {onConflict:'organisation_id,season_id,team_id',ignoreDuplicates:true}).select('team_id')
    assert.ok((await write(visitor.client,links)).error)
    assert.ok((await write(limited.client,links)).error)
    assert.equal((await write(admin,[links[0],{...links[1],team_id:foreignLink.team_id}])).error?.code,'23503')
    assert.equal((await write(admin,[{...links[0],season_id:foreignLink.season_id}])).error?.code,'23514')
    assert.equal(ok(await write(admin,links)).length,4)
    assert.equal(ok(await write(admin,links)).length,0)
    const current=()=>admin.from('club_team_seasons').select('team_id,teams(name),club_seasons(name)').eq('season_id',next)
    assert.equal(ok(await current()).length,4)
    const change=(status:string)=>admin.from('club_seasons').update({status}).eq('id',next).eq('organisation_id',club).select('status').single()
    assert.equal(ok(await change('active')).status,'active')
    assert.equal(ok(await change('archived')).status,'archived')
    assert.ok((await write(admin,links)).error)
    assert.equal(ok(await current()).length,4)
    assert.equal(ok(await change('active')).status,'active')
    ok(await root.from('profiles').update({active:false}).eq('id',staff.id))
    assert.ok((await change('archived')).error)
    console.log('FCFS-01 seasons: four teams, atomic link, idempotent retry, embedded reads, archive, restore, tenant, role and inactive profile denial passed')
    return
  }
  if (Deno.args.includes('--calendar')) {
    const manager=staff.client
    const date=(days:number)=>new Date(Date.now()+days*86400000).toISOString().slice(0,10)
    const schedule={p_org:club,p_team:team,p_season:season,p_title:'Skills',p_type:'training',
      p_start:date(2)+'T15:00',p_end:date(2)+'T16:00',p_timezone:'Europe/London',
      p_venue:'Training hall',p_notes:'',p_repeat:'weekly',p_until:date(16),
      p_reminder:null,p_channels:[],p_rsvp_cutoff_minutes:120}
    const create=(client:typeof manager)=>client.rpc('create_calendar_series_with_rsvp_deadline',schedule)
    assert.ok((await create(visitor.client)).error)
    assert.ok((await create(limited.client)).error)
    assert.equal(ok(await create(manager)),3)
    const events=ok(await manager.from('club_calendar_events').select('*').eq('organisation_id',club).order('starts_at'))
    assert.equal(events.length,3)
    assert.ok(events.every(e=>e.rsvp_cutoff_minutes===120 && e.series_id===events[0].series_id))
    const event=events[0].id
    const arg={p_event:event}
    ok(await manager.from('club_calendar_events').update({venue:'Court 2'}).eq('id',event).select().single())
    assert.ok((await manager.rpc('calendar_event_participants',{...arg,p_members:[foreign.id]})).error)
    ok(await manager.rpc('calendar_event_participants',{...arg,p_members:[one.id,two.id]}))
    ok(await manager.rpc('verify_calendar_guardian',{p_contact:contact,p_player:one.player_id,p_revoke:false}))
    const preview=ok(await manager.rpc('preview_calendar_roster_email',arg))
    assert.ok(preview.some((r:{id:string;status:string})=>r.id===one.id && r.status==='eligible'),JSON.stringify(preview.map((r:{status:string})=>r.status)))
    assert.ok(!preview.some((r:{id:string;status:string})=>r.id===two.id && r.status==='eligible'))
    assert.ok((await visitor.client.rpc('get_calendar_rsvp_history',arg)).error)
    const correct=(client:typeof manager,response:string)=>client.rpc('override_calendar_participant_rsvp',{...arg,p_member:one.id,p_reason:'Correction by staff',p_response:response})
    // Seed only a synthetic dry-run invitation. No queue or delivery worker is required.
    async function dryInvitation(memberId:string){
      const token=crypto.randomUUID().replaceAll('-','')+crypto.randomUUID().replaceAll('-','')
      const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(token))
      const hash=Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('')
      ok(await root.from('club_calendar_reminders').insert({event_id:event,contact_id:contact,channel:'email',
        status:'dry_run',squad_member_id:memberId,token_hash:hash}))
      return token
    }
    const token=await dryInvitation(one.id)
    const reply=(p_response:string|null)=>guest.rpc('calendar_rsvp',{p_token:token,p_response})
    const invitation=ok(await reply(null))
    assert.equal(Date.parse(invitation.responseDeadline),Date.parse(events[0].starts_at)-120*60000)
    const cutoff=(minutes:number)=>manager.from('club_calendar_events').update({rsvp_cutoff_minutes:minutes}).eq('id',event)
    ok(await cutoff(10080))
    assert.ok((await reply('no')).error)
    assert.equal(ok(await reply(null)).response,null)
    ok(await cutoff(120))
    assert.equal(ok(await reply('maybe')).response,'maybe')
    assert.equal(ok(await reply('no')).response,'maybe')
    assert.equal(ok(await correct(manager,'maybe')),false)
    assert.equal(ok(await correct(manager,'yes')),true)
    assert.equal(ok(await correct(manager,'yes')),false)
    const history=ok(await manager.rpc('get_calendar_rsvp_history',arg))
    assert.equal(history.length,2)
    assert.equal(history[0].previousResponse,'maybe')
    assert.equal(history[0].response,'yes')
    ok(await manager.rpc('verify_calendar_guardian',{p_contact:contact,p_player:two.player_id,p_revoke:false}))
    const sibling=await dryInvitation(two.id)
    const respondSibling=(p_response:string|null)=>guest.rpc('calendar_rsvp',{p_token:sibling,p_response})
    assert.equal(ok(await respondSibling(null)).response,null)
    assert.equal(ok(await respondSibling('no')).response,'no')
    assert.equal(ok(await reply(null)).response,'yes')
    const live=ok(await manager.rpc('get_calendar_responses',arg))
    assert.equal(live.find((r:{playerId:string})=>r.playerId===two.id)?.response,'no')
    assert.equal(live.find((r:{playerId:string})=>r.playerId===one.id)?.response,'yes')
    ok(await manager.rpc('verify_calendar_guardian',{p_contact:contact,p_player:two.player_id,p_revoke:true}))
    assert.equal(ok(await respondSibling(null)),null)
    const moved=ok(await manager.from('club_calendar_events').update({starts_at:date(10)+'T14:00Z',
      ends_at:date(10)+'T15:00Z'}).eq('id',events[1].id).select().single())
    assert.equal(moved.series_id,events[0].series_id)
    assert.equal(Date.parse(moved.starts_at),Date.parse(date(10)+'T14:00Z'))
    ok(await manager.from('club_calendar_events').update({status:'cancelled'}).eq('id',events[2].id))
    assert.equal(ok(await manager.from('club_calendar_events').select('id').eq('series_id',events[0].series_id).eq('status','scheduled')).length,2)
    const mark=(client:typeof manager,id:string)=>client.from('club_calendar_attendance').insert({event_id:event,squad_member_id:id,attendance:'absent'})
    assert.ok((await mark(visitor.client,one.id)).error)
    assert.ok((await mark(manager,foreign.id)).error)
    ok(await mark(manager,one.id))
    // Simulate elapsed time only in this disposable fixture.
    ok(await root.from('club_calendar_events').update({starts_at:date(-2)+'T14:00Z',ends_at:date(-2)+'T15:00Z'}).eq('id',event))
    const report=(client:typeof manager)=>client.rpc('training_attendance_summary',{p_org:club,p_team:team,p_season:season})
    assert.deepEqual(ok(await report(visitor.client)),[])
    const rows=ok(await report(manager))
    assert.equal(rows.length,1)
    assert.equal(rows[0].absent,1)
    assert.equal(rows[0].present,0)
    assert.equal(ok(await reply(null)),null)
    const closed=ok(await manager.rpc('preview_calendar_roster_email',arg))
    assert.ok(closed.every((r:{status:string})=>r.status==='closed'))
    console.log('FCFS-03/04 passed: recurring, update, cancellation, roster preview, cutoff, audited correction, unlinked guardian and cross-club denial, attendance separate from RSVP')
    return
  }
  if (Deno.args.includes('--officials')) {
    const admin = staff.client
    const directory = { organisation_id: club, first_name: 'Test', last_name: 'Official', role: 'Club official' }
    const profile = ok(await admin.from('coaches').insert(directory).select('id,team_id').single())
    assert.equal(profile.team_id,null)
    const view=(client:typeof guest)=>client.from('coaches').select('id').eq('id',profile.id)
    for(const client of [visitor.client,limited.client]){
        assert.deepEqual(ok(await view(client)),[])
        assert.ok((await client.from('coaches').insert(directory)).error)
    }
    const otherTeam=ok(await root.from('teams').select('id').eq('organisation_id',other).single()).id
    const teamB=uuid()
    await insert('teams',{id:teamB,organisation_id:club,name:'Other staff team'})
    const duty={organisation_id:club,user_id:limited.id,team_id:team,duty:'manager'}
    assert.ok((await admin.from('coaches').insert({...directory,team_id:otherTeam})).error)
    for(const role of ['Referee','Assistant referee','Coach','Team manager']){
        ok(await admin.from('coaches').update({team_id:team,role}).eq('id',profile.id).select('id').single())
    }
    for(const active of [false,true]){
        assert.equal(ok(await admin.from('coaches').update({active}).eq('id',profile.id).select('active').single()).active,active)
    }
    const can = async (id:string)=>ok(await limited.client.rpc('calendar_can_manage',{p_org:club,p_team:id}))
    assert.equal(await can(team),false)
    for(const bad of [{user_id:visitor.id},{team_id:otherTeam},{user_id:staff.id}]){
        assert.ok((await admin.from('club_calendar_coaches').insert({...duty,...bad})).error)
    }
    assert.ok((await limited.client.from('club_calendar_coaches').insert(duty)).error)
    for(const value of ['coach','manager','official']){
        ok(await admin.from('club_calendar_coaches').upsert({...duty,duty:value},{onConflict:'team_id,user_id'}))
        assert.equal(await can(team),true)
        assert.equal(await can(teamB),false)
        assert.equal(await can(otherTeam),false)
    }
    const toggle=(client:typeof admin,active:boolean)=>client.from('organisation_memberships')
      .update({active}).eq('organisation_id',club).eq('user_id',limited.id)
      .eq('role','match_official').eq('active',!active).select('id').single()
    assert.ok((await toggle(visitor.client,false)).error)
    ok(await toggle(admin,false))
    assert.equal(await can(team),false)
    assert.ok((await toggle(limited.client,true)).error)
    assert.ok((await admin.from('club_calendar_coaches').upsert(duty,{onConflict:'team_id,user_id'})).error)
    ok(await toggle(admin,true))
    assert.equal(await can(team),true)
    ok(await root.from('profiles').update({active:false}).eq('id',limited.id))
    assert.equal(await can(team),false)
    ok(await root.from('profiles').update({active:true}).eq('id',limited.id))
    assert.deepEqual(ok(await view(limited.client)),[])
    ok(await admin.from('club_calendar_coaches').delete().eq('organisation_id',club).eq('team_id',team).eq('user_id',limited.id).select('team_id').single())
    assert.equal(await can(team),false)
    console.log('FCFS-01 passed: independent directory, reassignment, archive/restore, three duties, team-only access, revocation and cross-club denial')
    return
  }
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
  const endpoints = new Map<string,typeof charges>()
  try {
    Object.defineProperty(Deno, 'serve', {
      value: (fn: typeof charges) => {
        charges = fn
      },
      configurable: true,
    })
    if (Deno.args.includes('--claims')) {
      await import('../../supabase/functions/club-finance-dashboard/index.ts')
      endpoints.set('dashboard',charges)
      await import('../../supabase/functions/club-finance-expenses/index.ts')
      endpoints.set('expenses',charges)
      await import('../../supabase/functions/club-finance-income/index.ts')
      endpoints.set('income',charges)
      await import('../../supabase/functions/club-finance-ledger/index.ts')
      endpoints.set('ledger',charges)
      await import('../../supabase/functions/club-finance-payments/index.ts')
      endpoints.set('payments',charges)
      await import('../../supabase/functions/club-finance-reports/index.ts')
      endpoints.set('reports',charges)
    }
    await import('../../supabase/functions/club-finance-charges/index.ts')
    endpoints.set('charges',charges)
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
  if (Deno.args.includes('--private-requests')) {
    const refs = new Set<string>()
    for (const id of chargeIds) {
      const params={p_org:club,p_charge:id}
      const issue=ok(await finance.client.rpc('finance_request_preview',params))
      assert.equal(issue.batch,batch.requestId)
      assert.match(issue.reference,/^THQ-[A-F0-9]{16}$/)
      refs.add(issue.reference)
      assert.ok((await visitor.client.rpc('finance_request_preview',params)).error)
      assert.equal(ok(await finance.client.rpc('private_finance_request',{p_issue:issue.issue})),null)
      assert.ok((await guest.rpc('private_finance_request',{p_issue:issue.issue})).error)
    }
    assert.equal(refs.size,2)
    assert.ok((await limited.client.rpc('finance_links',{p_org:club})).error)
    assert.ok((await visitor.client.rpc('finance_links',{p_org:club})).error)
    console.log('FIN-003/005 unique references, tenant, role, anonymous and recipient isolation passed')
  }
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
  const platform=await user()
  await insert('platform_admins',{user_id:platform.id,active:true})
  const rejected=ok(await claim(staff.client))
  assert.ok((await review(platform.client,rejected)).error)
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
  const edge=async (account:typeof staff, expected:number, names=[...endpoints.keys()], extra={})=>{
    for(const name of names){
      const res=await endpoints.get(name)!(request(account.token,{
        organisationId:club,seasonId:season,playerId:one.player_id,action:'list',...extra
      }))
      assert.equal(res.status,expected,name+' expected '+expected+' got '+res.status)
    }
  }
  const denyFinance=async(account:typeof staff)=>{
    await edge(account,403)
    const payment=await account.client.rpc('club_finance_record_payment',{
      p_organisation_id:club,p_team_id:team,p_season_id:season,p_currency:'GBP',p_amount:1,
      p_method:'cash',p_status:'recorded',p_player_id:one.player_id,p_account_id:null,p_payer_id:null,
      p_gateway_provider:null,p_gateway_ref:null,p_payment_reference:null,p_notes:null,p_payment_date:'2026-01-01',
      p_allocations:[{chargeId:charge,amount:1}]
    })
    assert.ok(payment.error)
    assert.match(payment.error.message,/access|permission/i)
    await submit(account.token,403,{requestId:uuid()})
    assert.equal(ok(await account.client.rpc('club_finance_has_full_access',{p_organisation_id:club})),false)
    assert.ok((await account.client.rpc('club_finance_dashboard_summary',{
        p_organisation_id:club,p_season_id:season,p_team_id:team})).error)
    for(const table of ['club_player_charges','club_finance_charge_balances','club_manual_claims',
        'club_finance_payments','club_finance_payment_allocations','club_finance_audit_log']){
      const data=ok(await account.client.from(table).select('organisation_id').eq('organisation_id',club))
      assert.equal(data.length,0,table)
    }
    assert.ok((await account.client.from('club_finance_access').insert({
      organisation_id:club,user_id:account.id,role:'finance_admin',active:true})).error)
    assert.ok((await account.client.rpc('club_finance_waive_charge',{p_charge_id:charge,p_amount:1,p_reason:'Denied'})).error)
    assert.ok((await claim(account.client,{p_amount:1,p_reference:uuid()})).error)
  }
  for(const client of [guest,platform.client,finance.client,visitor.client,limited.client]){
    const denied=await client.rpc('club_finance_recalculate_charge',{p_charge_id:charge})
    assert.ok(['42501','PGRST202'].includes(denied.error?.code??''),'internal reconciliation must not be exposed')
  }
  for(const account of [platform,visitor,limited])await denyFinance(account)
  console.log('FCFS-13 platform-only, foreign, unassigned and direct RPC denials passed')
  await edge(staff,200)
  await edge(finance,200)
  const change=async(active:boolean)=>ok(await root.from('organisation_memberships').update({active})
    .eq('organisation_id',club).eq('user_id',finance.id).select('active').single())
  await change(false)
  await denyFinance(finance)
  await change(true)
  ok(await root.from('club_finance_access').update({role:'finance_admin'}).eq('organisation_id',club).eq('user_id',finance.id))
  await edge(finance,200)
  ok(await root.from('club_finance_access').update({active:false}).eq('organisation_id',club).eq('user_id',finance.id))
  await denyFinance(finance)
  await insert('club_finance_access',{organisation_id:club,user_id:limited.id,role:'team_manager',team_id:team,active:true})
  await edge(limited,200,['dashboard','charges','payments'],{teamId:team})
  await edge(limited,403,['dashboard','charges','payments'],{teamId:uuid()})
  await edge(limited,403,['ledger','reports'])
  await submit(limited.token,403,{requestId:uuid()})
  console.log('FCFS-06 seven Edge handlers, active roles, revoked access and assigned-team checks passed')
  const cash={organisationId:club,seasonId:season,teamId:team,playerId:one.player_id,
      action:'record',gatewayProvider:'tournamenthq_manual',gatewayRef:uuid(),method:'cash',amount:1.25,currency:'GBP',paymentReference:'Synthetic cash',
      allocations:[{chargeId:charge,amount:1.25}]}
  await edge(platform,403,['payments'],cash)
  const record=(body:object)=>endpoints.get('payments')!(request(staff.token,body))
  const simultaneous=async (a:object,b:object)=>{
    const responses=await Promise.all([record(a),record(b)])
    assert.deepEqual(responses.map(r=>r.status).sort(),[201,400])
    for(const res of responses)await res.text()
  }
  await simultaneous(cash,cash)
  assert.equal(ok(await staff.client.from('club_finance_payments').select('id')
    .eq('organisation_id',club).eq('gateway_ref',cash.gatewayRef)).length,1)
  ok(await staff.client.rpc('club_finance_waive_charge',{p_charge_id:charge,p_amount:2.75,p_reason:'Synthetic waiver'}))
  const settled=ok(await staff.client.from('club_player_charges').select('amount_paid,waived_amount,payment_status').eq('id',charge).single())
  assert.deepEqual(settled,{amount_paid:7.25,waived_amount:2.75,payment_status:'waived'})
  const balance=rows.find(r=>r.squad_member_id===one.id)!
  const competing=()=>({...cash,gatewayRef:uuid(),amount:10,allocations:[{chargeId:balance.id,amount:10}]})
  await simultaneous(competing(),competing())
  assert.equal(ok(await staff.client.from('club_finance_payment_allocations').select('id')
      .eq('charge_id',balance.id)).length,1)
  const entries=ok(await staff.client.from('club_finance_payments').select('created_by')
      .eq('organisation_id',club).eq('method','cash'))
  assert.equal(entries.length,2)
  assert.ok(entries.every(row=>row.created_by===staff.id))
  console.log('FCFS-06 duplicate manual request, concurrent over-allocation, waiver and cash actor checks passed')
  console.log('FCFS-08 passed: individual and team fees, cash rejection, concurrent bank approval, balance and audit reconciliation')
})
