"""CR-008. Disposable schema-only 080 restore with production-equivalent scoped grants."""
import pathlib
import re
import subprocess

root = pathlib.Path(__file__).resolve().parent
setup = (root/'restore-080-acls.sql').read_text(encoding='utf8')
for name in ('admin_notifications','customer_communications_membership','tournament_release_rls'):
    data=(root/(name+'.sql')).read_text(encoding='utf-8-sig')
    # The 080 restore already grants SELECT. Do not grant it inside the test.
    data=re.sub('(?mi)^grant select on public.communication_messages, public.communication_templates to authenticated;','',data)
    fixture=(root/'tournament_release_fixture.sql').read_text() if name=='tournament_release_rls' else ''
    sql,count=re.subn(r'(?im)^begin;',lambda _: "begin; set local thq.synthetic_stack='080';\n"+setup+'\n'+fixture+'\n',data,count=1)
    if count!=1 or not sql.strip().lower().endswith('rollback;') or re.search(r'(?i)\bcommit\s*;',sql):
        raise RuntimeError('Expected rollback-only test')
    result=subprocess.run(['docker','exec','-i','supabase_db_thq-rec-auth-080','psql','-XqAt','-U','supabase_admin',
        '-d','postgres','-v','ON_ERROR_STOP=1'],input=sql.encode(),capture_output=True,timeout=40)
    if result.returncode:
        raise RuntimeError(name+' failed: '+next((s[:140] for s in result.stderr.decode(errors='replace').splitlines() if 'ERROR:' in s),'fixture unavailable'))
    print(name,'rollback passed')
