import assert from 'node:assert/strict'

const safeMessages = [
    /^Unable to complete the user invitation action\.$/,
    /^Organisation access is saved\. Reload User Access and use Send setup email to retry delivery\.$/,
    /^This user already has organisation access\. Use Send setup email to retry delivery\.$/,
    /^The selected organisation does not exist\.$/,
    /^The recipient membership has an invalid role\.$/,
    /^An active (?:organisation administrator|recipient (?:membership|profile)) is required$/,
    /^Delegated administrators require a competition organiser\.?$/,
    /^Database error (?:creating new user|saving new user|finding user|querying schema)$/i,
    /^permission denied for (?:table|schema|function) (?:public\.)?[a-z_]{1,64}$/i,
    /^Resend could not send the branded invitation email \([1-5][0-9]{2}\):$/,
]

const codePattern = /^(?:[0-9][0-9A-Z]{4}|PGRST[0-9]{3}|email_exists|email_address_invalid|unexpected_failure|validation_failed|otp_expired|user_not_found)$/

export function safeInvitationDiagnostic(error) {
    const message = typeof error?.message === 'string' ? error.message : ''
    const providerFailure = message.match(/^Resend could not send the branded invitation email \([1-5][0-9]{2}\):/)
    const candidate = providerFailure?.[0] ?? message
    return {
        ...(typeof error?.code === 'string' && codePattern.test(error.code) && { code: error.code }),
        message: safeMessages.some(pattern => pattern.test(candidate)) ? candidate : '[redacted error message]',
    }
}

export async function assertInvitationStatus(response, expected, diagnostics) {
    const body = await response.json().catch(() => null)
    if (response.status !== expected) {
        assert.equal(response.status, expected, JSON.stringify({
            body: typeof body?.error === 'string' ? { error: safeInvitationDiagnostic({ message: body.error }).message } : null,
            diagnostics,
        }))
    }
    return body
}
