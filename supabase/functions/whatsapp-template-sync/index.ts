import { syncAcademyFixture } from '../_shared/whatsapp/academyFixtureSync.ts'
import { createClient } from 'npm:@supabase/supabase-js@^2'
import { timingSafeEqual } from 'node:crypto'
import { loadWhatsAppConnection, MetaRequestError } from '../_shared/clubWhatsApp.ts'
import { manageWorkspaceTemplates } from '../_shared/workspaceWhatsAppTemplates.ts'

import { verifyScheduledInvocation } from './githubSchedule.ts'

const encoder = new TextEncoder()
const environment = (key: string) => Deno.env.get(key)?.trim() ?? ''

Deno.serve(async request => {
    if (request.method !== 'POST') return new Response(null, { status: 405 })
    const restricted = request.headers.has('x-academy-sync')
    const secret = encoder.encode(environment(restricted ? 'THQ_ACADEMY_FIXTURE_SYNC_KEY' : 'THQ_WHATSAPP_TEMPLATE_SYNC_KEY'))
    const provided = encoder.encode(request.headers.get(restricted ? 'x-academy-sync' : 'x-template-sync-key') ?? '')
    const manualKey = secret.length >= 32 && secret.length === provided.length && timingSafeEqual(secret, provided)
    if (!manualKey && (restricted || !await verifyScheduledInvocation(request.headers.get('Authorization')))) {
        return new Response(null, { status: 401 })
    }

    try {
        const admin = createClient(environment('SUPABASE_URL'), environment('SUPABASE_SERVICE_ROLE_KEY'),
            { auth: { persistSession: false, autoRefreshToken: false } })
        if (restricted) {
            const synced = await syncAcademyFixture(admin)
            return Response.json({synced},{status:synced ? 200 : 409})
        }
        if (!manualKey) {
            const ok = await syncAcademyFixture(admin,undefined,true).catch(()=>false)
            if (!ok) console.warn('Managed fixture template refresh deferred')
        }
        const now = new Date().toISOString()
        const cutoff = new Date(Date.now() - 15 * 60 * 1000).toISOString()
        const queue = () => admin.from('whatsapp_workspace_templates')
        const due = `background_checked_at.is.null,background_checked_at.lt.${cutoff}`
        const freshnessCutoff = new Date(Date.now() - 18 * 60 * 60 * 1000).toISOString()
        const reviewCandidates = `needs_sync.eq.true,provider_state.eq.PENDING,and(provider_state.eq.APPROVED,provider_category.eq.UTILITY,or(synced_at.is.null,synced_at.lt.${freshnessCutoff}))`
        const { data: candidates, error } = await queue().select('id,organisation_id,revision')
            .or('provider_id.is.null,provider_id.neq.1832120331129044').in('local_state', ['submitted', 'unconfirmed']).or(reviewCandidates).or(due)
            .order('background_checked_at', { ascending: true, nullsFirst: true }).order('id').limit(4)
        if (error) return new Response(null, { status: 503 })
        let reconciled = 0
        let deferred = 0
        for (const candidate of candidates ?? []) {
            const claim = await queue().update({ background_checked_at: now })
                .eq('id', candidate.id).eq('organisation_id', candidate.organisation_id).eq('revision', candidate.revision)
                .in('local_state', ['submitted', 'unconfirmed']).or(reviewCandidates).or(due)
                .select('id').maybeSingle()
            if (claim.error) { deferred += 1; continue }
            if (!claim.data) continue
            try {
                const connection = await loadWhatsAppConnection(admin, candidate.organisation_id)
                await manageWorkspaceTemplates(admin, candidate.organisation_id, null, connection,
                    'whatsapp_workspace_template_sync', { id: candidate.id })
                reconciled += 1
            } catch (error) {
                deferred += 1
                if (error instanceof MetaRequestError) {
                    console.warn('WhatsApp template status lookup failed', error.diagnostics)
                } else {
                    console.warn('WhatsApp template reconciliation deferred', { kind: error instanceof Error ? error.constructor.name : 'unknown' })
                }
                if (error instanceof MetaRequestError && (error.providerHttpStatus === 429 ||
                    [4, 17, 32, 613].includes(error.diagnostics.code ?? 0))) break
            }
        }
        return Response.json({ reconciled, deferred }, { headers: { 'Cache-Control': 'no-store' } })
    } catch {
        return new Response(null, { status: 503 })
    }
})
