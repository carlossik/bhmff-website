import { Activity, Banknote, BarChart3, Bot, Building2, CalendarDays, CircleUserRound, ClipboardList, Flag, Gavel, Handshake, Image, Layers3, LayoutDashboard, Mail, MapPin, MessagesSquare, Newspaper, Palette, ScrollText, Shield, Target, Trophy, UserPlus, Users } from 'lucide-react'
import type { AdminModule, OrganisationAccess } from '../../../services/accessControl'
import { getParticipantLabels } from '../../../config/participantTerminology'

export const icons = {
    'Dashboard': LayoutDashboard,
    'Communications': MessagesSquare,
    'Customer Communications': Mail,
    'Customer Support Centre': MessagesSquare,
    'Organisations': Building2,
    'Club Profile & Website': Palette,
    'Competitions': Trophy,
    'Tournament Rules': ScrollText,
    'Seasons': CalendarDays,
    'Squad': Users,
    'Registrations': ClipboardList,
    'Trial Centre': UserPlus,
    'Clubs': Shield,
    'Teams': Users,
    'Competition Teams': Flag,
    'Groups': Layers3,
    'Venues': MapPin,
    'Sports Officials': Gavel,
    'AI Tournament Director': Bot,
    'Auto Fixture Generator': CalendarDays,
    'Calendar': CalendarDays,
    'Fixtures': CalendarDays,
    'Match Centre': ClipboardList,
    'Results': BarChart3,
    'Goals': Target,
    'Club Finance': Banknote,
    'Sponsors': Handshake,
    'Articles': Newspaper,
    'Media': Image,
    'Enquiries': Mail,
    'Platform Operations': Activity,
    'User Access': CircleUserRound,
    'WhatsApp Setup': MessagesSquare,
} as const satisfies Partial<Record<AdminModule,unknown>>

export type Route = keyof typeof icons
export type Workspace = 'club' | 'tournament' | 'platform'
export const adminTabs = Object.keys(icons) as Route[]
export const workspaceNames = {club:'Club Administration', tournament:'Tournament Administration', platform:'Platform Administration'}

export function memberships(access: OrganisationAccess[], user: string) {
    return access.filter(({membership:m,organisation:o}) =>
        m?.active && m.user_id===user && m.organisation_id===o.id && o.status==='active')
}

type Group = [title:string, routes:Route[], expanded?:boolean]
const groups:Record<Workspace,Group[]> = {
    club:[
        ['People & Membership',['Registrations','Squad','Teams','Trial Centre'],true],
        ['Club Operations',['Calendar','Fixtures','Match Centre','Results','Goals','Sports Officials','Communications','Club Finance'],true],
        ['Content & Commercial',['Club Profile & Website','Articles','Media','Sponsors','Enquiries']],
        ['Club Settings',['Seasons','User Access','WhatsApp Setup']],
    ],
    tournament:[
        ['Competition Management',['Competitions','Competition Teams','Clubs','Teams','Tournament Rules','Groups','Venues'],true],
        ['Match Operations',['Fixtures','Auto Fixture Generator','Match Centre','Sports Officials','Results','Goals'],true],
        ['Communications',['Communications']],
        ['Content & Commercial',['Articles','Media','Sponsors','Enquiries','Club Finance']],
        ['Administration',['AI Tournament Director','User Access']],
    ],
    platform:[
        ['Customer Management',['Organisations'],true],
        ['Operations & Support',['Customer Support Centre','Platform Operations','Customer Communications'],true],
    ],
}
const aliases:Partial<Record<Route,string>> = {
    'Registrations':'registration enrolment enrollment applications registration links',
    'Squad':'players membership parents guardians',
    'Club Finance':'payments expenses receipts dues income fees reports intelligent finance',
    'Club Profile & Website':'website content club settings',
    'Seasons':'club settings',
    'User Access':'permissions roles settings',
    'WhatsApp Setup':'club settings configuration',
    'Communications':'messages email inbox history',
    'Customer Communications':'messages email history',
    'Customer Support Centre':'support cases diagnostics',
    'Organisations':'organisation management customers',
    'Competitions':'tournaments competition format',
    'Competition Teams':'participating teams team entries tournament entries registration',
    'AI Tournament Director':'aitd',
    'Auto Fixture Generator':'schedule generator',
    'Fixtures':'schedule scheduling matches',
    'Results':'scores results statistics',
    'Goals':'statistics',
    'Sponsors':'commercial sponsorship',
    'Sports Officials':'referees',
    'Calendar':'training sessions availability',
    'Trial Centre':'trials',
}

// Only authorised modules reach the tree. Unknown placements retain the original label.
export function navigation(kind:Workspace, allowed:readonly AdminModule[], terms?:string|null){
    const labels:Partial<Record<Route,string>>={
        Squad:'Players & Squad',
        Clubs:getParticipantLabels(terms).plural,
        Communications:kind==='club'?'Communications Centre':'Tournament Communications',
        'Customer Communications':'Platform Communications',
        'Customer Support Centre':'Support Centre',
        Organisations:'Organisation Management',
    }
    const remaining=new Set(adminTabs.filter(id=>allowed.includes(id)))
    const make=(id:Route)=>({id,icon:icons[id],label:labels[id]??id,aliases:aliases[id]??''})
    const home=remaining.delete('Dashboard')?make('Dashboard'):null
    const sections=groups[kind].map(([title,ids,expanded])=>({
        title,expanded,items:ids.filter(id=>remaining.delete(id)).map(make)
    })).filter(group=>group.items.length)
    if(remaining.size)sections.push({title:'Other tools',expanded:false,items:[...remaining].map(make)})
    return {sections,home}
}
export type Tree=ReturnType<typeof navigation>
export type Leaf=Tree['sections'][number]['items'][number]
export function search(tree:Tree,query:string){
    const text=query.toLowerCase().trim()
    const all=[...(tree.home?[{item:tree.home,group:'Overview'}]:[]),
        ...tree.sections.flatMap(g=>g.items.map(item=>({item,group:g.title})))]
    return all.map(entry=>{
        const {label,id,aliases}=entry.item
        const terms=[label,id,aliases,entry.group].join(' ').toLowerCase()
        return {...entry,rank: label.toLowerCase().startsWith(text)?0:
            label.toLowerCase().includes(text)?1:text.split(/\s+/).every(word=>terms.includes(word))?2:3}
    }).filter(entry=>entry.rank<3).sort((a,b)=>a.rank-b.rank)
}
