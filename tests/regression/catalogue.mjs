// Stable IDs are independent of feature titles and file paths.
const checks=[]
const add=(id,module,requirement,type,target,gate='',scope='shared')=>
    checks.push({id,module,requirement,type,target,gate,scope,...(scope==='sport'?{sport:'basketball'}:{}),sports:['football','basketball']})
const spec=(id,module,req,name,gate='')=>add(id,module,req,'node','tests/quality/'+name,gate)
add('setup','Club setup','FCFS-01','cucumber','@club-setup','season')
add('roles','Club access','REC-006','cucumber','@REC-006')
add('calendar','Staff, training and attendance','FCFS-01/03/04','cucumber','@FCFS-04')
add('trial-finance','Trial Centre and manual claims','REC-001/003 · FCFS-05/07/08','cucumber','@FCFS-08')
spec('trial','Trial safeguarding','REC-001','trial-guardian-recovery.test.mjs')
spec('youth','Guardian eligibility','FCFS-04','calendar-guardian.test.mjs')
add('import','Smart Import and siblings','FCFS-02 / CR-007','cucumber','@local-squad-import','academy')
spec('squads','Squad reconciliation','FCFS-02 / REG-016','squad-registration.browser.test.mjs')
add('registration','Registration and invitations','REG-010–015','cucumber','@registration and not @database and not @local-api and not @communications-parity')
add('registration-db','Safeguarding and isolation','REG-011/012/015','cucumber','@registration and @database and not @local-api','academy')
add('registration-api','Guardian registration','REG-013–015','cucumber','@local-api','academy-api')
spec('signatures','Signature alternatives','UAT-014/015','registration-signature.browser.test.mjs')
add('communications','Communications parity','FCFS-10/11','cucumber','@communications-parity')
add('transport','Mocked ordinary email','REC-007','deno',['tests/whatsapp/ordinaryClubEmailTransport.test.ts'])
spec('overview','Finance overview and role controls','FCFS-06/13','finance-overview.browser.test.mjs')
spec('currency','Currency and precision','FCFS-06','club-finance-currency.test.mjs')
add('finance-edge','Finance authorisation and requests','FCFS-06/07/13','deno',['supabase/functions/club-finance-dashboard/authorization_test.ts','supabase/functions/club-finance-charges/recordRequests_test.ts'])
for(const [mode,label,req] of [['seasons','Season ownership','FCFS-01'],['officials','Staff activation and scope','FCFS-01/13'],['calendar','RSVP, history and attendance','FCFS-03/04'],['claims','Finance roles and reconciliation','FCFS-06/08/13']]){
    add('auth-'+mode,label,req,'auth',mode,'fcfs')
}
add('compatibility','Football and basketball rules','FCFS-14','node','tests/multi-sport.test.cjs','','cross-sport')
add('basketball','Official scoring and publication','FCFS-14','basketball','tests/multi-sport-auth.cjs','sport','sport')
export default checks
