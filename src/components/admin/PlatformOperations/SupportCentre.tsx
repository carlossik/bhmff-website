import { useEffect, useState } from 'react'
import { Activity, ChevronRight, Clock3, Headphones, Shield, TriangleAlert } from 'lucide-react'
import { supabase } from '../../../lib/supabaseClient'
import './SupportCentre.css'

type Case = { id: string; title: string; reason: string; state: string; priority: string; customer_name: string; engineer_name: string; organisation_id: string; expires_at: string | null; approved_at: string | null; created_at: string }
type Issue = { source?: string; channel?: string; provider?: string; processing_status?: string; status?: string; provider_code?: string; occurred_at?: string; queued_at?: string; severity?: string; function_name?: string; operation?: string; correlation_id?: string; response_code?: string; safe_detail?: string }
type Overview = { account: { status: string; plan: string; subscription: string; workspace_type: string } | null; failed_deliveries: number; events: Issue[]; deliveries: Issue[] }
type Entry = { id: number; actor_name: string; action: string; occurred_at: string }
const stateLabels: Record<string, string> = { pending: 'Pending approval', approved: 'Approved', active: 'Active session', rejected: 'Rejected', revoked: 'Revoked', ended: 'Closed', expired: 'Expired' }
const activityLabels: Record<string, string> = { pending: 'Support access requested', approved: 'Customer approved access', rejected: 'Customer rejected access', active: 'Support session started', revoked: 'Customer revoked access', ended: 'Support session ended', expired: 'Support access expired', 'diagnostics viewed': 'Scoped delivery summary viewed' }
const format = (value: string) => new Date(value).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })
const readable = (value: string) => value.replaceAll('_', ' ')
const ref = (id: string) => 'THQ-SUP-' + id.slice(0, 8).toUpperCase()

