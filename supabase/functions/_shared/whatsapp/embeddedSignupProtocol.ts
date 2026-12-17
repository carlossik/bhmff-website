export type OnboardingMode = 'business_app' | 'platform'
const origins = new Set(['https://www.facebook.com', 'https://web.facebook.com', 'https://business.facebook.com'])
const assetId = (value: unknown): value is string => typeof value === 'string' && /^[0-9]{1,32}$/.test(value)

export function parseEmbeddedSignupEvent(origin: string, payload: unknown, mode: OnboardingMode) {
    if (!origins.has(origin)) return null
    let data
    try { data = typeof payload === 'string' ? JSON.parse(payload) : payload } catch { return null }
    if (!data || data.type !== 'WA_EMBEDDED_SIGNUP') return null
    if (data.event === 'CANCEL') return { kind: 'cancelled' } as const
    if (data.event === 'ERROR') return { kind: 'error' } as const
    const expected = mode === 'business_app' ? 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING' : 'FINISH'
    if (data.event !== expected || !assetId(data.data?.waba_id)) return null
    const phoneNumberId = data.data.phone_number_id
    if (!assetId(phoneNumberId) && (mode !== 'business_app' || phoneNumberId != null)) return null
    return { kind: 'complete', wabaId: data.data.waba_id, phoneNumberId: assetId(phoneNumberId) ? phoneNumberId : undefined } as const
}
