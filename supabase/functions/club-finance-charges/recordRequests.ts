import { ClubFinanceError, optionalDate, requiredNumber, requiredString, validateFinanceAmounts,
    type ClubFinanceAccessContext } from '../_shared/clubFinance.ts'

export async function recordRequests(context: ClubFinanceAccessContext, body: Record<string, unknown>) {
    const { organisationId, role } = context
    if (body.organisationId !== organisationId || !['super_admin','treasurer','finance_admin'].includes(role)) {
        throw new ClubFinanceError(403, 'Full club finance access is required.')
    }
    const requestId = requiredString(body, 'requestId')
    if (!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(requestId) || body.currency !== context.currency) {
        throw new ClubFinanceError(400, 'Refresh the request and check the operating currency.')
    }
    const category = body.collectionCategory
    if (category !== undefined && (typeof category !== 'string' || !/^[a-z_]{1,50}$/.test(category))) {
        throw new ClubFinanceError(400, 'Invalid collection category.')
    }
    const memberIds = body.squadMemberIds
    const description = requiredString(body, 'description').trim()
    const amount = requiredNumber(body, 'amountDue')
    const dueDate = optionalDate(body, 'dueDate')
    if (!Array.isArray(memberIds) || memberIds.length < 1 || memberIds.length > 100 ||
        memberIds.some(id => typeof id !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) ||
        new Set(memberIds.map(id => id.toLowerCase())).size !== memberIds.length || !description || description.length > 120 ||
        !dueDate || !Number.isFinite(Date.parse(dueDate)) || new Date(dueDate).toISOString().slice(0,10) !== dueDate || !Number.isFinite(amount) || amount <= 0 || amount > 99999999.99 ||
        Math.abs(amount * 100 - Math.round(amount * 100)) > 0.00001) {
        throw new ClubFinanceError(400, 'Choose up to 100 unique players and enter a valid amount, title and due date.')
    }
    validateFinanceAmounts(context.currency, amount)
    const { data: members, error: lookupError } = await context.client
        .from('club_squad_members').select('id,player_id,team_id,season_id')
        .eq('organisation_id', organisationId).eq('active', true).in('id', memberIds)
    if (lookupError) throw new ClubFinanceError(500, 'Could not validate the squad selections.')
    if (!members || members.length !== memberIds.length || new Set(members.map(member => member.player_id)).size !== members.length || members.some(member => !member.player_id || !member.team_id || !member.season_id)) {
        throw new ClubFinanceError(400, 'Select each player once using active memberships in this club.')
    }
    const status = dueDate > new Date().toISOString().slice(0, 10) ? 'not_due' : 'due'
    const { currency, user } = context
    const { data, error } = await context.client.from('club_player_charges').insert(members.map((member, index) => ({
        // One statement, one stable primary key. A retried batch conflicts atomically.
        // PostgREST inserts null for missing keys in a heterogeneous batch.
        id: index === 0 ? requestId : crypto.randomUUID(),
        metadata: { payment_request_id: requestId, ...(category ? {collection_category:category} : {}) },
        organisation_id: organisationId,
        season_id: member.season_id,
        team_id: member.team_id,
        player_id: member.player_id,
        squad_member_id: member.id,
        charge_type: 'custom',
        description,
        amount_due: amount,
        amount_paid: 0,
        payment_status: status,
        due_date: dueDate,
        currency,
        created_by: user.id,
    }))).select('id')
    if (error || data?.length !== members.length) throw new ClubFinanceError(400, 'The payment requests could not be recorded.')
    return data.map(row => row.id)
}
