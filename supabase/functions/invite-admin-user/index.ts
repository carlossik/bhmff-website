import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2'

const corsHeaders = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers':
        'authorization, x-client-info, apikey, content-type',
}

type AdminRole =
    | 'content_editor'
    | 'match_official'
    | 'delegated_admin'
    | 'competition_manager'
    | 'super_admin'

type OrganisationType =
    | 'club'
    | 'competition_organiser'

type InviteAction =
    | 'invite'
    | 'resend_setup'

type InviteRequest = {
    action?: InviteAction
    organisationId: string
    fullName: string
    email: string
    role?: AdminRole
    competitionId?: string
    competitionTeamId?: string
    redirectUrl?: string
}

type OrganisationRow = {
    id: string
    name: string
    status: string
    organisation_type: OrganisationType
    delegated_admin_title: string | null
}

type CommunicationSettingsRow = {
    sender_name: string | null
    reply_to_email: string | null
}

type BrandingIdentity = {
    senderName: string
    replyToEmail: string | null
}

type BrandedEmailInput = {
    apiKey: string
    fromEmail: string
    to: string
    recipientName: string
    senderName: string
    replyToEmail: string | null
    organisationName: string
    organisationType: OrganisationType
    role: AdminRole
    delegatedAdminTitle: string
    actionLink: string
    actionKind: 'invite' | 'password_setup'
}

type AuthLinkData = {
    user: {
        id: string
    } | null
    properties: {
        action_link?: string
    } | null
}

function isRecord(
    value: unknown,
): value is Record<string, unknown> {
    return (
        typeof value === 'object' &&
        value !== null &&
        !Array.isArray(value)
    )
}

function isValidRole(
    value: string,
): value is AdminRole {
    return [
        'content_editor',
        'match_official',
        'delegated_admin',
        'competition_manager',
        'super_admin',
    ].includes(value)
}

function isValidAction(
    value: string,
): value is InviteAction {
    return [
        'invite',
        'resend_setup',
    ].includes(value)
}

function jsonResponse(
    body: Record<string, unknown>,
    status: number,
) {
    return new Response(
        JSON.stringify(body),
        {
            status,
            headers: {
                ...corsHeaders,
                'Content-Type':
                    'application/json',
            },
        },
    )
}

function htmlEscape(value: string): string {
    return value
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;')
}

function plainText(value: string): string {
    return value
        .replace(/[<>]/g, '')
        .replace(/\s+/g, ' ')
        .trim()
}

