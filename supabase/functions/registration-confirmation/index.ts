import { createAdminClient } from '../_shared/auth.ts'
import { channelDryRunEnabled, getProviderStatuses, sendWithProvider } from '../_shared/communicationsProviders.ts'
import { workerSecretMatches } from '../_shared/calendarReminders.ts'
import { connectionReady, listWhatsAppTemplates, loadWhatsAppConnection, sendClubWhatsApp, templateFields } from '../_shared/clubWhatsApp.ts'
import { jsonResponse } from '../_shared/http.ts'
import { registrationConfirmation } from '../_shared/registrationConfirmation.ts'

Deno.serve(async request => {
    if (request.method !== 'POST') return jsonResponse({ error: 'Method unavailable.' },405)
    const url = new URL(request.url)
    const staffReview = url.searchParams.get('kind') === 'staff-review'
    const channel = url.searchParams.get('channel') ?? 'email'
    if (staffReview && channel !== 'email') return jsonResponse({error:'Invalid channel.'},400)
    if (channel !== 'email' && channel !== 'whatsapp') return jsonResponse({ error:'Invalid channel.' },400)
    if (Deno.env.get(staffReview ? 'THQ_REGISTRATION_STAFF_REVIEW_EMAIL_ENABLED' : 'THQ_REGISTRATION_CONFIRMATION_' + channel.toUpperCase() + '_ENABLED') !== 'true') {
        return jsonResponse({ error: 'Registration confirmation delivery is disabled.' },503)
    }
    const token = request.headers.get('Authorization')?.replace(/^Bearer /,'') ?? ''
    if (!await workerSecretMatches(token,Deno.env.get('THQ_REGISTRATION_CONFIRMATION_WORKER_SECRET')?.trim() ?? '')) {
        return jsonResponse({ error: 'Unauthorised worker request.' },401)
    }
    if (channelDryRunEnabled(channel) || (channel==='email' && !getProviderStatuses().some(item=>item.channel==='email' &&
        item.provider==='resend' && item.configured && !item.dryRun))) {
        return jsonResponse({ error: 'Registration confirmation provider is unavailable.' },503)
    }
    const submission = url.searchParams.get('submission')
    if ((submission && !/^[0-9a-f-]{36}$/i.test(submission)) || (!staffReview && !submission)) {
        return jsonResponse({error:'Choose a registration.'},400)
    }
    const admin = createAdminClient()
    if (staffReview) {
        const pending = submission ? {data:[submission],error:null} : await admin.rpc('list_pending_registration_review_emails')
        if (pending.error) return jsonResponse({error:'Unable to load review alerts.'},503)
        let accepted = 0
        let unconfirmed = 0
        let failedClaims = 0
        for (const registration of pending.data ?? []) {
            const {data:jobs,error} = await admin.rpc('claim_registration_review_emails',{p_submission:registration})
            if (error) {
                failedClaims++
                continue
            }
            for (const job of jobs ?? []) {
                try {
                    const result = await sendWithProvider({
                        channel:'email', email:job.email, phone:null, recipientName:'Club administrator', senderName:job.club,
                        subject:'A registration application is ready for review',
                        body:'Sign in to TournamentHQ and open Registrations to review the new application.',
                        replyToEmail:null, providerTemplateRef:null, variables:{},
                        idempotencyKey:'registration-review/'+registration+'/'+job.recipient_id,
                    })
                    if (result.provider==='resend' && result.providerMessageId) {
                        const audit = await admin.rpc('finish_registration_review_email',{p_submission:registration,p_recipient:job.recipient_id})
                        if (!audit.error) {
                            accepted++
                            continue
                        }
                    }
                } catch { /* Leave the outcome unconfirmed without retrying delivery. */ }
                unconfirmed++
            }
        }
        return jsonResponse({accepted,unconfirmed,failedClaims},failedClaims ? 503 : 200)
    }
    if (!submission) return jsonResponse({error:'Choose a registration.'},400)
    const {data:job,error} = await admin.rpc('claim_registration_confirmation',{p_submission:submission,p_channel:channel})
    if (error) return jsonResponse({error:'Unable to claim registration confirmation.'},503)
    if (!job) return jsonResponse({status:'not_queued'},200)
    let status = 'unconfirmed'
    let providerId: string | null = null
    let detail: string | null = null
    try {
        if (channel==='email') {
            const message = registrationConfirmation(job)
            const result = await sendWithProvider({
                channel:'email', email:job.email, phone:null, recipientName:job.guardian, senderName:job.club,
                subject:message.subject, body:message.text, emailPresentation:{html:message.html,attachments:[]},
                replyToEmail:job.replyTo ?? null, providerTemplateRef:null, variables:{},
                idempotencyKey:'registration-confirmation/'+submission+'/email',
            })
            providerId=result.providerMessageId
            if (result.provider==='resend' && providerId) status='sent'
        } else {
            const connection = await loadWhatsAppConnection(admin,job.organisation)
            const expectedKeys = ['body:1','body:2','body:3','body:4','body:5','body:6']
            const template = connection && connectionReady(connection) ? (await listWhatsAppTemplates(connection)).find(item =>
                item.name==='player_registration_confirmed' && item.language==='en_GB' && item.components.every(part=>part.type==='BODY') &&
                templateFields(item).map(field=>field.key).sort().join(',')===expectedKeys.join(',')) : undefined
            if (!connection || !template) {
                status='unavailable'
                detail='The club sender or approved registration Utility template is unavailable.'
            } else {
                const values=[job.guardian.split(/\s+/)[0],job.participant.split(/\s+/)[0],job.club,job.team,job.season,job.reference]
                const parameters=Object.fromEntries(expectedKeys.map((key,index)=>[key,String(values[index]).replace(/\s+/g,' ').trim()]))
                const result=await sendClubWhatsApp(connection,job.destination,template,parameters,submission)
                providerId=result.providerMessageId
                if (providerId && !providerId.startsWith('dry-run-')) status='sent'
            }
        }
    } catch(failure) {
        const code=(failure as {providerHttpStatus?:number}|null)?.providerHttpStatus
        if (code && [400,401,403,422,429].includes(code)) status='failed'
    }
    const finish = await admin.rpc('finish_registration_confirmation',{
        p_submission:submission,p_status:status,p_provider_id:providerId,p_channel:channel,p_detail:detail,
    })
    if(finish.error) return jsonResponse({status:'unconfirmed'},503)
    return jsonResponse({status},200)
})
