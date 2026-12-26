# Only the synthetic local 080 stack. Creates isolated test teams and audit records.
import subprocess
import uuid

def connection():
    return subprocess.Popen(['docker','exec','-i','supabase_db_thq-rec-auth-080',
        'psql','-XqAt','-U','supabase_admin','-d','postgres','-v','ON_ERROR_STOP=1'],
        stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)

def execute(sql):
    p=connection()
    result,err=p.communicate(sql, timeout=25)
    if p.returncode: raise RuntimeError(err[:300])
    return result.strip()

def send(p,sql):
    p.stdin.write(sql+'\n')
    p.stdin.flush()

def race(level):
    org,author,reviewer=execute("""
    select a.organisation_id,a.user_id,m.user_id
    from public.club_finance_access a join public.organisation_memberships m using(organisation_id)
    join public.organisations o on o.id=a.organisation_id
    join public.organisation_memberships f on f.user_id=a.user_id and f.organisation_id=o.id
    join public.profiles p on p.id=f.user_id join public.profiles q on q.id=m.user_id
    where a.role in ('treasurer','finance_admin') and a.active and f.active and m.active and m.role='super_admin'
    and p.active and q.active and o.status='active' and o.organisation_type='club' and m.user_id<>a.user_id limit 1;

    """).split('|')
    route,team,first,second,session=[uuid.uuid4() for _ in range(5)]
    execute(f"""
        begin;
        insert into public.teams(id,organisation_id,name) values('{team}','{org}','Synthetic concurrency {team}');
        insert into auth.sessions(id,user_id,created_at) values('{session}','{reviewer}',now());
        insert into public.finance_verified_routes(id,organisation_id,provider,endpoint,currency,evidence_id,verified_by,valid_until)
        values('{route}','{org}','Test','https://bank.example/{route}','GBP','test-only','{author}',now()+interval '1 hour');
        insert into public.finance_link_versions(id,organisation_id,team_id,route_id,label,expires_at,created_by)
        select id,'{org}','{team}','{route}','Concurrent',now()+interval '1 hour','{author}'
        from unnest(array['{first}'::uuid,'{second}'::uuid]) id;
        commit;""")
    a,b=connection(),connection()
    try:
        for p in (a,b):
            send(p,f"""begin isolation level {level};
                set local statement_timeout='15s';
                set local role authenticated;
                set local request.jwt.claims='{{"sub":"{reviewer}","session_id":"{session}"}}';
                select count(*) from public.finance_links('{org}');""")
            assert p.stdout.readline().strip()=='1'
        def approve(id):
            return f"""select public.finance_links('{org}','approved','{{"id":"{id}","reason":"Synthetic review"}}') is not null;"""
        send(a,approve(first))
        assert a.stdout.readline().strip()=='t',a.stderr.readline()
        send(b,approve(second)+'commit;')
        send(a,"select pg_sleep(0.25); commit;")
        a.communicate(timeout=20)
        _,err=b.communicate(timeout=20)
        assert a.returncode==0 and b.returncode!=0,err
        assert ('Suspend the current' if level=='read committed' else 'could not serialize') in err,err
        assert execute(f"select count(*) from public.finance_link_status where team_id='{team}' and state='approved'")=='1'
        print(level,'one committed, one denied')
    finally:
        for p in (a,b):
            if p.poll() is None: p.communicate('rollback;',timeout=20)

for isolation in ('read committed','repeatable read'):
    race(isolation)