function cleanSenderName(
    value: string | null | undefined,
    fallback: string,
): string {
    const cleaned = plainText(
        value?.trim() || fallback,
    ).replace(/"/g, "'")

    return cleaned.slice(0, 80) || 'TournamentHQ'
}

function brandedFromAddress(
    senderName: string,
    fromEmail: string,
): string {
    return `${cleanSenderName(senderName, 'TournamentHQ')} <${fromEmail}>`
}

function roleLabel(
    role: AdminRole,
    organisationType: OrganisationType,
    delegatedAdminTitle: string,
): string {
    if (role === 'delegated_admin') return delegatedAdminTitle
    if (organisationType === 'club') {
        switch (role) {
            case 'super_admin':
                return 'Club Admin'
            case 'competition_manager':
                return 'Club Operations Manager'
            case 'match_official':
                return 'Match Centre Reporter'
            case 'content_editor':
                return 'Club Content & Media Editor'
        }
    }

    switch (role) {
        case 'super_admin':
            return 'Competition Admin'
        case 'competition_manager':
            return 'Competition Manager'
        case 'match_official':
            return 'Match Official'
        case 'content_editor':
            return 'Content Editor'
    }
}

function workspaceLabel(
    organisationType: OrganisationType,
): string {
    return organisationType === 'club'
        ? 'club workspace'
        : 'competition workspace'
}

function buildInviteHtml(
    input: BrandedEmailInput,
): string {
    const organisationName = htmlEscape(
        input.organisationName,
    )
    const recipientName = htmlEscape(
        input.recipientName,
    )
    const senderName = htmlEscape(
        input.senderName,
    )
    const inviteUrl = htmlEscape(
        input.actionLink,
    )
    const role = htmlEscape(
        roleLabel(
            input.role,
            input.organisationType,
            input.delegatedAdminTitle,
        ),
    )
    const workspace = htmlEscape(
        workspaceLabel(
            input.organisationType,
        ),
    )
    const actionText =
        input.actionKind === 'invite'
            ? 'Accept invitation'
            : 'Set your password'

    return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${organisationName} invitation</title>
</head>
<body style="margin:0;background:#071106;color:#f8fff4;font-family:Arial,Helvetica,sans-serif;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#071106;padding:32px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:620px;background:#0d1c0b;border:1px solid #26451c;border-radius:24px;overflow:hidden;">
          <tr>
            <td style="padding:28px 30px 18px;border-bottom:1px solid #203d17;">
              <p style="margin:0 0 10px;color:#9bea20;font-size:12px;letter-spacing:.16em;text-transform:uppercase;font-weight:800;">TournamentHQ Access</p>
              <h1 style="margin:0;color:#ffffff;font-size:28px;line-height:1.15;">You've been invited to ${organisationName}</h1>
            </td>
          </tr>
          <tr>
            <td style="padding:28px 30px;">
              <p style="margin:0 0 18px;font-size:16px;line-height:1.6;color:#d7e8d0;">Hi ${recipientName},</p>
              <p style="margin:0 0 18px;font-size:16px;line-height:1.6;color:#d7e8d0;">${senderName} has invited you to access the ${organisationName} ${workspace} on TournamentHQ.</p>
              <p style="margin:0 0 24px;font-size:16px;line-height:1.6;color:#d7e8d0;">Your role: <strong style="color:#ffffff;">${role}</strong></p>
              <p style="margin:0 0 28px;">
                <a href="${inviteUrl}" style="display:inline-block;background:#9bea20;color:#071106;text-decoration:none;font-weight:900;border-radius:999px;padding:14px 22px;">${htmlEscape(actionText)}</a>
              </p>
              <p style="margin:0 0 10px;font-size:13px;line-height:1.5;color:#a9bca2;">If the button does not work, copy and paste this link into your browser:</p>
              <p style="margin:0;font-size:13px;line-height:1.5;word-break:break-all;color:#bdfc55;">${inviteUrl}</p>
            </td>
          </tr>
          <tr>
            <td style="padding:18px 30px;background:#091607;border-top:1px solid #203d17;color:#91a88a;font-size:12px;line-height:1.5;">
              This invitation was sent by ${senderName} via TournamentHQ.
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`
}

function buildInviteText(
    input: BrandedEmailInput,
): string {
    const actionText =
        input.actionKind === 'invite'
            ? 'Accept invitation'
            : 'Set your password'

    return [
        `Hi ${input.recipientName},`,
        '',
        `${input.senderName} has invited you to access the ${input.organisationName} ${workspaceLabel(input.organisationType)} on TournamentHQ.`,
        `Role: ${roleLabel(input.role, input.organisationType, input.delegatedAdminTitle)}`,
        '',
        `${actionText}: ${input.actionLink}`,
        '',
        `This invitation was sent by ${input.senderName} via TournamentHQ.`,
    ].join('\n')
}

async function sendBrandedEmail(
    input: BrandedEmailInput,
): Promise<void> {
    const response = await fetch(
        'https://api.resend.com/emails',
        {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${input.apiKey}`,
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({
                from: brandedFromAddress(
                    input.senderName,
                    input.fromEmail,
                ),
                to: [input.to],
                subject:
                    input.actionKind === 'invite'
                        ? `You're invited to ${input.organisationName} on TournamentHQ`
                        : `Set up your ${input.organisationName} TournamentHQ access`,
                html: buildInviteHtml(input),
                text: buildInviteText(input),
                reply_to:
                    input.replyToEmail ?? undefined,
            }),
        },
    )

    if (!response.ok) {
        const detail = await response.text()
        throw new Error(
            `Resend could not send the branded invitation email (${response.status}): ${detail.slice(0, 500)}`,
        )
    }
}

function authLinkData(
    value: unknown,
): AuthLinkData {
    if (!isRecord(value)) {
        return {
            user: null,
            properties: null,
        }
    }

    const rawUser = value.user
    const rawProperties = value.properties

    return {
        user:
            isRecord(rawUser) &&
            typeof rawUser.id === 'string'
                ? {
                    id: rawUser.id,
                }
                : null,
        properties:
            isRecord(rawProperties)
                ? {
                    action_link:
                        typeof rawProperties.action_link === 'string'
                            ? rawProperties.action_link
                            : undefined,
                }
                : null,
    }
}

