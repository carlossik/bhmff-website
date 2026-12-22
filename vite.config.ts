import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig(({ mode }) => {
    const env = loadEnv(mode, '.', 'VITE_')
    if (env.VITE_REGISTRATION_AUTH_EMAIL_PREVIEW === 'true' &&
        (env.VITE_PARENT_REGISTRATION_PREVIEW !== 'true' || env.VITE_REGISTRATION_TEST_MAIL_SINK !== 'true')) {
        throw new Error('Registration verification and recovery require an isolated test mail sink.')
    }
    if (env.VITE_PARENT_REGISTRATION_PREVIEW === 'true') {
        const backend = new URL(env.VITE_SUPABASE_URL || 'https://invalid.invalid')
        const expected = env.VITE_REGISTRATION_PREVIEW_BACKEND_ORIGIN
        const local = backend.hostname === '127.0.0.1' || backend.hostname === 'localhost'
        const isolatedHosted = backend.protocol === 'https:' &&
            /^[a-z0-9]+\.supabase\.co$/.test(backend.hostname) &&
            backend.hostname !== 'ycuazkjxsninkkzsxgvo.supabase.co'
        const productionPilot = env.VITE_ACADEMY_REGISTRATION_PRODUCTION_PILOT === 'true' &&
            backend.origin === 'https://ycuazkjxsninkkzsxgvo.supabase.co' &&
            env.VITE_REGISTRATION_AUTH_EMAIL_PREVIEW !== 'true'
        if (backend.origin !== expected || (!local && !isolatedHosted && !productionPilot)) {
            throw new Error('The registration preview requires an explicitly pinned isolated backend or the approved Academy production pilot.')
        }
        if (env.VITE_REGISTRATION_INVITE_EMAIL_PREVIEW === 'true') {
            throw new Error('Live registration invitation controls must stay disabled in the Academy preview.')
        }
    }

    return { plugins: [react(), tailwindcss()] }
})
