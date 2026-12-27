import { createAdminClient } from '../_shared/auth.ts'
import { getProviderStatuses, sendWithProvider } from '../_shared/communicationsProviders.ts'
import { corsHeaders, jsonResponse } from '../_shared/http.ts'

const respond = (error: string, status: number) => jsonResponse({ error }, status)

async function readRequest(request: Request) {
    if (!request.body) return null
    const reader = request.body.getReader()
    const buffer = new Uint8Array(1024)
    let length = 0
    try {
        while (true) {
            const { done, value } = await reader.read()
            if (done) break
            if (length + value.length > buffer.length) return null
            buffer.set(value, length)
            length += value.length
        }
        return JSON.parse(new TextDecoder().decode(buffer.subarray(0, length)))
    } catch {
        return null
    } finally {
        await reader.cancel().catch(() => {})
        reader.releaseLock()
    }
}

type VerificationDependencies = {
    pilotMailbox: () => string | undefined
    enabled: () => boolean
    providers: typeof getProviderStatuses
    issue: (parameters: Record<string, string | null>) => PromiseLike<{
        data: { id: string; code: string; destination: string } | null
        error: unknown
    }>
    issueCorrection?: (secret: string, mailbox: string) => PromiseLike<{
        data: { id: string; code: string; destination: string } | null
        error: unknown
    }>
    send: typeof sendWithProvider
}

export async function handleVerification(request: Request, dependencies: VerificationDependencies = {
    pilotMailbox: () => Deno.env.get('THQ_PUBLIC_REGISTRATION_VERIFICATION_EMAIL_RECIPIENT')?.trim().toLowerCase(),
    enabled: () => Deno.env.get('THQ_PUBLIC_REGISTRATION_VERIFICATION_EMAIL_ENABLED') === 'true',
    providers: getProviderStatuses,
    issue: (parameters: Record<string, string | null>) => createAdminClient().rpc('issue_registration_mailbox_code', parameters),
    issueCorrection: (secret, mailbox) => createAdminClient().rpc('issue_accountless_correction_code', {
        p_secret: secret, p_pilot_mailbox: mailbox,
    }),
    send: sendWithProvider,
}): Promise<Response> {
    if (request.method === 'OPTIONS') return new Response(null, { headers: corsHeaders })
    if (request.method !== 'POST') return respond('Method not allowed.', 405)
    const pilotMailbox = dependencies.pilotMailbox()
    if (!pilotMailbox || !dependencies.enabled() ||
        !dependencies.providers().some(provider => provider.channel === 'email' && provider.provider === 'resend' &&
            provider.configured && !provider.dryRun)) {
        return respond('Verification email is currently unavailable.', 503)
    }
    const input = await readRequest(request)
    const correction = input?.purpose === 'correction'
    const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
    if (typeof input?.secret !== 'string' || !/^[0-9a-f]{64}$/.test(input.secret)) {
        return respond('This registration cannot request email verification.', 400)
    }
    if (!correction && (
        (input.requestId != null && (typeof input.requestId !== 'string' || !uuid.test(input.requestId))) ||
        (input.submissionId != null && (typeof input.submissionId !== 'string' || !uuid.test(input.submissionId))) ||
        (!input.requestId && !input.submissionId) || typeof input.email !== 'string' || input.email.length > 254
    )) return respond('This registration cannot request email verification.', 400)
    const email = correction ? pilotMailbox : input.email.trim().toLowerCase()
    const generic = () => jsonResponse(correction ? { accepted: true } : { sent: true }, 202)
    if (email !== pilotMailbox) return generic()
    const issueCorrection = dependencies.issueCorrection
    if (correction && !issueCorrection) return respond('Verification email is currently unavailable.', 503)
    try {
        const { data, error } = correction && issueCorrection
            ? await issueCorrection(input.secret, pilotMailbox)
            : await dependencies.issue({
                p_secret: input.secret, p_request: input.requestId ?? null, p_submission: input.submissionId ?? null, p_email: email,
            })
        if (error) return respond('Verification email is temporarily unavailable.', 503)
        if (!data || data.destination !== email) return generic()
        const response = await dependencies.send({
            channel: 'email', recipientName: 'Registration applicant', email: data.destination, phone: null,
            subject: correction ? 'Verify your registration correction' : 'Verify your registration email',
            body: 'Enter this code in your registration page. It expires in ' + (correction ? '10' : '30') + ' minutes.\n\n' + data.code +
                '\n\nIf you did not request the code, you can ignore this email.',
            senderName: 'TournamentHQ', replyToEmail: null, providerTemplateRef: null, variables: {},
            idempotencyKey: 'public-registration-verification/' + data.id,
        })
        if (response.provider !== 'resend' || !response.providerMessageId) return respond('Email delivery could not be confirmed.', 502)
        return generic()
    } catch {
        return respond('Verification email is temporarily unavailable.', 503)
    }
}