export function SupportCentre({ organisationId, targetId, notificationRevision }: { organisationId: string | null; targetId?: string | null; notificationRevision: number }) {
    const staff = !organisationId
    const [tab, setTab] = useState(staff ? 'Overview' : 'Access requests')
    const [cases, setCases] = useState<Case[]>([])
    const [customers, setCustomers] = useState<{id: string; name: string}[]>([])
    const [customer, setCustomer] = useState('')
    const [overview, setOverview] = useState<Overview | null>(null)
    const [history, setHistory] = useState<{ item: Case; entries: Entry[] } | null>(null)
    const [diagnostics, setDiagnostics] = useState<{ id: string; rows: { provider: string; status: string; deliveries: number }[] } | null>(null)
    const [query, setQuery] = useState('')
    const [status, setStatus] = useState('')
    const [priority, setPriority] = useState('')
    const [category, setCategory] = useState('')
    const [title, setTitle] = useState('')
    const [reason, setReason] = useState('')
    const [requestPriority, setRequestPriority] = useState('normal')
    const [error, setError] = useState('')
    const [busy, setBusy] = useState(false)
    const [expiryRevision, setExpiryRevision] = useState(0)
    const [now, setNow] = useState(Date.now())
    const scopedCases = cases.filter(item => !staff || !customer || item.organisation_id === customer)
    const active = scopedCases.find(item => item.state === 'active' && item.expires_at && Date.parse(item.expires_at) > now)
    const selectedName = customers.find(row => row.id === customer)?.name
    const effectiveState = (item: Case) => item.expires_at && ['approved','active'].includes(item.state) && Date.parse(item.expires_at) <= now ? 'expired' : item.state

    useEffect(() => {
        let alive = true
        void supabase.rpc('support_centre', { p_action: 'list', p_org: organisationId }).then(({ data, error }) => {
            if (!alive) return
            if (error) setError(error.message)
            else setCases(data ?? [])
        })
        return () => { alive = false }
    }, [organisationId, notificationRevision, expiryRevision])
    useEffect(() => {
        if (!staff) return
        let alive = true
        void supabase.rpc('support_centre', { p_action: 'customers' }).then(({ data, error }) => {
            if (!alive) return
            if (error) setError(error.message)
            else { setCustomers(data ?? []); setCustomer(current => current || data?.[0]?.id || '') }
        })
        return () => { alive = false }
    }, [staff])
    useEffect(() => {
        setOverview(null)
        if (!staff || !customer) return
        let alive = true
        void supabase.rpc('support_centre', { p_action: 'overview', p_org: customer }).then(({ data, error }) => {
            if (!alive) return
            if (error) setError(error.message)
            else setOverview(data)
        })
        return () => { alive = false }
    }, [staff, customer])
    useEffect(() => {
        if (!cases.some(item => item.expires_at && ['approved','active'].includes(item.state))) return
        const timer = window.setInterval(() => setNow(Date.now()), 1000)
        const deadlines = cases.flatMap(item => item.expires_at && ['approved','active'].includes(item.state) ? [Date.parse(item.expires_at)] : [])
        const expiry = window.setTimeout(() => setExpiryRevision(value => value + 1), Math.max(0, Math.min(...deadlines) - Date.now()) + 50)
        return () => { window.clearInterval(timer); window.clearTimeout(expiry) }
    }, [cases])
    useEffect(() => {
        if (!targetId) return
        const item = cases.find(row => row.id === targetId)
        if (item && staff) setCustomer(item.organisation_id)
        setStatus(''); setPriority(''); setQuery('')
        setTab(staff ? 'Support cases' : 'Access requests')
    }, [targetId, staff, cases])
    useEffect(() => {
        if (targetId && ['Support cases','Access requests'].includes(tab)) document.getElementById('support-' + targetId)?.scrollIntoView({ block: 'nearest' })
    }, [targetId, tab, cases])

    async function perform(action: string, item?: Case) {
        setBusy(true); setError('')
        try {
            const { data, error } = await supabase.rpc('support_centre', {
                p_action: action, p_org: action === 'request' ? customer : organisationId, p_case: item?.id ?? null,
                p_reason: action === 'request' ? reason : null, p_title: action === 'request' ? title : null,
                p_priority: action === 'request' ? requestPriority : null,
            })
            if (error) { setError(error.message); return }
            if (action === 'history' && item) { setHistory({ item, entries: data ?? [] }); setTab('Audit history'); return }
            if (action === 'diagnostics' && item) { setDiagnostics({ id: item.id, rows: data ?? [] }); setTab('Diagnostics'); return }
            setCases(current => [data, ...current.filter(row => row.id !== data.id)])
            if (action === 'request') { setTitle(''); setReason(''); setTab('Support cases') }
        } finally { setBusy(false) }
    }
    const matches = (text: string) => text.toLowerCase().includes(query.trim().toLowerCase())
    const issues = [...(overview?.deliveries ?? []), ...(overview?.events ?? [])]
    const visibleIssues = issues.filter(row => matches([row.channel,row.provider,row.source,row.status,row.processing_status,row.provider_code,row.operation,row.function_name,row.correlation_id,row.response_code].join(' ')) && (!category || row.channel === category || row.source === category))
    const visibleCases = scopedCases.filter(item => matches([ref(item.id),item.title,item.customer_name,item.engineer_name,item.reason].join(' ')) &&
        (!status || status === effectiveState(item)) && (!priority || priority === item.priority))
    const tabs = staff ? ['Overview','Support cases','Diagnostics','Access','Audit history'] : ['Access requests','Audit history']
    return <section className="thq-support" aria-label={staff ? 'Customer Support Centre' : 'Support access'}>
        <div className="thq-support-heading"><div><h1>{staff ? 'Customer Support Centre' : 'Support access'}</h1>
            <p>{staff ? 'Monitor, diagnose and resolve customer issues.' : 'Review and control TournamentHQ support access for your organisation.'}</p></div>
            {staff && <button className="thq-support-primary" onClick={() => setTab('Access')}><Shield size={16}/> Request temporary access</button>}
        </div>
        {error && <p role="alert" className="thq-support-alert">{error}</p>}
        {staff && <label className="thq-support-customer"><Shield size={21}/><span>Customer organisation
            <select aria-label="Customer organisation" value={customer} onChange={event => { setCustomer(event.target.value); setHistory(null); setDiagnostics(null) }}>
                <option value="">Select a customer</option>{customers.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select></span></label>}
        <div className="thq-support-metrics">
            {(staff ? [
                ['Service health', 'Unavailable'], ['Open cases', scopedCases.filter(item => ['pending','approved','active'].includes(effectiveState(item))).length],
                ['Active sessions', scopedCases.filter(item => effectiveState(item) === 'active').length], ['Failed deliveries · 24h', overview?.failed_deliveries ?? 'Unavailable'],
            ] : [
                ['Pending requests', scopedCases.filter(item => item.state === 'pending').length], ['Active sessions', scopedCases.filter(item => effectiveState(item) === 'active').length],
                ['Revoked sessions', scopedCases.filter(item => item.state === 'revoked').length],
            ]).map(([label,value]) => <div key={label}><span>{label}</span><strong className={value === 'Unavailable' ? 'thq-support-neutral' : undefined}>{value}</strong></div>)}
        </div>
        {staff && active && <aside className="thq-support-session"><Shield size={21}/><div><strong>Support mode · {active.customer_name}</strong>
            <p>{active.engineer_name} · {ref(active.id)} · Read-only delivery summary · {Math.ceil((Date.parse(active.expires_at!) - now) / 60000)} min remaining</p></div>
            <button disabled={busy} onClick={() => void perform('end',active)}>End session</button></aside>}
        <nav className="thq-support-tabs" aria-label="Support Centre sections">{tabs.map(label => <button key={label}
            aria-current={tab === label ? 'page' : undefined} onClick={() => { setTab(label); setQuery('') }}>{label}</button>)}</nav>

        {['Overview','Diagnostics'].includes(tab) && <div className="thq-support-section">
            <h2>{tab === 'Overview' ? 'Recent technical issues' : 'Technical diagnostics'}</h2>
            {tab === 'Diagnostics' && overview?.account && <div className="thq-support-panel"><strong>Customer account</strong>
                <p>{overview.account.status} · {overview.account.plan} plan · Subscription {overview.account.subscription} · {readable(overview.account.workspace_type)}</p>
                <p>Service availability and detailed permission diagnostics are unavailable in this environment.</p></div>}
            <div className="thq-support-filters"><input aria-label="Search technical issues" placeholder="Search technical issues" value={query} onChange={e=>setQuery(e.target.value)}/>
                <select aria-label="Diagnostic category" value={category} onChange={e=>setCategory(e.target.value)}>
                    <option value="">All categories</option><option value="email">Email delivery</option><option value="whatsapp">WhatsApp delivery</option>
                    <option value="client">Application errors</option><option value="edge_function">Edge functions and webhooks</option><option value="system">System events</option>
                </select></div>
            {visibleIssues.length ? visibleIssues.slice(0,tab === 'Overview' ? 5 : 60).map((row,index)=><div className="thq-support-issue" key={index}>
                <TriangleAlert size={17}/><div><strong>{row.channel ? readable(row.channel) + ' delivery' : row.function_name ?? readable(row.source ?? 'System event')}</strong>
                    <p>{readable(row.status ?? row.processing_status ?? 'Unknown')}{row.provider_code ? ' · Provider code ' + row.provider_code : ''}{row.response_code ? ' · HTTP ' + row.response_code : ''}</p>
                    {row.operation && <p>Operation · {row.operation}</p>}{row.safe_detail && <p>{row.safe_detail}</p>}
                    {row.correlation_id && <p>Correlation ID · {row.correlation_id}</p>}</div>
                <small>{format(row.occurred_at ?? row.queued_at!)}</small></div>) : <p>{overview ? 'No matching events.' : 'Technical telemetry unavailable.'}</p>}
            {tab === 'Diagnostics' && active && diagnostics?.id === active.id && <div className="thq-support-panel"><h2>Scoped delivery summary</h2>
                {diagnostics.rows.length ? diagnostics.rows.map(row=><p key={row.provider + row.status}>{row.provider} · {row.status} · {row.deliveries}</p>) : <p>No delivery records.</p>}</div>}
            {tab === 'Overview' && <button className="thq-support-link" onClick={() => setTab('Diagnostics')}>View diagnostics <ChevronRight size={16}/></button>}
        </div>}

        {['Support cases','Access requests'].includes(tab) && <div className="thq-support-section">
            <div className="thq-support-filters"><input aria-label="Search support cases" placeholder="Search support cases" value={query} onChange={e=>setQuery(e.target.value)}/>
                <select aria-label="Filter by status" value={status} onChange={e=>setStatus(e.target.value)}><option value="">All statuses</option>
                    {Object.entries(stateLabels).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select>
                <select aria-label="Filter by priority" value={priority} onChange={e=>setPriority(e.target.value)}><option value="">All priorities</option>
                    {['low','normal','high','urgent'].map(value=><option key={value}>{value}</option>)}</select></div>
            {!visibleCases.length && <p>No matching support cases.</p>}
            {visibleCases.map(item => {
                const state = effectiveState(item)
                const actions = staff ? state === 'approved' ? ['activate'] : state === 'active' ? ['diagnostics','end'] : []
                    : state === 'pending' ? ['approve','reject'] : ['active','approved'].includes(state) ? ['revoke'] : []
                return <article className="thq-support-panel" id={'support-' + item.id} key={item.id}>
                    <div className="thq-support-case-heading"><span>{ref(item.id)}</span><span className="thq-support-status" data-state={state}>{stateLabels[state] ?? state}</span></div>
                    <h2>{item.title}</h2><p>{item.reason}</p>
                    <dl><div><dt>Customer</dt><dd>{item.customer_name}</dd></div><div><dt>Requested by</dt><dd>{item.engineer_name}</dd></div>
                        <div><dt>Priority</dt><dd className="capitalize">{item.priority}</dd></div><div><dt>Scope</dt><dd>Read-only delivery summary · 15 minutes</dd></div>
                        <div><dt>Created</dt><dd>{format(item.created_at)}</dd></div>{item.approved_at && <div><dt>Approved</dt><dd>{format(item.approved_at)}</dd></div>}
                        {item.expires_at && <div><dt>Expires</dt><dd>{format(item.expires_at)}</dd></div>}</dl>
                    <div className="thq-support-actions">{actions.map(action => <button key={action} disabled={busy} data-action={action} onClick={() => void perform(action,item)}>
                        {({ activate:'Start session',diagnostics:'View scoped summary',end:'End session',approve:'Approve access',reject:'Reject request',revoke:'Revoke access' } as Record<string,string>)[action]}</button>)}
                        <button disabled={busy} onClick={() => void perform('history',item)}>Activity history</button></div>
                </article>
            })}
        </div>}

        {staff && tab === 'Access' && <div className="thq-support-section">
            <form className="thq-support-panel thq-support-form" onSubmit={event => { event.preventDefault(); void perform('request') }}>
                <h2>Temporary support access request</h2><p>{selectedName || 'Select a customer organisation above.'} · A case reference is assigned on submission.</p>
                <label>Issue title<input required maxLength={120} value={title} onChange={event=>setTitle(event.target.value)}/></label>
                <label>Reason<textarea required maxLength={500} value={reason} onChange={event=>setReason(event.target.value)}/></label>
                <label>Priority<select value={requestPriority} onChange={event=>setRequestPriority(event.target.value)}>{['low','normal','high','urgent'].map(value=><option key={value}>{value}</option>)}</select></label>
                <div className="thq-support-issue"><Clock3 size={17}/><div><strong>Read-only · 15 minutes from approval</strong><p>View aggregate delivery status for this customer. Message content, attachments and sending actions are excluded.</p></div></div>
                <button className="thq-support-primary" disabled={!customer || busy}>Request customer approval</button>
            </form>
        </div>}
        {tab === 'Audit history' && <div className="thq-support-section"><h2>Support activity</h2>
            <select aria-label="Audit case" value={history?.item.id ?? ''} onChange={e=>{ const item=scopedCases.find(row=>row.id===e.target.value); if(item) void perform('history',item); else setHistory(null) }}>
                <option value="">Select a support case</option>{scopedCases.map(item=><option key={item.id} value={item.id}>{ref(item.id)} · {item.title}</option>)}</select>
            {history && <ol className="thq-support-timeline">{history.entries.map(entry=><li key={entry.id}><Activity size={16}/><div>
                <strong>{activityLabels[entry.action] ?? entry.action}</strong><p>{entry.actor_name || (entry.action === 'expired' ? 'TournamentHQ system' : 'Support administrator')} · {ref(history.item.id)}</p></div>
                <time dateTime={entry.occurred_at}>{format(entry.occurred_at)}</time></li>)}</ol>}
        </div>}
        {staff && tab === 'Access' && <aside className="thq-support-panel thq-support-emergency"><Headphones size={19}/><div><strong>Emergency access</strong>
            <p>Activation is unavailable until step-up authentication and independent incident approval are enforced.</p></div></aside>}
    </section>
}
