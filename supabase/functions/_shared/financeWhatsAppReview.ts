const encoder = new TextEncoder()
const sha256Hex = /^[a-f0-9]{64}$/
const reviewLifetimeSeconds = 300

export type FinanceWhatsAppReviewScope = {
    organisationId: string
    actorId: string
    chargeId: string
    issueId: string
    contactId: string
    playerId: string
    teamId: string
    destination: string
    sender: 'dedicated' | 'managed_shared'
    senderBinding: string
}

const reviewPayload = (scope: FinanceWhatsAppReviewScope, expires: number) =>
    encoder.encode(JSON.stringify(['finance-whatsapp-v1',expires,scope.organisationId,scope.actorId,scope.chargeId,
        scope.issueId,scope.contactId,scope.playerId,scope.teamId,scope.destination,scope.sender,scope.senderBinding]))

function reviewKey(secret: string) {
    if (encoder.encode(secret).length < 32) throw new Error('Finance WhatsApp review signing is unavailable.')
    return crypto.subtle.importKey('raw',encoder.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign','verify'])
}

export async function createFinanceWhatsAppReview(scope: FinanceWhatsAppReviewScope, secret: string, now = Date.now()) {
    const expires = Math.floor(now / 1000) + reviewLifetimeSeconds
    const signature = await crypto.subtle.sign('HMAC',await reviewKey(secret),reviewPayload(scope,expires))
    return expires + '.' + Array.from(new Uint8Array(signature),byte=>byte.toString(16).padStart(2,'0')).join('')
}

export async function verifyFinanceWhatsAppReview(ticket: string, scope: FinanceWhatsAppReviewScope, secret: string, now = Date.now()) {
    const [expiry, signature, extra] = ticket.split('.')
    const expires = Number(expiry), seconds = Math.floor(now / 1000)
    if (extra !== undefined || !/^\d{10}$/.test(expiry) || !sha256Hex.test(signature ?? '') ||
        expires <= seconds || expires > seconds + reviewLifetimeSeconds) return false
    const bytes=Uint8Array.from(signature.match(/../g)!, byte=>parseInt(byte,16))
    return crypto.subtle.verify('HMAC',await reviewKey(secret),bytes,reviewPayload(scope,expires))
}
