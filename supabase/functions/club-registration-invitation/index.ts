import { createClient } from 'npm:@supabase/supabase-js@2'
import { createAdminClient } from '../_shared/auth.ts'
import { getProviderStatuses, sendWithProvider } from '../_shared/communicationsProviders.ts'
import { corsHeaders, jsonResponse } from '../_shared/http.ts'

async function readConfirmation(request: Request) {
    if (!request.body) return null
    const buffer = new Uint8Array(2048)
    const reader = request.body.getReader()
    let size = 0
    try {
        while (true) {
            const { done, value } = await reader.read()
            if (done) break
            if (size + value.length > buffer.length) return null
            buffer.set(value, size)
            size += value.length
        }
        return JSON.parse(new TextDecoder().decode(buffer.subarray(0, size)))
    } catch {
        return null
    } finally {
        await reader.cancel().catch(() => {})
        reader.releaseLock()
    }
}
Deno.serve(async request => {
    if (request.method === 'OPTIONS') return new Response(null, { headers: corsHeaders })
    if (request.method !== 'POST') return jsonResponse({ error: 'Method not allowed.' }, 405)
    if (Deno.env.get('THQ_REGISTRATION_INVITE_EMAIL_ENABLED') !== 'true') {
        return jsonResponse({ error: 'Invitation email delivery is disabled.' }, 503)
    }
    const bearer = request.headers.get('Authorization')
    if (!bearer?.startsWith('Bearer ')) return jsonResponse({ error: 'Sign in to send an invitation.' }, 401)
    const origin = Deno.env.get('THQ_REGISTRATION_APP_ORIGIN') ?? ''
    if (!/^https:\/\/[a-z0-9.-]+$/i.test(origin) ||
        !getProviderStatuses().some(provider => provider.channel === 'email' &&
            provider.provider === 'resend' && provider.configured && !provider.dryRun)) {
        return jsonResponse({ error: 'Club invitation delivery is unavailable.' }, 503)
    }

    try {
        const input = await readConfirmation(request)
        const { organisationId, linkId, secret, confirmed } = input ?? {}
        const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
        if (typeof organisationId !== 'string' || typeof linkId !== 'string' || !uuid.test(organisationId) ||
            !uuid.test(linkId) || typeof secret !== 'string' || !/^[0-9a-f]{64}$/.test(secret) || confirmed !== true) {
            return jsonResponse({ error: 'Review and confirm the individual invitation.' }, 400)
        }
        const authenticated = createClient(Deno.env.get('SUPABASE_URL') ?? '', Deno.env.get('SUPABASE_ANON_KEY') ?? '', {
            global: { headers: { Authorization: bearer } }, auth: { persistSession: false, autoRefreshToken: false },
        })
        const { data, error } = await authenticated.rpc('claim_club_registration_email', {
            p_org: organisationId, p_link: linkId, p_secret: secret, p_confirmed: confirmed,
        })
        if (error) return jsonResponse({ error: error.code === '22023' ? error.message : 'Club invitation access required.' }, error.code === '22023' ? 400 : 403)
        if (data.alreadySent) return jsonResponse({ sent: true })
        const result = await sendWithProvider({
            channel: 'email', recipientName: 'Parent or guardian', email: data.email, phone: null,
            subject: 'Player registration invitation',
            body: `You have been invited by ${data.club} to register a player. Open this private link and sign in with the invited email address.\n\n${origin}/register/player#token=${secret}\n\nIf you were not expecting this invitation, contact the club.`,
            senderName: data.club, replyToEmail: null, providerTemplateRef: null, variables: {},
            idempotencyKey: 'registration-invite/' + linkId,
        })
        if (result.provider !== 'resend' || !result.providerMessageId) return jsonResponse({ error: 'Delivery could not be confirmed.' }, 502)
        const { error: recordError } = await createAdminClient().rpc('record_club_registration_email_sent', { p_org: organisationId, p_link: linkId })
        return recordError ? jsonResponse({ error: 'The provider accepted the email, but the receipt is unavailable.' }, 503) : jsonResponse({ sent: true })
    } catch {
        return jsonResponse({ error: 'Invitation delivery could not be confirmed. Retry this invitation before creating another one.' }, 503)
    }
})
