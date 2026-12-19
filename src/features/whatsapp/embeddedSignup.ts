import { parseEmbeddedSignupEvent, type OnboardingMode } from '../../../supabase/functions/_shared/whatsapp/embeddedSignupProtocol.ts'
export type SignupSession = { sessionId: string; appId: string; configId: string; graphVersion: string; expiresAt?: string }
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
    if (typeof sdk.init !== 'function' || typeof sdk.login !== 'function') throw new Error('Meta login did not initialise. Refresh options and try again.')
    sdk.init({ appId: signup.appId, version: signup.graphVersion, autoLogAppEvents: false, xfbml: false })
    return { signup, sdk, onboardingMode, preparedAt: Date.now() }
}

let activeSignup = false
export function launchEmbeddedSignup(prepared: PreparedWhatsAppSignup,
    finish: (completion: SignupCompletion) => Promise<unknown>) {
    let cancel = () => {}
    const promise = new Promise<void>((resolve, reject) => {
        if (activeSignup) { reject(new Error('Complete or cancel the open Meta window first.')); return }
        const now = Date.now()
        const expiresAt = Date.parse(prepared.signup.expiresAt ?? '')
        const isBusinessApp = prepared.onboardingMode === 'business_app'
        const hasServerExpiry = Number.isFinite(expiresAt)
        if ((hasServerExpiry && expiresAt <= now) ||
            ((!isBusinessApp || !hasServerExpiry) && now - prepared.preparedAt > 9 * 60 * 1000)) {
            reject(new Error('Your connection options have expired. Refresh and try again.'))
            return
        }
        const remaining = isBusinessApp && hasServerExpiry
            ? Math.min(expiresAt - now, 30 * 60 * 1000)
            : 5 * 60 * 1000
        activeSignup = true
        let code: string | undefined
        let ids: Pick<SignupCompletion, 'wabaId' | 'phoneNumberId'> | undefined
        let completing = false
        let settled = false
        let popupTimer: number | undefined
        let completionTimer: number | undefined
        const clearPopupTimer = () => window.clearTimeout(popupTimer)
        const closeListeners = () => {
            window.clearTimeout(timeout)
            clearPopupTimer()
            window.removeEventListener('blur', clearPopupTimer)
            window.removeEventListener('message', onMessage)
        }
        const settle = (error?: unknown) => {
            if (settled) return
            settled = true
            activeSignup = false
            closeListeners()
            window.clearTimeout(completionTimer)
            if (error) reject(error)
            else resolve()
        }
        const complete = () => {
            if (!code || !ids || settled || completing) return
            completing = true
            closeListeners()
            completionTimer = window.setTimeout(() => settle(new Error(
                'Meta authorised the request, but TournamentHQ did not confirm the connection. Refresh options to check its status before trying again.',
            )), 30000)
            const completion = { ...ids, code, sessionId: prepared.signup.sessionId }
            void Promise.resolve().then(() => finish(completion)).then(() => settle(), settle)
        }
        const onMessage = (event: MessageEvent) => {
            const next = parseEmbeddedSignupEvent(event.origin, event.data, prepared.onboardingMode)
            if (!next) return
            clearPopupTimer()
            if (next.kind === 'complete') {
                ids = { wabaId: next.wabaId, phoneNumberId: next.phoneNumberId }
                complete()
            } else {
                settle(new Error('Meta did not finish authorisation. Refresh options before trying again.'))
            }
        }
        const timeout = window.setTimeout(() => {
            const received = code ? 'TournamentHQ received Meta authorisation, but no matching sender details.'
                : ids ? 'TournamentHQ received sender details, but no Meta authorisation.'
                    : 'TournamentHQ did not receive a completion callback from Meta.'
            settle(new Error(received + ' Refresh options to check the saved connection. If Meta already created your account, reuse those assets.'))
        }, remaining)
        popupTimer = window.setTimeout(() => {
            if (document.hasFocus()) settle(new Error('Meta did not respond. Allow popups for this site, then refresh options and try again.'))
        }, 20000)
        cancel = () => settle(new Error(completing
            ? 'Stopped waiting for confirmation. Refresh options to check whether the connection was saved.'
            : 'Meta connection cancelled. Close the Meta window if it is open, then refresh options.'))
        window.addEventListener('blur', clearPopupTimer, { once: true })
        window.addEventListener('message', onMessage)
        // Call the SDK in the click stack so the browser retains user activation.
        try {
            prepared.sdk.login(response => {
                if (settled || completing) return
                clearPopupTimer()
                code = response?.authResponse?.code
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
