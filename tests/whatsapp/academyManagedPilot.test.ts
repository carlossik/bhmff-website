import { deepStrictEqual as equal } from 'node:assert/strict'
import { academyPilotScope, pilotOperation, academyManagedPilotAllowed, academyPilotOrganisation } from '../../supabase/functions/_shared/whatsapp/academyManagedPilot.ts'

Deno.test('Academy pilot allows only the approved expiring request while global dispatch is paused', () => {
    const id = (n: number) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
    const request = {
        organisationId: academyPilotOrganisation, actorId: id(1), contactId: id(2), fixtureId: id(3),
        operationId: pilotOperation, destination: '+447700900370', name: 'fixture_update', language: 'en',
    }
    const flags = {
        THQ_WHATSAPP_DRY_RUN: 'true', THQ_MANAGED_SHARED_WHATSAPP_ENABLED: 'false',
        THQ_ACADEMY_MANAGED_PILOT_ACTOR_ID: request.actorId, THQ_ACADEMY_MANAGED_PILOT_CONTACT_ID: request.contactId,
        THQ_ACADEMY_MANAGED_PILOT_FIXTURE_ID: request.fixtureId, THQ_ACADEMY_MANAGED_PILOT_OPERATION_ID: request.operationId,
        THQ_ACADEMY_MANAGED_PILOT_RECIPIENT_E164: request.destination,
        THQ_ACADEMY_MANAGED_PILOT_EXPIRES_AT: new Date(Date.now() + 60000).toISOString(),
    }
    const prior = Object.entries(flags).map(([key, value]) => {
        const previous = Deno.env.get(key)
        Deno.env.set(key, value)
        return [key, previous] as const
    })
    try {
        equal(academyManagedPilotAllowed(request), true)
        equal(academyPilotScope(request.organisationId, request.actorId)?.operationId, pilotOperation)
        equal(academyPilotScope(request.organisationId, id(5)), null)
        equal(academyPilotScope(id(6), request.actorId), null)
        equal(academyPilotScope(request.organisationId, request.actorId)?.contactId, request.contactId)
        equal('destination' in academyPilotScope(request.organisationId, request.actorId)!, false)
        for (const [key, value] of Object.entries(request)) {
            equal(academyManagedPilotAllowed({ ...request, [key]: value + '0' }), false)
        }
        for (const [key, value] of [
            ['THQ_WHATSAPP_DRY_RUN', 'false'], ['THQ_MANAGED_SHARED_WHATSAPP_ENABLED', 'true'],
            ['THQ_ACADEMY_MANAGED_PILOT_EXPIRES_AT', new Date(0).toISOString()],
            ['THQ_ACADEMY_MANAGED_PILOT_EXPIRES_AT', new Date(Date.now() + 3600000).toISOString()],
            ['THQ_ACADEMY_MANAGED_PILOT_OPERATION_ID', ''],
        ] as const) {
            Deno.env.set(key, value)
            equal(academyManagedPilotAllowed(request), false)
            Deno.env.set(key, flags[key])
        }
    } finally {
        for (const [key, value] of prior) value === undefined ? Deno.env.delete(key) : Deno.env.set(key, value)
    }
})
