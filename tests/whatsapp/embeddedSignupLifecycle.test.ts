/// <reference lib="dom" />
import assert from 'node:assert/strict'
import { launchEmbeddedSignup, type PreparedWhatsAppSignup } from '../../src/features/whatsapp/embeddedSignup.ts'

Deno.test('Meta signup preserves the click, and silent popup, cancellation and finish stalls release it', async () => {
    const windowDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'window')
    const documentDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'document')
    const events = new EventTarget()
    const timers = new Map<number, { delay: number; run: () => void }>()
    let timerId = 0
    Object.defineProperty(globalThis, 'window', { configurable: true, value: Object.assign(events, {
        setTimeout(run: () => void, delay: number) { timers.set(++timerId, { delay, run }); return timerId },
        clearTimeout(id: number) { timers.delete(id) },
    }) })
    Object.defineProperty(globalThis, 'document', { configurable: true, value: { hasFocus: () => true } })

    function elapse(delay: number) {
        const entry = [...timers.entries()].find(([, timer]) => timer.delay === delay)
        assert.ok(entry, 'expected timeout was scheduled')
        timers.delete(entry[0])
        entry[1].run()
    }

    try {
        let options: Record<string, unknown> | undefined
        let callback: Parameters<PreparedWhatsAppSignup['sdk']['login']>[0] | undefined
        const prepared: PreparedWhatsAppSignup = {
            signup: { sessionId: 'synthetic', appId: '100', configId: '1528443795810587', graphVersion: 'v26.0' },
            onboardingMode: 'business_app',
            preparedAt: Date.now(),
            sdk: { init() {}, login(receive, payload) { callback = receive; options = payload } },
        }
        const silent = launchEmbeddedSignup(prepared, () => Promise.reject(new Error('unexpected connection')))
        assert.equal(options?.config_id, '1528443795810587', 'login executes before returning from the click stack')
        assert.equal((options?.extras as Record<string, string>).featureType, 'whatsapp_business_app_onboarding')
        elapse(20000)
        await assert.rejects(silent.promise, /Allow popups/)
        assert.equal(timers.size, 0)

        const cancelled = launchEmbeddedSignup(prepared, () => Promise.reject(new Error('unexpected connection')))
        cancelled.cancel()
        await assert.rejects(cancelled.promise, /cancelled/)
        assert.equal(timers.size, 0)

        const stalled = launchEmbeddedSignup(prepared, () => new Promise(() => {}))
        callback?.({ authResponse: { code: 'synthetic' } })
        const message = new Event('message')
        Object.assign(message, { origin: 'https://www.facebook.com', data: {
            type: 'WA_EMBEDDED_SIGNUP', event: 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING',
            data: { waba_id: '123', phone_number_id: '456' },
        } })
        events.dispatchEvent(message)
        elapse(30000)
        await assert.rejects(stalled.promise, /check its status/)
        assert.equal(timers.size, 0)

        const longSignup = launchEmbeddedSignup({
            ...prepared,
            signup: { ...prepared.signup, expiresAt: new Date(Date.now() + 29 * 60 * 1000).toISOString() },
        }, () => Promise.reject(new Error('unexpected connection')))
        events.dispatchEvent(new Event('blur'))
        assert.equal([...timers.values()].some(timer => timer.delay === 5 * 60 * 1000), false)
        const expiry = [...timers.values()].find(timer => timer.delay > 25 * 60 * 1000)
        assert.ok(expiry, 'active Coexistence uses the server-issued expiry')
        elapse(expiry.delay)
        await assert.rejects(longSignup.promise, /did not receive a completion callback/)

        const standard = launchEmbeddedSignup({ ...prepared, onboardingMode: 'platform' }, () => Promise.resolve())
        assert.equal((options?.extras as Record<string, string>).featureType, undefined)
        standard.cancel()
        await assert.rejects(standard.promise, /cancelled/)
    } finally {
        if (windowDescriptor) Object.defineProperty(globalThis, 'window', windowDescriptor)
        else Reflect.deleteProperty(globalThis, 'window')
        if (documentDescriptor) Object.defineProperty(globalThis, 'document', documentDescriptor)
        else Reflect.deleteProperty(globalThis, 'document')
    }
})