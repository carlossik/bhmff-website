import { createClient } from 'npm:@supabase/supabase-js@2'
import { createAdminClient } from '../_shared/auth.ts'
import { connectionReady, listWhatsAppTemplates, loadWhatsAppConnection, sendClubWhatsApp } from '../_shared/clubWhatsApp.ts'
import { channelDryRunEnabled, getProviderStatuses, sendWithProvider } from '../_shared/communicationsProviders.ts'
import { corsHeaders, jsonResponse } from '../_shared/http.ts'
import { registrationInvitationMessage, registrationInvitationTemplate } from '../_shared/registrationInvitation.ts'
import { parsePhoneNumberFromString } from 'npm:libphonenumber-js@1.13.19/max'

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i

Deno.serve(async request => {
    if (request.method === 'OPTIONS') return new Response(null, { headers: corsHeaders })
    if (request.method !== 'POST') return jsonResponse({ error: 'Method not allowed.' },405)
    if (Deno.env.get('THQ_REGISTRATION_DISTRIBUTION_LIVE_ENABLED') !== 'true') {
        return jsonResponse({ error: 'Automated invitation delivery is disabled.' },503)
    }
    const bearer = request.headers.get('Authorization')
    if (!bearer?.startsWith('Bearer ')) return jsonResponse({ error: 'Sign in to send an invitation.' },401)
    const origin = Deno.env.get('THQ_REGISTRATION_APP_ORIGIN') ?? ''
    if (!/^https:\/\/[a-z0-9.-]+$/i.test(origin)) return jsonResponse({ error: 'Invitation delivery is unavailable.' },503)
    let receipt: string | undefined
    try {
        const { organisationId, linkId, originalSecret, channel, recipient, confirmed, requestId } = await request.json()
        if (![organisationId,linkId,requestId].every(value=>typeof value==='string' && uuid.test(value)) ||
            !['email','whatsapp','sms'].includes(channel) || typeof recipient!=='string' || recipient.length>254 || confirmed!==true) {
            return jsonResponse({ error: 'Review and confirm the recipient and delivery channel.' },400)
        }
        if (channel!=='email') {
            const phone=parsePhoneNumberFromString(recipient,{extract:false})
            if (!phone?.isValid() || phone.number!==recipient || phone.ext) return jsonResponse({ error:'Enter a valid international telephone number.' },400)
        }
        if (Deno.env.get('THQ_REGISTRATION_DISTRIBUTION_'+channel.toUpperCase()+'_ENABLED')!=='true' || channelDryRunEnabled(channel)) {
            return jsonResponse({ error:'This automated channel is unavailable. Use manual sharing.' },503)
        }
        if (channel!=='whatsapp' && !getProviderStatuses().some(status=>status.channel===channel && status.configured &&
            !['unconfigured','mock'].includes(status.provider) && (channel!=='email' || status.provider==='resend'))) {
            return jsonResponse({ error:'This provider is unavailable. Use manual sharing.' },503)
        }
        const authenticated=createClient(Deno.env.get('SUPABASE_URL') ?? '',Deno.env.get('SUPABASE_ANON_KEY') ?? '',{
            global:{headers:{Authorization:bearer}},auth:{persistSession:false,autoRefreshToken:false},
        })
        const admin=createAdminClient()
        const {data,error}=await authenticated.rpc('prepare_registration_distribution',{
            p_org:organisationId,p_link:linkId,p_secret:originalSecret ?? null,p_channel:channel,p_recipient:recipient,
            p_consent:confirmed,p_request:requestId,p_automated:true,
        })
        if (error) return jsonResponse({error:['22023','23505'].includes(error.code)?error.message:'Registration access required.'},error.code==='42501'?403:409)
        async function unavailable(message:string) {
            await admin.rpc('update_registration_distribution_delivery',{p_id:data.id,p_status:'unavailable'})
            return jsonResponse({error:message},503)
        }
        const {data:settings,error:settingsError}=await admin.from('communication_settings')
            .select('email_enabled,whatsapp_enabled,sms_enabled,reply_to_email').eq('organisation_id',organisationId).maybeSingle()
        if (settingsError || settings?.[`${channel as 'email'|'whatsapp'|'sms'}_enabled`]!==true) {
            return await unavailable('The club has not enabled this channel. Use manual sharing.')
        }
        const url=origin+(data.individual?'/register/player':'/r/'+data.linkId)+'#token='+data.secret
        const message=registrationInvitationMessage({club:data.club,team:data.team,url,individual:data.individual,crest:data.crest,primaryColour:data.primaryColour})
        const connection=channel==='whatsapp' ? await loadWhatsAppConnection(admin,organisationId) : null
        const template=connectionReady(connection) &&
            connection?.waba_id!==Deno.env.get('PLATFORM_CUSTOMER_META_WABA_ID')?.trim() &&
            connection?.phone_number_id!==Deno.env.get('PLATFORM_CUSTOMER_META_PHONE_NUMBER_ID')?.trim() && (!connection?.requires_customer_activation || connection.customer_activated_at)
            ? (await listWhatsAppTemplates(connection!)).find(item=>item.name===registrationInvitationTemplate.name &&
                item.language===registrationInvitationTemplate.language && item.category==='UTILITY' &&
                item.components.find(component=>component.type==='BODY')?.text===registrationInvitationTemplate.components[0].text)
            : undefined
        if (channel==='whatsapp' && !template) return await unavailable('The approved club Utility template is unavailable. Open WhatsApp manually.')
        const claim=await admin.rpc('update_registration_distribution_delivery',{p_id:data.id,p_status:'sending'})
        if (claim.error || claim.data!==true) return jsonResponse({error:'Invitation is no longer eligible for delivery.'},409)
        receipt=data.id
        const result=channel==='whatsapp'
            ? await sendClubWhatsApp(connection!,recipient,template!,message.whatsappParameters,data.id)
            : await sendWithProvider({
                channel,recipientName:'Parent or player',email:channel==='email'?recipient:null,phone:channel==='sms'?recipient:null,
                subject:message.subject,body:message.text,senderName:data.club,replyToEmail:settings?.reply_to_email ?? null,
                providerTemplateRef:null,variables:{},idempotencyKey:'registration-distribution/'+data.id,
                emailPresentation:channel==='email'?{html:message.html,attachments:[]}:undefined,
            })
        if (!result.providerMessageId || result.providerMessageId.startsWith('dry-run-')) throw Error('No live receipt')
        const recorded=await admin.rpc('update_registration_distribution_delivery',{p_id:data.id,p_status:'accepted',p_provider_id:result.providerMessageId})
        if (recorded.error || recorded.data!==true) throw Error('Receipt unavailable')
        return jsonResponse({ status:'accepted' })
    } catch {
        if (receipt) await createAdminClient().rpc('update_registration_distribution_delivery',{p_id:receipt,p_status:'unconfirmed'}).then(()=>{},()=>{})
        return jsonResponse({error:'Delivery could not be confirmed. Check invitation history before trying again.'},503)
    }
})