async function loadBrandingIdentity(
    adminClient: SupabaseClient,
    organisationId: string,
    fallbackName: string,
): Promise<BrandingIdentity> {
    const {
        data,
        error,
    } = await adminClient
        .from('communication_settings')
        .select('sender_name, reply_to_email')
        .eq('organisation_id', organisationId)
        .maybeSingle()

    if (error) {
        throw error
    }

    const settings = data as
        | CommunicationSettingsRow
        | null

    return {
        senderName: cleanSenderName(
            settings?.sender_name,
            fallbackName,
        ),
        replyToEmail:
            settings?.reply_to_email?.trim() || null,
    }
}

Deno.serve(async (request) => {
    if (request.method === 'OPTIONS') {
        return new Response('ok', {
            headers: corsHeaders,
        })
    }

    if (request.method !== 'POST') return jsonResponse({ error: 'Method not allowed.' }, 405)
    if (Deno.env.get('THQ_INVITATIONS_PAUSED')?.trim().toLowerCase() === 'true') {
        return jsonResponse({ code: 'THQ_INVITATIONS_PAUSED', error: 'Invitations are temporarily paused. Contact TournamentHQ support if you need to add a user now.' }, 503)
    }

    try {
        const supabaseUrl =
            Deno.env.get('SUPABASE_URL')

        const serviceRoleKey =
            Deno.env.get(
                'SUPABASE_SERVICE_ROLE_KEY',
            )

        const anonKey =
            Deno.env.get(
                'SUPABASE_ANON_KEY',
            )

        const applicationBaseUrl =
            Deno.env.get(
                'TOURNAMENTHQ_APP_URL',
            )?.replace(/\/$/, '')

        const resendApiKey =
            Deno.env.get('RESEND_API_KEY')?.trim()

        const resendFromEmail =
            (
                Deno.env.get('THQ_EMAIL_FROM') ??
                Deno.env.get('RESEND_FROM_EMAIL')
            )?.trim()

        if (
            !supabaseUrl ||
            !serviceRoleKey ||
            !anonKey ||
            !applicationBaseUrl
        ) {
            throw new Error(
                'Supabase function environment is not configured.',
            )
        }

        const authorization =
            request.headers.get(
                'Authorization',
            )

        if (!authorization) {
            return jsonResponse(
                {
                    error:
                        'Authentication is required.',
                },
                401,
            )
        }

        const adminClient = createClient(
            supabaseUrl,
            serviceRoleKey,
            {
                auth: {
                    autoRefreshToken: false,
                    persistSession: false,
                },
            },
        )

        const publicClient = createClient(
            supabaseUrl,
            anonKey,
            {
                auth: {
                    autoRefreshToken: false,
                    persistSession: false,
                },
            },
        )

        const token =
            authorization.replace(
                'Bearer ',
                '',
            )

        const {
            data: authenticatedUserData,
            error: authenticatedUserError,
        } = await adminClient.auth.getUser(
            token,
        )

        if (
            authenticatedUserError ||
            !authenticatedUserData.user
        ) {
            return jsonResponse(
                {
                    error:
                        'Your session could not be verified.',
                },
                401,
            )
        }

        const body =
            (await request.json()) as
                InviteRequest

        const action =
            body.action ?? 'invite'

        const organisationId =
            body.organisationId?.trim()

        const fullName =
            body.fullName?.trim()

        const email =
            body.email
                ?.trim()
                .toLowerCase()

        const role = body.role
        const competitionId = body.competitionId?.trim()
        const competitionTeamId = body.competitionTeamId?.trim()

        let parsedApplicationUrl: URL

        try {
            parsedApplicationUrl =
                new URL(applicationBaseUrl)
        } catch {
            throw new Error(
                'TOURNAMENTHQ_APP_URL must be a valid absolute URL.',
            )
        }

        if (
            parsedApplicationUrl.protocol !==
            'https:' ||
            parsedApplicationUrl.hostname ===
            'localhost' ||
            parsedApplicationUrl.hostname ===
            '127.0.0.1'
        ) {
            throw new Error(
                'TOURNAMENTHQ_APP_URL must use a production HTTPS domain.',
            )
        }

        const requestedRedirectUrl =
            body.redirectUrl?.trim()

        let redirectOrigin =
            parsedApplicationUrl.origin

        if (requestedRedirectUrl) {
            let parsedRequestedRedirect: URL

            try {
                parsedRequestedRedirect =
                    new URL(requestedRedirectUrl)
            } catch {
                throw new Error(
                    'The invitation redirect URL must be a valid absolute URL.',
                )
            }

            if (parsedRequestedRedirect.origin !== parsedApplicationUrl.origin) {
                throw new Error(
                    'The invitation redirect URL is not an allowed TournamentHQ origin.',
                )
            }

            if (
                parsedRequestedRedirect.pathname !==
                '/admin/set-password'
            ) {
                throw new Error(
                    'The invitation redirect URL must target the TournamentHQ password setup page.',
                )
            }

            redirectOrigin =
                parsedRequestedRedirect.origin
        }

        const redirectSearchParams =
            new URLSearchParams({
                invitation: 'true',
                organisationId: organisationId ?? '',
            })

        const redirectUrl =
            `${redirectOrigin}/admin/set-password?${redirectSearchParams.toString()}`

        if (!isValidAction(action)) {
            throw new Error(
                'A valid invitation action is required.',
            )
        }

        if (!organisationId) {
            throw new Error(
                'An organisation is required.',
            )
        }

        if (action === 'invite' && !fullName) {
            throw new Error(
                'Full name is required.',
            )
        }

        if (
            !email ||
            !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(
                email,
            )
        ) {
            throw new Error(
                'A valid email address is required.',
            )
        }

        if (
            action === 'invite' && (!role || !isValidRole(role))
        ) {
            throw new Error(
                'A valid administrator role is required.',
            )
        }

        const {
            data: organisationData,
            error: organisationError,
        } = await adminClient
            .from('organisations')
            .select('id, name, status, organisation_type, delegated_admin_title')
            .eq('id', organisationId)
            .maybeSingle()

        if (organisationError) {
            throw organisationError
        }

        const organisation =
            organisationData as
                | OrganisationRow
                | null

        if (!organisation) {
            throw new Error(
                'The selected organisation does not exist.',
            )
        }

        const requiresCompetitionAssignment = action === 'invite' && role === 'match_official'
            && organisation.organisation_type === 'competition_organiser'
        if (requiresCompetitionAssignment) {
            if (!competitionId || !competitionTeamId) {
                throw new Error('Select a competition and team for this match official.')
            }
            const { data: assignedCompetition, error: assignedCompetitionError } = await adminClient
                .from('competitions').select('id').eq('id', competitionId)
                .eq('organisation_id', organisationId).maybeSingle()
            if (assignedCompetitionError) throw assignedCompetitionError
            if (!assignedCompetition) throw new Error('The competition does not belong to this organisation.')
            const { data: assignedTeam, error: assignedTeamError } = await adminClient
                .from('competition_teams').select('id')
                .eq('id', competitionTeamId).eq('competition_id', competitionId).maybeSingle()
            if (assignedTeamError) throw assignedTeamError
            if (!assignedTeam) throw new Error('The selected team does not belong to this competition.')
        }

        if (
            organisation.status !==
            'active'
        ) {
            throw new Error(
                'Users cannot be invited to an inactive organisation.',
            )
        }

        const {
            data: inviterProfile,
            error: inviterProfileError,
        } = await adminClient
            .from('profiles')
            .select('id, active')
            .eq(
                'id',
                authenticatedUserData.user.id,
            )
            .maybeSingle()

        if (inviterProfileError) {
            throw inviterProfileError
        }

        if (
            !inviterProfile ||
            !inviterProfile.active
        ) {
            return jsonResponse(
                {
                    error:
                        'Your TournamentHQ account is inactive.',
                },
                403,
            )
        }

        const {
            data: inviterMembership,
            error: inviterMembershipError,
        } = await adminClient
            .from(
                'organisation_memberships',
            )
            .select(
                'id, role, active',
            )
            .eq(
                'organisation_id',
                organisationId,
            )
            .eq(
                'user_id',
                authenticatedUserData.user.id,
            )
            .maybeSingle()

        if (inviterMembershipError) {
            throw inviterMembershipError
        }

        if (
            !inviterMembership ||
            !inviterMembership.active ||
            inviterMembership.role !==
            'super_admin'
        ) {
            return jsonResponse(
                {
                    error:
                        organisation.organisation_type === 'club'
                            ? 'Only an active Club Admin can manage users for this club.'
                            : 'Only an active Organisation Admin can manage users for this organisation.',
                },
                403,
            )
        }

        if (action === 'invite' && role === 'delegated_admin'
            && organisation.organisation_type !== 'competition_organiser') {
            return jsonResponse({ error: 'Delegated administrators require a competition organiser.' }, 403)
        }

        const { data: existingUserId, error: lookupError } = await adminClient.rpc('find_portal_invitee', {
            p_email: email,
        })
        if (lookupError) throw lookupError

        let userId = existingUserId
        if (!userId) {
            if (action === 'resend_setup') {
                return jsonResponse({ error: 'No active invitation recipient was found.' }, 404)
            }
            // Create the account without sending anything. If preparation fails,
            // the next attempt can find this account by its Auth email.
            const { data: created, error: createError } = await adminClient.auth.admin.createUser({
                email,
                user_metadata: { full_name: fullName },
                app_metadata: { thq_pending_invitation_organisation: organisationId },
            })
            if (createError) throw createError
            userId = created.user.id
        }

        const { data: persistedRole, error: preparationError } = await adminClient.rpc('prepare_portal_invitation', {
            p_actor: authenticatedUserData.user.id,
            p_organisation: organisationId,
            p_user: userId,
            p_name: fullName ?? '',
            p_role: action === 'invite' ? role : null,
            p_resend: action === 'resend_setup',
            p_competition: requiresCompetitionAssignment ? competitionId : null,
            p_team: requiresCompetitionAssignment ? competitionTeamId : null,
        })
        if (preparationError?.code === '23505') {
            return jsonResponse({
                error: 'This user already has organisation access. Use Send setup email to retry delivery.',
            }, 409)
        }
        if (preparationError) throw preparationError
        if (typeof persistedRole !== 'string' || !isValidRole(persistedRole)) {
            throw new Error('The recipient membership has an invalid role.')
        }
        if (persistedRole === 'delegated_admin' && organisation.organisation_type !== 'competition_organiser') {
            return jsonResponse({ error: 'Delegated administrators require a competition organiser.' }, 403)
        }

        const customEmailAvailable = Boolean(resendApiKey && resendFromEmail)
        try {
            if (resendApiKey && resendFromEmail) {
                const brandingIdentity = await loadBrandingIdentity(adminClient, organisationId, organisation.name)
                const { data: recovery, error: recoveryError } = await adminClient.auth.admin.generateLink({
                    type: 'recovery',
                    email,
                    options: { redirectTo: redirectUrl },
                })
                if (recoveryError) throw recoveryError
                const actionLink = authLinkData(recovery).properties?.action_link
                if (!actionLink) throw new Error('Supabase did not return a password setup link.')

                await sendBrandedEmail({
                    apiKey: resendApiKey,
                    fromEmail: resendFromEmail,
                    to: email,
                    recipientName: fullName || email,
                    senderName: brandingIdentity.senderName,
                    replyToEmail: brandingIdentity.replyToEmail,
                    organisationName: organisation.name,
                    organisationType: organisation.organisation_type,
                    role: persistedRole,
                    delegatedAdminTitle: organisation.delegated_admin_title?.trim() || 'Delegated Administrator',
                    actionLink,
                    actionKind: action === 'invite' ? 'invite' : 'password_setup',
                })
            } else {
                const { error } = await publicClient.auth.resetPasswordForEmail(email, { redirectTo: redirectUrl })
                if (error) throw error
            }
        } catch (deliveryError) {
            console.error('Setup email delivery failed:', deliveryError)
            return jsonResponse({
                error: 'Organisation access is saved. Reload User Access and use Send setup email to retry delivery.',
                userId,
            }, 502)
        }

        const { error: trackingError } = await adminClient.rpc('record_portal_invitation_delivery', {
            p_organisation: organisationId,
            p_user: userId,
        })
        if (trackingError) console.error('Setup email tracking failed:', trackingError)
        return jsonResponse({
            success: true,
            action,
            userId,
            email,
            organisationId,
            organisationName: organisation.name,
            existingUser: Boolean(existingUserId),
            brandedEmail: customEmailAvailable,
        }, 200)
    } catch (error) {
        console.error(
            'User invitation action failed:',
            error,
        )

        return jsonResponse(
            {
                error:
                    error instanceof Error
                        ? error.message
                        : 'Unable to complete the user invitation action.',
            },
            400,
        )
    }
})
