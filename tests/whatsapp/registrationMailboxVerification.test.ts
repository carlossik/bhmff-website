import { assertEquals, assertStringIncludes } from 'jsr:@std/assert@1'
import { handleVerification } from '../../supabase/functions/public-registration-verification/handler.ts'
import type { ProviderSendRequest } from '../../supabase/functions/_shared/communicationsProviders.ts'

Deno.test('verification scopes mock delivery and does not reveal unknown or throttled receipts', async () => {
    const email = 'verified-fixture@example.invalid'
    const submissionId = crypto.randomUUID()
    const requestId = crypto.randomUUID()
    const code = 'a'.repeat(48)
    const deliveries: ProviderSendRequest[] = []
    const issues: Array<Record<string, string | null>> = []
    let enabled = true
    let available = true
    const dependencies: NonNullable<Parameters<typeof handleVerification>[1]> = {
        enabled: () => enabled,
        pilotMailbox: () => email,
        providers: () => [{ channel: 'email', provider: 'resend', configured: true, dryRun: false, detail: 'Mock provider' }],
        issue: parameters => {
            issues.push(parameters)
            return Promise.resolve({ data: available ? { id: 'fixture', destination: email, code } : null, error: null })
        },
        send: input => {
            deliveries.push(input)
            return Promise.resolve({ provider: 'resend', status: 'accepted', providerMessageId: 'fixture', providerRequestId: null })
        },
    }
    const invoke = (body: Record<string, unknown>) => handleVerification(new Request('http://localhost/verify', {
        method: 'POST', body: JSON.stringify({ secret: 'b'.repeat(64), ...body }),
    }), dependencies)
    const draft = await invoke({ email, requestId })
    assertEquals(draft.status, 202)
    const generic = await draft.text()
    assertEquals(generic.includes(code), false)
    assertEquals(issues[0].p_submission, null)
    assertEquals(issues[0].p_request, requestId)
    assertEquals(deliveries[0].email, email)
    assertEquals(deliveries[0].idempotencyKey, 'public-registration-verification/fixture')
    assertStringIncludes(deliveries[0].body, code)
    assertEquals((await invoke({ email, submissionId })).status, 202)
    assertEquals(issues[1].p_request, null)
    assertEquals(issues[1].p_submission, submissionId)
    assertEquals(await (await invoke({ email: 'other@example.invalid', submissionId })).text(), generic)
    assertEquals(issues.length, 2)
    available = false
    assertEquals(await (await invoke({ email, submissionId })).text(), generic)
    assertEquals(deliveries.length, 2)
    enabled = false
    assertEquals((await invoke({ email, requestId })).status, 503)
    assertEquals(deliveries.length, 2)
})
