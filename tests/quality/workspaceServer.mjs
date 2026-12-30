import {readFileSync} from 'node:fs'
import {createServer} from 'vite'
import tailwindcss from '@tailwindcss/vite'

export function workspaceServer({appearance=false}={}) {
    const fixtures={
        supabaseClient:`const chain=new Proxy({}, {get(_,key){if(key==='single' && ${appearance})return async()=>({data:{name:'Academy FC',public_site_enabled:!!window.syntheticLive}});if(key==='then')return resolve=>resolve({data:[],count:0,error:null});return ()=>chain}})
            export const supabase={from:()=>chain,channel:()=>chain,removeChannel:()=>{},functions:{invoke:async name=>({data:name==='get-platform-operations'?{
                generatedAt:'2026-12-30T06:00Z',queryDurationMs:20,
                overview:{totalOrganisations:2,activeOrganisations:2,clubs:1,competitionOrganisers:1,starter:1,professional:1,
                    enterprise:0,activeSubscriptions:2,trialSubscriptions:0,pastDue:0,suspended:0,scheduledCancellations:0,
                    activeAdministrators:2,createdLast7Days:0,createdLast30Days:0,checkoutPending:0},
                revenue:{available:false,monthlySubscriptions:0,annualSubscriptions:0,liveBillingRecords:0,legacyOrTestBillingRecords:0},
                health:[{id:'a',label:'Database',status:'healthy',message:'Available',checkedAt:'2026-12-30T06:00Z'}],
                customers:[],events:[],diagnostics:[{id:'demo',severity:'warning',code:'example',message:'Synthetic warning'}]
            }:null})},rpc:async name=>({data:name==='list_club_registration_workspace'?{scopes:[],declarations:[],links:[],submissions:[]}:[]})}`,
        organisationContent:"export const getOrganisationPublicSiteUrl=()=>'/public'",
        productionTelemetry:'export function installProductionTelemetry(){};export function captureProductionIssue(){}',
        usePendingRegistrations:'export const usePendingRegistrations=()=>0,registrationReviewChanged="review",registrationSubmissionReceived="submission"',

        CompetitionContext:`import {useSyncExternalStore} from 'react'
            const list=[{id:'a',name:'Summer Cup',sport:'football'},{id:'b',name:'Academy Invitational',sport:'basketball'}]
            let selected=list[0]
            const subs=new Set()
            function subscribe(fn){subs.add(fn);return ()=>subs.delete(fn)}
            function setCurrentCompetition(value){selected=list.find(c=>c.id===value.id);subs.forEach(fn=>fn())}
            export function useCompetition(){const currentCompetition=useSyncExternalStore(subscribe,()=>selected);return {currentCompetition,currentCompetitionId:currentCompetition.id,setCurrentCompetition}}`,
        competitionService:"export const competitionService={getAll:async()=>[{id:'a',name:'Summer Cup'},{id:'b',name:'Academy Invitational'}]}",
        entry:`import {createRoot} from 'react-dom/client'
            import {createElement as h} from 'react'
            import {AdminPortal} from '/src/components/AdminPortal'
            import {OrganisationProvider} from '/src/context/OrganisationContext'
            import '/src/styles.css'
            import '/src/components/admin/AdminNotifications.css'
            const root=createRoot(document.getElementById('root'))
            function access(id,role,user='tester',active=true){
                const club=id==='club'
                return {organisation:{id,slug:id,name:club?'Academy FC':'Summer Cup Organisers',organisation_type:club?'club':'competition_organiser',
                    status:'active',subscription_plan:'professional',subscription_status:'active',participant_terminology:'school'},
                    membership:{role,user_id:user,organisation_id:id,active}}
            }
            window.show=({kind='club',role='super_admin',multi=false,expired=false,long=false,id='tester',foreign=false,plan='professional',revoked=false})=>{
                const platform=kind==='platform'
                const items=[access('club',role,id),access('tournament',role,id)]
                const current=items[multi&&localStorage.getItem('tournamenthq-current-organisation')==='club'?0:platform||kind==='tournament'?1:0]
                current.organisation.subscription_plan=plan
                if(expired)Object.assign(current.organisation,{subscription_status:'trial',pilot_expires_at:'2001-01-01'})
                if(long)current.organisation.name='International Academy '+'LongName'.repeat(20)
                if(foreign)current.membership.user_id='other'
                if(revoked)current.membership.active=false
                const organisationAccess=multi?[...items,access('hidden',role,'other'),access('revoked',role,id,false)]:[current]
                const profile={id,full_name:'Sample administrator',role,active:true,isPlatformAdmin:platform,organisationAccess,currentOrganisation:current.organisation,currentMembership:current.membership}
                root.render(h(OrganisationProvider,{profile},h(AdminPortal,{profile,onLogout:()=>{}})))
            }
            window.show(JSON.parse(new URLSearchParams(location.search).get('fixture')))`
    }
    const real=['AdminNotifications','CommunicationsManager','TournamentCommunications','CustomerCommunications','WhatsAppConnectionPanel','ClubRegistrations','FixturesManager','SupportCentre','AdminHeader','CompetitionSelector','AdminAppearance','accessControl','OrganisationContext','pilot','TournamentHQBrand']
    if(appearance){
        real.push('SquadManager','ClubProfileWebsiteManager','PlatformOperationsDashboard')
        fixtures.SponsorsManager=`
            import {createElement as h} from 'react'
            import {SponsorsTable} from '/src/components/admin/Sponsors/SponsorsTable'
            export function SponsorsManager(){
                return h(SponsorsTable,{sponsors:[{id:'one',name:'Example Partner',active:true,website_url:'https://example.invalid'}]})
            }`
        fixtures.clubFixtureService=`export const clubFixtureService={getSeasons:async()=>[
            {id:'summer',name:'Summer',season_label:'2026/27',status:'active'},
            {id:'winter',name:'Winter',season_label:'2027/28',status:'planned'}
        ]}`
        fixtures.clubTeamSeasonService=`export const clubTeamSeasonService={getTeamSeasons:async(org,season)=>
            (season==='summer'?['United','Rovers']:[]).map(name=>({
                id:name,team_id:name,team:{name},season_id:season,payment_model:'none',monthly_fee_amount:0,
                matchday_sub_amount:0,monthly_due_day:1,yellow_card_fine_amount:0,red_card_fine_amount:0
            }))}`
        fixtures.clubSquadService=`export const clubSquadService={guardianStatuses:async()=>[],getSquad:async(...args)=>{
            window.squadRead=args
            return []
        }}`
        fixtures.entry+="\nimport '/src/pages/public/registrationWizard.css'"
    }
    const source=readFileSync('src/components/AdminPortal.tsx','utf8')
    for(const [,names,path] of source.matchAll(/^import ([^'"]+?) from '([^']+)'/gm)){
        const key=path.split('/').pop()
        if(!path.startsWith('.')||key in fixtures||real.includes(key)||names.startsWith('type ')||path.includes('navigation')||path.includes('WorkspaceNavigation'))continue
        const name=names.replace(/[{}]/g,'').trim()
        if(!/^\w+$/.test(name))continue
        fixtures[key]=`import {createElement as h} from 'react'; export ${names.includes('{')?'':'default '}function ${name}({children}){return children??h('section',{'data-view':'${name}',style:{padding:24}},h('h2',null,'${name}'.replace(/([a-z])([A-Z])/g,'$1 $2')),h('p',null,'Synthetic navigation fixture'))}`
    }
    return createServer({cacheDir:appearance?'node_modules/.vite-thq74':'node_modules/.vite-nav',configFile:false,envFile:false,server:{host:'127.0.0.1',port:0},logLevel:'error',esbuild:{jsx:'automatic'},
        define:{'import.meta.env.VITE_PARENT_REGISTRATION_PREVIEW':'"true"','import.meta.env.VITE_ACADEMY_REGISTRATION_ORGANISATION_ID':'"club"'},
        plugins:[tailwindcss(),{name:'local-navigation',enforce:'pre',
            resolveId(source){const k=source.split('/').pop();if(Object.hasOwn(fixtures,k))return '\0fixture-'+k},
            load(id){if(id.startsWith('\0fixture-'))return fixtures[id.slice(9)]},
            configureServer(vite){vite.middlewares.use((req,res,next)=>{
                if(!req.url.startsWith('/test?'))return next()
                res.setHeader('Content-Type','text/html')
                res.end('<meta name="viewport" content="width=device-width"><div id="root"></div><script type="module" src="/entry"></script>')
            })}
        }]})
}
