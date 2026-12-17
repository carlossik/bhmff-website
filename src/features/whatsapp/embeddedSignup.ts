import { parseEmbeddedSignupEvent, type OnboardingMode } from '../../../supabase/functions/_shared/whatsapp/embeddedSignupProtocol'
export type SignupSession = { sessionId: string; appId: string; configId: string; graphVersion: string }
export type SignupCompletion = { sessionId: string; code: string; wabaId: string; phoneNumberId?: string }
type FacebookSdk = {
    init(options: Record<string, unknown>): void
    login(callback: (response: { authResponse?: { code?: string } }) => void, options: Record<string, unknown>): void
}
export type PreparedWhatsAppSignup = { signup: SignupSession; sdk: FacebookSdk; onboardingMode: OnboardingMode; preparedAt: number }
let sdkPromise: Promise<FacebookSdk> | null = null
function loadSdk(): Promise<FacebookSdk> {
    const read = () => (window as unknown as { FB?: FacebookSdk }).FB
    const existing = read()
    if (existing) return Promise.resolve(existing)
    if (!sdkPromise) sdkPromise = new Promise((resolve, reject) => {
        const script = document.createElement('script')
        script.src = 'https://connect.facebook.net/en_US/sdk.js'
        script.async = true
        const fail = () => {
            window.clearTimeout(timeout)
            script.remove()
            sdkPromise = null
            reject(new Error('The official Meta connection could not load. Refresh and try again.'))
        }
        const timeout = window.setTimeout(fail, 20000)
        script.onerror = fail
        script.onload = () => {
            const sdk = read()
            if (!sdk) { fail(); return }
            window.clearTimeout(timeout)
            resolve(sdk)
        }
        document.head.appendChild(script)
    })
    return sdkPromise
}

export async function prepareEmbeddedSignup(signup: SignupSession, onboardingMode: OnboardingMode): Promise<PreparedWhatsAppSignup> {
    const sdk = await loadSdk()
    sdk.init({ appId: signup.appId, version: signup.graphVersion, autoLogAppEvents: false, xfbml: false })
    return { signup, sdk, onboardingMode, preparedAt: Date.now() }
}

let activeSignup = false
export function launchEmbeddedSignup(prepared: PreparedWhatsAppSignup,
    finish: (completion: SignupCompletion) => Promise<unknown>) {
    let cancel = () => {}
    const promise = new Promise<void>((resolve, reject) => {
        if (activeSignup) { reject(new Error('Complete or cancel the open Meta window first.')); return }
        if (Date.now() - prepared.preparedAt > 9 * 60 * 1000) { reject(new Error('Refresh the connection options and try again.')); return }
        activeSignup = true
        let code: string | undefined
        let ids: Pick<SignupCompletion, 'wabaId' | 'phoneNumberId'> | undefined
        let completing = false
        let settled = false
        const closeListeners = () => {
            window.clearTimeout(timeout)
            window.removeEventListener('message', onMessage)
        }
        const settle = (error?: unknown) => {
            if (settled) return
            settled = true
            activeSignup = false
            closeListeners()
            if (error) reject(error)
            else resolve()
        }
        const complete = () => {
            if (!code || !ids || settled || completing) return
            completing = true
            closeListeners()
            void finish({ ...ids, code, sessionId: prepared.signup.sessionId }).then(() => settle(), settle)
        }
        const onMessage = (event: MessageEvent) => {
            const next = parseEmbeddedSignupEvent(event.origin, event.data, prepared.onboardingMode)
            if (next?.kind === 'complete') {
                ids = { wabaId: next.wabaId, phoneNumberId: next.phoneNumberId }
                complete()
            } else if (next?.kind === 'cancelled' || next?.kind === 'error') {
                settle(new Error('Meta did not finish authorisation. Restart when you are ready to complete the Meta steps.'))
            }
        }
        const timeout = window.setTimeout(() => settle(new Error('The Meta connection timed out. Start again.')), 5 * 60 * 1000)
        cancel = () => { if (!completing) settle(new Error('Meta connection cancelled.')) }
        window.addEventListener('message', onMessage)
        try {
            prepared.sdk.login(response => {
                if (settled || completing) return
                code = response.authResponse?.code
                if (!code) { settle(new Error('Meta did not authorise the connection.')); return }
                complete()
            }, {
                config_id: prepared.signup.configId, response_type: 'code', override_default_response_type: true,
                extras: { setup: {}, sessionInfoVersion: '3', ...(prepared.onboardingMode === 'business_app'
                    ? { featureType: 'whatsapp_business_app_onboarding' } : {}) },
            })
        } catch {
            settle(new Error('Unable to open Meta. Allow the official connection popup and try again.'))
        }
    })
    return { promise, cancel }
}
