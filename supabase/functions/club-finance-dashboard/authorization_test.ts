import { ClubFinanceError, requireClubFinanceAccess } from '../_shared/clubFinance.ts'

Deno.test('Finance Edge guard uses active club and scoped Finance assignments, never platform support', async () => {
    const env = { SUPABASE_URL: 'https://finance-test.example.invalid', SUPABASE_ANON_KEY: 'fixture-anon', SUPABASE_SERVICE_ROLE_KEY: 'fixture-service' }
    const previous = Object.keys(env).map(name => [name, Deno.env.get(name)] as const)
    const fetchBefore = globalThis.fetch
    const org = 'fa000000-0000-4000-8000-000000000101'
    const team = 'fa000000-0000-4000-8000-000000000201'
    const otherTeam = 'fa000000-0000-4000-8000-000000000202'
    const request = new Request(env.SUPABASE_URL, {headers: {Authorization: 'Bearer synthetic-finance-user'}})
    let activeProfile = true
    let membership: { role: string; active: boolean } | null = { role: 'super_admin', active: true }
    let grants: { role: string; team_id: string | null; active: boolean }[] = []
    let auditedDenials = 0
    try {
        for (const [name, value] of Object.entries(env)) Deno.env.set(name, value)
        globalThis.fetch = async input => {
            const url = new URL(input instanceof Request ? input.url : input)
            if (url.origin !== env.SUPABASE_URL) throw Error('Test tried to access an external endpoint.')
            switch (url.pathname.split('/').at(-1)) {
                case 'user': return Response.json({ id: 'fa000000-0000-4000-8000-000000000001' })
                case 'organisations': return Response.json([{ id: org, status: 'active', organisation_type: 'club', currency: 'GBP' }])
                case 'profiles': return Response.json([{ active: activeProfile }])
                case 'organisation_memberships':
                    if (url.searchParams.get('organisation_id') !== 'eq.' + org) throw Error('Unscoped membership lookup')
                    return Response.json(membership ? [membership] : [])
                case 'club_finance_access':
                    if (url.searchParams.get('organisation_id') !== 'eq.' + org) throw Error('Unscoped Finance lookup')
                    return Response.json(grants)
                case 'platform_operations_events': auditedDenials++; return new Response(null, { status: 201 })
                default: throw Error('Unexpected lookup: ' + url.pathname)
            }
        }
        const expectRole = async (role: string, options?: { full?: boolean; teamId?: string }) => {
            if ((await requireClubFinanceAccess(request, org, options)).role !== role) throw Error('Finance role mismatch: ' + role)
        }
        const deny = async (options?: { full?: boolean; teamId?: string }) => {
            try {
                await requireClubFinanceAccess(request, org, options)
                throw Error('Unexpected Finance access')
            } catch (error) {
                if (!(error instanceof ClubFinanceError) || error.status !== 403) throw error
            }
        }
        await expectRole('super_admin')
        membership = { role: 'match_official', active: true }
        await deny({ full: true })
        for (const role of ['treasurer', 'finance_admin']) {
            grants = [{ role, team_id: null, active: true }]
            await expectRole(role, { full: true })
        }
        grants = [{ role: 'team_manager', team_id: team, active: true }]
        await expectRole('team_manager', { teamId: team })
        await deny({ teamId: otherTeam })
        await deny({ full: true })
        membership = null
        await deny({ teamId: team })
        membership = { role: 'super_admin', active: true }
        activeProfile = false
        await deny()
        if (auditedDenials !== 5) throw Error('Missing bounded Finance denial audit')
    } finally {
        globalThis.fetch = fetchBefore
        for (const [name, value] of previous) {
            if (value === undefined) Deno.env.delete(name)
            else Deno.env.set(name, value)
        }
    }
})

Deno.test('mixed dashboard keeps each recent expense currency and withholds combined totals', async () => {
    const org = 'fa000000-0000-4000-8000-000000000101'
    const actor = 'fa000000-0000-4000-8000-000000000001'
    const origin = 'https://finance-test.example.invalid'
    const env = { SUPABASE_URL: origin, SUPABASE_ANON_KEY: 'fixture-anon', SUPABASE_SERVICE_ROLE_KEY: 'fixture-service' }
    const previous = Object.keys(env).map(name => [name, Deno.env.get(name)] as const)
    const restoreFetch = globalThis.fetch
    const restoreServe = Deno.serve
    let handler: ((request: Request) => Response | Promise<Response>) | undefined
    try {
        for (const [name, value] of Object.entries(env)) Deno.env.set(name,value)
        Deno.serve = ((callback: typeof handler) => { handler = callback }) as typeof Deno.serve
        globalThis.fetch = async input => {
            const url = new URL(input instanceof Request ? input.url : input)
            if (url.origin !== origin) throw Error('Unexpected network target')
            switch (url.pathname.split('/').at(-1)) {
                case 'user': return Response.json({ id: actor })
                case 'organisations': return Response.json([{ id: org, status: 'active', organisation_type: 'club', currency: 'GBP' }])
                case 'profiles': return Response.json([{ active: true }])
                case 'organisation_memberships': return Response.json([{ role: 'super_admin', active: true }])
                case 'club_finance_access':
                case 'club_player_charges':
                case 'club_finance_accounts': return Response.json([])
                case 'club_finance_dashboard_summary':
                case 'club_finance_monthly_trend':
                    return Response.json({ code: '22023', message: 'Combined balances are unavailable.' }, { status: 400 })
                case 'club_finance_expenses':
                    if (url.searchParams.get('organisation_id') !== 'eq.' + org) throw Error('Unscoped expense lookup')
                    if (!url.searchParams.get('select')?.includes('currency')) throw Error('Expense currency was not selected')
                    return Response.json(['GBP', 'GHS', 'NGN'].map((currency, index) => ({
                        id: String(index), description: 'Synthetic expense', amount: '12.50', tax_amount: '0.25', currency,
                        expense_date: '2026-12-01', status: 'paid',
                    })))
                default: throw Error('Unexpected lookup: ' + url.pathname)
            }
        }
        await import('./index.ts')
        if (!handler) throw Error('Dashboard handler unavailable')
        const response = await handler(new Request(origin + '/dashboard', {
            method: 'POST',
            headers: { Authorization: 'Bearer synthetic-finance-user', 'Content-Type': 'application/json' },
            body: JSON.stringify({ organisationId: org }),
        }))
        const dashboard = await response.json()
        if (response.status !== 200 || dashboard.summary !== null || dashboard.trend.length !== 0 ||
            dashboard.recentExpenses.map((expense: {currency: string}) => expense.currency).join(',') !== 'GBP,GHS,NGN' ||
            dashboard.recentExpenses.some((expense: {amount: number; taxAmount: number}) => expense.amount !== 12.5 || expense.taxAmount !== 0.25)) {
            throw Error('Mixed dashboard response did not preserve historical expense data')
        }
    } finally {
        globalThis.fetch = restoreFetch
        Deno.serve = restoreServe
        for (const [name, value] of previous) {
            if (value === undefined) Deno.env.delete(name)
            else Deno.env.set(name,value)
        }
    }
})
