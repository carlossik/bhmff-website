import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@^2'

type JsonRecord = Record<string, unknown>
type AdminAction = 'send_invitation' | 'send_report' | 'verify_guardian' | 'revoke_guardian'

type TrialistRow = {
    id: string
    organisation_id: string
    first_name: string
    last_name: string
    linked_player_id: string | null
    linked_squad_member_id: string | null
    updated_at: string
    team_id: string | null
    date_of_birth: string | null
    guardian_email: string | null
    email: string | null
    trial_date: string | null
    venue_name: string | null
    status: string
    decision: string | null
}

type AssessmentRow = {
    technical: number
    tactical: number
    physical: number
    attitude: number
    coachability: number
    teamwork: number
    strengths: string | null
    development_areas: string | null
    public_feedback: string | null
    recommendation: string
}

const corsHeaders: Record<string, string> = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers':
        'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

function jsonResponse(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), {
        status,
        headers: {
            ...corsHeaders,
            'Content-Type': 'application/json',
        },
    })
}

function isRecord(value: unknown): value is JsonRecord {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function readString(body: JsonRecord, key: string): string {
    const value = body[key]
    return typeof value === 'string' ? value.trim() : ''
}

function htmlEscape(value: unknown): string {
    return String(value ?? '')
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;')
        .replaceAll("'", '&#039;')
}

function randomToken(): string {
    const bytes = new Uint8Array(32)
    crypto.getRandomValues(bytes)
    return Array.from(bytes)
        .map((value) => value.toString(16).padStart(2, '0'))
        .join('')
}

async function sha256Hex(value: string): Promise<string> {
    const digest = await crypto.subtle.digest(
        'SHA-256',
        new TextEncoder().encode(value),
    )

    return Array.from(new Uint8Array(digest))
        .map((byte) => byte.toString(16).padStart(2, '0'))
        .join('')
}

async function canManageTrialists(
    admin: SupabaseClient,
    userId: string,
    organisationId: string,
): Promise<boolean> {
    const { data, error } = await admin
        .from('organisation_memberships')
        .select('role,active')
        .eq('organisation_id', organisationId)
        .eq('user_id', userId)
        .eq('active', true)
        .maybeSingle()

    if (error || !data) return false

    return ['super_admin', 'competition_manager'].includes(
        String(data.role),
    )
}

function trialDateText(value: string | null): string {
    if (!value) return 'To be confirmed'

    return new Date(value).toLocaleString('en-GB', {
        dateStyle: 'full',
        timeStyle: 'short',
        timeZone: 'Europe/London',
    })
}

function knownAdult(dateOfBirth: string | null, teamAge: string | null) {
    if (!dateOfBirth || !['adult', 'adults', 'senior', 'seniors', 'veterans', 'vets', 'open age', 'open-age']
        .includes(teamAge?.trim().toLowerCase() ?? '')) return false
    const today = new Date()
    today.setUTCFullYear(today.getUTCFullYear() - 18)
    return /^\d{4}-\d{2}-\d{2}$/.test(dateOfBirth) && dateOfBirth <= today.toISOString().slice(0, 10)
}

async function sendResendEmail(input: {
    apiKey: string
    from: string
    to: string
    subject: string
    html: string
}): Promise<string | null> {
    const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${input.apiKey}`,
            'Content-Type': 'application/json',
        },
        body: JSON.stringify({
            from: input.from,
            to: [input.to],
            subject: input.subject,
            html: input.html,
        }),
    })

    const payload: unknown = await response.json().catch(() => null)

    if (!response.ok) {
        throw new Error('The email could not be sent by Resend.')
    }

    return isRecord(payload) && typeof payload.id === 'string'
        ? payload.id
        : null
}

export async function handleTrial(request: Request, client = createClient, env = (name: string) => Deno.env.get(name)) {
    if (request.method === 'OPTIONS') {
        return new Response('ok', { headers: corsHeaders })
    }

    if (request.method !== 'POST') return jsonResponse({ error: 'POST required.' }, 405)
    try {
        const supabaseUrl = env('SUPABASE_URL')?.trim() ?? ''
        const anonKey = env('SUPABASE_ANON_KEY')?.trim() ?? ''
        const serviceRoleKey =
            env('SUPABASE_SERVICE_ROLE_KEY')?.trim() ?? ''
        const resendApiKey = env('RESEND_API_KEY')?.trim() ?? ''
        const resendFrom =
            env('RESEND_FROM_EMAIL')?.trim() ??
            'TournamentHQ <noreply@tournamenthq.co.uk>'

        if (
            !supabaseUrl ||
            !anonKey ||
            !serviceRoleKey
        ) {
            throw new Error(
                'Trial Centre server configuration is incomplete.',
            )
        }

        const authHeader = request.headers.get('authorization') ?? ''
        const userClient = client(supabaseUrl, anonKey, {
            global: {
                headers: {
                    Authorization: authHeader,
                },
            },
        })

        const { data: userData, error: userError } =
            await userClient.auth.getUser()

        if (userError || !userData.user) {
            return jsonResponse(
                { error: 'Authentication required.' },
                401,
            )
        }

        const bodyValue: unknown = await request.json()

        if (!isRecord(bodyValue)) {
            return jsonResponse({ error: 'Invalid request.' }, 400)
        }

        const action = readString(bodyValue, 'action') as AdminAction
        const organisationId = readString(bodyValue, 'organisationId')
        const trialistId = readString(bodyValue, 'trialistId')

        if (
            !['send_invitation', 'send_report', 'verify_guardian', 'revoke_guardian'].includes(action) ||
            !organisationId ||
            !trialistId
        ) {
            return jsonResponse(
                {
                    error:
                        'action, organisationId and trialistId are required.',
                },
                400,
            )
        }

        const admin = client(supabaseUrl, serviceRoleKey)

        if (
            !(await canManageTrialists(
                admin,
                userData.user.id,
                organisationId,
            ))
        ) {
            return jsonResponse(
                {
                    error:
                        'Organisation administrator access is required.',
                },
                403,
            )
        }

        const { data: trialistData, error: trialistError } = await userClient
            .from('club_trialists')
            .select(
                'id,organisation_id,first_name,last_name,updated_at,linked_player_id,linked_squad_member_id,team_id,date_of_birth,guardian_email,email,trial_date,venue_name,status,decision',
            )
            .eq('id', trialistId)
            .eq('organisation_id', organisationId)
            .maybeSingle()

        if (trialistError) throw new Error(trialistError.message)
        if (!trialistData) {
            return jsonResponse({ error: 'Trialist not found.' }, 404)
        }

        const trialist = trialistData as TrialistRow
        if (action === 'revoke_guardian') {
            const revoked = await admin.from('club_trial_guardian_verifications').delete()
                .eq('trialist_id', trialistId).eq('organisation_id', organisationId)
            if (revoked.error) throw new Error('Guardian verification could not be removed.')
            return jsonResponse({ verified: false })
        }

        const guardianEmail = trialist.guardian_email?.trim().toLowerCase() ?? ''
        const guardianContacts = guardianEmail && trialist.team_id
            ? await admin.from('communication_contacts').select('id,email')
                .eq('organisation_id', organisationId).eq('team_id', trialist.team_id)
                .eq('subject_type', 'guardian').eq('active', true)
                .eq('operational_email_enabled', true).eq('email', guardianEmail).limit(2)
            : { data: [], error: null }
        if (guardianContacts.error) throw new Error('Guardian contact could not be verified.')
        const guardian = guardianContacts.data?.length === 1 ? guardianContacts.data[0] : null
        // Linked players retain the existing calendar guardian authority, including revocation.
        if (trialist.linked_squad_member_id && !trialist.linked_player_id) {
            return jsonResponse({ error: 'Resolve the linked squad player first.' }, 409)
        }
        if (guardian && trialist.linked_player_id) {
            const link = await admin.from('club_calendar_guardians').select('contact_id')
                .eq('contact_id', guardian.id).eq('player_id', trialist.linked_player_id)
                .eq('email', guardian.email).is('revoked_at', null).maybeSingle()
            if (link.error || !link.data) return jsonResponse({ error: 'Verify the linked player’s guardian in Squad first.' }, 409)
        }
        if (action === 'verify_guardian') {
            if (bodyValue.confirmed !== true || bodyValue.updatedAt !== trialist.updated_at ||
                bodyValue.guardianEmail !== guardianEmail || bodyValue.teamId !== trialist.team_id || !guardian || !trialist.team_id) {
                return jsonResponse({ error: 'Confirm the guardian relationship and use a matching authorised guardian contact from the same team.' }, 409)
            }
            const saved = await admin.from('club_trial_guardian_verifications').upsert({
                trialist_id: trialistId, organisation_id: organisationId, team_id: trialist.team_id,
                contact_id: guardian.id, verified_email: guardianEmail, verified_by: userData.user.id, trial_updated_at: trialist.updated_at,
                verified_at: new Date().toISOString(),
            })
            if (saved.error) throw new Error('Guardian verification could not be recorded.')
            return jsonResponse({ verified: true })
        }


        let recipientEmail = ''
        if (guardian && trialist.team_id) {
            const verified = await admin.from('club_trial_guardian_verifications').select('trialist_id')
                .eq('trialist_id', trialistId).eq('organisation_id', organisationId).eq('team_id', trialist.team_id)
                .eq('contact_id', guardian.id).eq('verified_email', guardianEmail).maybeSingle()
            if (verified.error) throw new Error('Guardian verification could not be read.')
            if (verified.data) recipientEmail = guardianEmail
        }
        if (!recipientEmail && !guardianEmail && trialist.team_id) {
            const team = await admin.from('teams').select('age_group').eq('organisation_id', organisationId)
                .eq('id', trialist.team_id).maybeSingle()
            if (team.error) throw new Error('Trialist team age group could not be verified.')
            if (knownAdult(trialist.date_of_birth, team.data?.age_group ?? null)) recipientEmail = trialist.email?.trim() ?? ''
        }
        if (!recipientEmail) return jsonResponse({
            error: 'Verify an authorised adult guardian before sending invitations or reports for youth or unclassified trialists.',
        }, 409)

        if (!resendApiKey) throw new Error('Trial Centre email is not configured.')
        if (action === 'send_report') {
            const { data: assessmentData, error: assessmentError } =
                await admin
                    .from('club_trial_assessments')
                    .select(
                        'technical,tactical,physical,attitude,coachability,teamwork,strengths,development_areas,public_feedback,recommendation',
                    )
                    .eq('organisation_id', organisationId)
                    .eq('trialist_id', trialist.id)
                    .maybeSingle()

            if (assessmentError) {
                throw new Error(assessmentError.message)
            }

            if (!assessmentData) {
                return jsonResponse(
                    {
                        error:
                            'Complete and save the trial assessment before sending a report.',
                    },
                    409,
                )
            }

            const assessment = assessmentData as AssessmentRow
            const scores = [
                ['Technical', assessment.technical],
                ['Tactical', assessment.tactical],
                ['Physical', assessment.physical],
                ['Attitude', assessment.attitude],
                ['Coachability', assessment.coachability],
                ['Teamwork', assessment.teamwork],
            ]
                .map(
                    ([label, score]) =>
                        `<tr><td style="padding:6px 12px">${label}</td><td style="padding:6px 12px"><strong>${score}/5</strong></td></tr>`,
                )
                .join('')

            const html = `
                <div style="font-family:Arial,sans-serif;max-width:680px;margin:auto;color:#17251d">
                    <h1 style="color:#163a25">TournamentHQ Trial Report</h1>
                    <h2>${htmlEscape(trialist.first_name)} ${htmlEscape(trialist.last_name)}</h2>
                    <table style="border-collapse:collapse">${scores}</table>
                    <h3>Strengths</h3>
                    <p>${htmlEscape(assessment.strengths || 'No public strengths summary supplied.')}</p>
                    <h3>Development areas</h3>
                    <p>${htmlEscape(assessment.development_areas || 'No public development summary supplied.')}</p>
                    <h3>Coach feedback</h3>
                    <p>${htmlEscape(assessment.public_feedback || 'No additional public feedback supplied.')}</p>
                    <h3>Outcome</h3>
                    <p><strong>${htmlEscape(assessment.recommendation.replaceAll('_', ' '))}</strong></p>
                    <p style="margin-top:28px;color:#66736b;font-size:12px">Private coach notes are never included in this report.</p>
                </div>
            `

            await sendResendEmail({
                apiKey: resendApiKey,
                from: resendFrom,
                to: recipientEmail,
                subject: `Trial report – ${trialist.first_name} ${trialist.last_name}`,
                html,
            })

            return jsonResponse({ ok: true, action })
        }

        const rawToken = randomToken()
        const tokenHash = await sha256Hex(rawToken)

        const { data: invitation, error: invitationError } = await admin
            .from('club_trial_invitations')
            .insert({
                organisation_id: organisationId,
                trialist_id: trialistId,
                token_hash: tokenHash,
                recipient_email: recipientEmail,
            })
            .select('id')
            .single()

        if (invitationError || !invitation) {
            throw new Error(
                invitationError?.message ??
                    'Unable to create the trial invitation.',
            )
        }

        const responseUrl =
            `${supabaseUrl}/functions/v1/trialist-response?token=` +
            encodeURIComponent(rawToken)

        const html = `
            <div style="font-family:Arial,sans-serif;max-width:620px;margin:auto;color:#17251d">
                <h1 style="color:#163a25">TournamentHQ Trial Invitation</h1>
                <p><strong>${htmlEscape(trialist.first_name)} ${htmlEscape(trialist.last_name)}</strong> has been invited to attend a football trial.</p>
                <p><strong>Date:</strong> ${htmlEscape(trialDateText(trialist.trial_date))}<br>
                <strong>Venue:</strong> ${htmlEscape(trialist.venue_name || 'To be confirmed')}</p>
                <p>
                    <a href="${responseUrl}" style="display:inline-block;background:#8cf566;color:#071009;padding:14px 20px;border-radius:10px;font-weight:700;text-decoration:none">
                        Respond to trial invitation
                    </a>
                </p>
            </div>
        `

        const providerMessageId = await sendResendEmail({
            apiKey: resendApiKey,
            from: resendFrom,
            to: recipientEmail,
            subject: `Trial invitation – ${trialist.first_name} ${trialist.last_name}`,
            html,
        })

        await admin
            .from('club_trial_invitations')
            .update({
                delivery_status: 'sent',
                provider_message_id: providerMessageId,
                sent_at: new Date().toISOString(),
                updated_at: new Date().toISOString(),
            })
            .eq('id', invitation.id)

        await admin
            .from('club_trialists')
            .update({
                status: 'invited',
                updated_at: new Date().toISOString(),
            })
            .eq('id', trialistId).eq('organisation_id', organisationId)

        return jsonResponse({ ok: true, action })
    } catch (error) {
        return jsonResponse(
            {
                error:
                    error instanceof Error
                        ? error.message
                        : 'Unable to process Trial Centre request.',
            },
            500,
        )
    }

}
