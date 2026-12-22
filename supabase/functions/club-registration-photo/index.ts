import { createClient } from 'npm:@supabase/supabase-js@2'
import jpeg from 'npm:jpeg-js@0.4.4'
import { createAdminClient } from '../_shared/auth.ts'

const headers = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info, x-registration-link, x-registration-request, x-registration-public',
    'Cache-Control': 'no-store',
}
const limit = 5 * 1024 * 1024
const answer = (status: number, error?: string) => Response.json(error ? { error } : { uploaded: true }, { status, headers })

Deno.serve(async request => {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers })
    if (request.method !== 'POST') return answer(405, 'Upload method unavailable.')
    if (Deno.env.get('THQ_PARENT_REGISTRATION_PREVIEW') !== 'true') return answer(404, 'Registration photo uploads are unavailable.')
    const bearer = request.headers.get('Authorization')
    const secret = request.headers.get('x-registration-link')
    const attempt = request.headers.get('x-registration-request')
    if (!bearer?.startsWith('Bearer ') || !secret || !/^[0-9a-f]{64}$/.test(secret) ||
        !attempt || !/^[0-9a-f-]{36}$/i.test(attempt) || !request.body) return answer(401, 'Registration access required.')
    try {
        const userClient = createClient(Deno.env.get('SUPABASE_URL') ?? '', Deno.env.get('SUPABASE_ANON_KEY') ?? '', {
            global: { headers: { Authorization: bearer } }, auth: { persistSession: false, autoRefreshToken: false },
        })
        const isPublic = request.headers.get('x-registration-public') === 'true'
        const args = { p_secret: secret, p_request: attempt }
        const { data: path, error } = isPublic
            ? await createAdminClient().rpc('reserve_public_registration_photo', args)
            : await userClient.rpc('reserve_club_registration_photo', args)
        if (error || typeof path !== 'string') return answer(403, 'This registration cannot accept a photograph.')
        const buffer = new Uint8Array(limit)
        const reader = request.body.getReader()
        let length = 0
        try {
            while (true) {
                const { value, done } = await reader.read()
                if (done) break
                if (length + value.length > limit) return answer(413, 'Choose a photo smaller than 5 MB.')
                buffer.set(value, length)
                length += value.length
            }
        } finally {
            await reader.cancel().catch(() => {})
            reader.releaseLock()
        }
        let safeImage: Uint8Array
        try {
            const decoded = jpeg.decode(buffer.subarray(0, length), { useTArray: true, maxResolutionInMP: 4, maxMemoryUsageInMB: 32 })
            if (!decoded.width || !decoded.height) throw new Error('Invalid image')
            safeImage = jpeg.encode(decoded, 82).data
        } catch {
            return answer(422, 'Choose a valid JPEG photo with fewer than four million pixels.')
        }
        const storage = createAdminClient().storage.from('club-registration-photos')
        const { error: uploadError } = await storage.upload(path, safeImage, { contentType: 'image/jpeg', upsert: false })
        if (uploadError) return answer(409, 'The photo could not be saved. Reopen the registration to start a new upload.')
        return answer(200)
    } catch {
        return answer(503, 'The photo service is temporarily unavailable.')
    }
})
