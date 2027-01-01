export const academyPilotOrganisation = 'c9dfebb2-b512-4f51-a635-68c1038f8a88'

export const pilotOperation = '2826170e-ceba-4d1f-a399-33fd44a223ed'

export function academyPilotScope(organisationId: string, actorId: string) {
    if (organisationId !== academyPilotOrganisation) return null
    const contactId = Deno.env.get('THQ_ACADEMY_MANAGED_PILOT_CONTACT_ID') ?? ''
    const fixtureId = Deno.env.get('THQ_ACADEMY_MANAGED_PILOT_FIXTURE_ID') ?? ''
    const destination = Deno.env.get('THQ_ACADEMY_MANAGED_PILOT_RECIPIENT_E164') ?? ''
    if (!academyManagedPilotAllowed({ organisationId, actorId, contactId, fixtureId, destination,
        name:'fixture_update', language:'en', operationId:pilotOperation })) return null
    return { contactId, fixtureId, operationId:pilotOperation, expiresAt:Deno.env.get('THQ_ACADEMY_MANAGED_PILOT_EXPIRES_AT')! }
}

type PilotRequest = {
    organisationId: string
    actorId: string
    contactId: string
    fixtureId: string
    operationId: string
    destination: string
    name: string
    language: string
}

export function academyManagedPilotAllowed(request: PilotRequest) {
    const remainingMs = Date.parse(Deno.env.get('THQ_ACADEMY_MANAGED_PILOT_EXPIRES_AT') ?? '') - Date.now()
    if (request.organisationId !== academyPilotOrganisation || request.name !== 'fixture_update' ||
        request.operationId !== pilotOperation || !request.destination.endsWith('0370') ||
        request.language !== 'en' || Deno.env.get('THQ_WHATSAPP_DRY_RUN') !== 'true' ||
        Deno.env.get('THQ_MANAGED_SHARED_WHATSAPP_ENABLED') === 'true' ||
        !(remainingMs > 0 && remainingMs <= 15 * 60 * 1000) ||
        !/^\+[1-9]\d{7,14}$/.test(request.destination) ||
        request.destination !== Deno.env.get('THQ_ACADEMY_MANAGED_PILOT_RECIPIENT_E164')) return false
    const ids = [
        [request.actorId, Deno.env.get('THQ_ACADEMY_MANAGED_PILOT_ACTOR_ID')],
        [request.contactId, Deno.env.get('THQ_ACADEMY_MANAGED_PILOT_CONTACT_ID')],
        [request.fixtureId, Deno.env.get('THQ_ACADEMY_MANAGED_PILOT_FIXTURE_ID')],
        [request.operationId, Deno.env.get('THQ_ACADEMY_MANAGED_PILOT_OPERATION_ID')],
    ]
    return ids.every(([actual, expected]) => actual === expected &&
        !!actual && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(actual))
}
