type BillingEvidence = {
    funding: string
    assignment: string
    tasks: string[]
    accountHealth: string
    senderHealth: string
    credential: { valid: boolean | null; appMatches: boolean | null; grantedScopes: string[];
        granularManagement: string; granularMessaging: string }
    accountHealthErrors: HealthError[]
    senderHealthErrors: HealthError[]
}

type HealthError = { code: number; description?: string; possibleSolution?: string }

export function assessCustomerBilling(evidence: BillingEvidence) {
    const paymentRestriction = [...evidence.accountHealthErrors, ...evidence.senderHealthErrors].some(error =>
        error.code === 141006 || /payment method|billing (?:account|issue|restriction)|funding source|outstanding balance|unpaid balance|credit line/i
            .test([error.description, error.possibleSolution].filter(Boolean).join(' ')),
    )
    const knownHealth = ['AVAILABLE', 'LIMITED'].includes(evidence.accountHealth) &&
        ['AVAILABLE', 'LIMITED'].includes(evidence.senderHealth)
    const credential = evidence.credential
    const permission = evidence.assignment === 'found' && evidence.tasks.includes('MESSAGING') &&
        credential.valid === true && credential.appMatches === true &&
        ['whatsapp_business_management', 'whatsapp_business_messaging'].every(scope => credential.grantedScopes.includes(scope)) &&
        credential.granularManagement !== 'not_matched' && credential.granularMessaging !== 'not_matched'
    return {
        paymentRestriction,
        canConfirm: evidence.funding === 'unverified' && knownHealth && permission && !paymentRestriction,
    }
}