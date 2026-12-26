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
spec('squads','Squad reconciliation','FCFS-02 / REG-016 / CR-005','squad-registration.browser.test.mjs')
add('registration','Registration and invitations','REG-010–015','cucumber','@registration and not @database and not @local-api and not @communications-parity')
add('registration-db','Safeguarding and isolation','REG-011/012/015','cucumber','@registration and @database and not @local-api','academy')
add('registration-api','Guardian registration','REG-013–015','cucumber','@local-api','academy-api')
spec('signatures','Signature alternatives','UAT-014/015','registration-signature.browser.test.mjs')
add('communications','Communications parity','FCFS-10/11','cucumber','@communications-parity')
add('transport','Mocked ordinary email','REC-007','deno',['tests/whatsapp/ordinaryClubEmailTransport.test.ts'])
spec('overview','Finance overview and role controls','FCFS-06/13 FIN-007/008/010','finance-overview.browser.test.mjs')
spec('currency','Currency and precision','FCFS-06 FIN-002','club-finance-currency.test.mjs')
add('finance-edge','Finance authorisation and requests','FCFS-06/07/13','deno',['supabase/functions/club-finance-dashboard/authorization_test.ts','supabase/functions/club-finance-charges/recordRequests_test.ts'])
for(const [mode,label,req] of [['seasons','Season ownership','FCFS-01'],['officials','Staff activation and scope','FCFS-01/13'],['calendar','RSVP, history and attendance','FCFS-03/04'],['claims','Finance roles and reconciliation','FCFS-06/08/13 FIN-001/002/009/011']]){
    add('auth-'+mode,label,req,'auth',mode,'fcfs')
}
add('compatibility','Football and basketball rules','FCFS-14 MULTI-01','node','tests/multi-sport.test.cjs','','cross-sport')
add('basketball','Official scoring and publication','FCFS-14 CR-010 BASKETBALL-01','cucumber','@local-basketball','sport','sport')
for (const browser of ['firefox','webkit']) {
    add('registration-'+browser,'Registration '+browser,'REG-013/014/015','cucumber','@registration and @'+browser)
    checks[checks.length-1].browser=browser
}
add('finance-db','Finance destination and recipient protections','FIN-003–006/008/010','cucumber','@finance-database','finance')
add('finance-race','Concurrent independent approvals','FIN-003','race','tests/security/finance-approval-race.py','finance')
for(const [name,req] of Object.entries({
    'admin-appearance.browser':'FCFS-14','club-squad-import':'CR-007','international-telephone':'FCFS-02',
    'player-external-identifiers':'UAT-007','registration-age-check':'REG-013',
    'registration-confirmation-sharing':'UAT-001','registration-invitation-message':'UAT-003',
    'registration-outcome-email-branding':'UAT-016','registration-styling.browser':'UAT-014',
    'tournament-admin-session':'FCFS-13','multi-sport-report':'FCFS-14'
}))spec(name.split('.')[0],name,req,name+'.test.mjs')
for(const name of ['articles-countdown-standings','goals-regression','media-publishing','result-score-pairing','site-visitors','tournament-matchday']){
    add('public-'+name,'Public '+name,'PUBLIC-01','node','tests/public/'+name+'.test.cjs')
}
for(const name of ['bhmff-finalists','bhmff-semi-final-publication','fixture-date-picker','delegated-invitations-assignments','safeguarding-contract','thq-phase1-regressions','repository-security']){
    spec(name,name,name.startsWith('bhmff')?'FOOTBALL-01':'FCFS-14',name+'.test.cjs')
}
add('acl-080','Notification, shared template and representative ACLs','CR-008','acl','tests/security/finance-acl-080.py','finance')
spec('distribution','Registration distribution and mailbox','CR-004/009 REG-016 UAT-010/019','registration-distribution.browser.test.mjs')
spec('individual-draft','Individual invitation draft and receipt state','CR-003','parent-registration.browser.test.mjs')
add('template-fixture','Offline status badge contract','CR-002','node','tests/whatsapp/reusableTemplates.browser.mjs')
add('tournament-ui','Tournament staff selection','CR-006','node','tests/whatsapp/tournamentCommunicationsUi.test.cjs')
add('tournament-directory','Directory inactive officials','CR-006','deno',['tests/whatsapp/tournamentCommunications.test.ts'])
add('signed-handler','Signed inbound handler with synthetic requests','CR-001','deno',['supabase/functions/platform-resend-inbound/handler_test.ts'])
add('signed-contract','Inbound and platform provider type contract','CR-001','typecheck',['supabase/functions/platform-resend-inbound/index.ts','supabase/functions/platform-customer-communications/index.ts'])
export default checks
