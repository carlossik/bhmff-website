import { createRemoteJWKSet, jwtVerify, type JWTPayload } from 'npm:jose@^6.1.0'

const issuer = 'https://token.actions.githubusercontent.com'
export const audience = 'https://ycuazkjxsninkkzsxgvo.supabase.co/functions/v1/whatsapp-template-sync'
const keys = createRemoteJWKSet(new URL(issuer + '/.well-known/jwks'), { timeoutDuration: 4000 })

export function permittedWorkflow(claims: JWTPayload): boolean {
    return claims.repository_id === '1289279223' && claims.repository_owner_id === '391681' &&
        claims.ref === 'refs/heads/main' &&
        claims.workflow_ref === 'carlossik/bhmff-website/.github/workflows/whatsapp-template-sync.yml@refs/heads/main' &&
        (claims.event_name === 'schedule' || claims.event_name === 'workflow_dispatch')
}

export async function verifyScheduledInvocation(header: string | null): Promise<boolean> {
    if (!header?.startsWith('Bearer ') || header.length > 8192) return false
    try {
        const { payload } = await jwtVerify(header.slice(7), keys, {
            issuer, audience, algorithms: ['RS256'], requiredClaims: ['iat', 'exp'],
            maxTokenAge: '10 minutes',
        })
        return permittedWorkflow(payload)
    } catch {
        return false
    }
}
