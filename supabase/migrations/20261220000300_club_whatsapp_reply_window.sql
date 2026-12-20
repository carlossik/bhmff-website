CREATE FUNCTION public.club_whatsapp_reply_eligible(
    p_org uuid, p_phone_id text, p_recipient text, p_message_id text, p_contact_id uuid
) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
    SELECT EXISTS (
        SELECT FROM public.organisation_whatsapp_connections c
        JOIN public.organisation_whatsapp_replies r ON r.organisation_id=c.organisation_id AND r.phone_number_id=c.phone_number_id
        JOIN public.communication_contacts ct ON ct.organisation_id=c.organisation_id AND ct.id=p_contact_id
        WHERE c.organisation_id=p_org AND c.phone_number_id=p_phone_id
          AND (NOT c.requires_customer_activation OR c.customer_activated_at IS NOT NULL)
          AND r.sender_phone=p_recipient AND r.provider_message_id=p_message_id
          AND r.provider_received_at > now() - interval '24 hours' AND r.provider_received_at <= now()
          AND ct.active AND ct.operational_whatsapp_enabled AND ct.subject_type IN ('team_secretary','club_contact','official','administrator')
          AND p_recipient=coalesce(ct.whatsapp_e164,ct.phone_e164)
          AND NOT EXISTS (SELECT FROM public.communication_contacts denied
            WHERE denied.organisation_id=p_org AND (p_recipient=denied.whatsapp_e164 OR p_recipient=denied.phone_e164)
              AND (NOT denied.operational_whatsapp_enabled OR denied.subject_type IN ('player','guardian')))
          AND EXISTS (SELECT FROM public.communication_deliveries d JOIN public.communication_recipients cr
            ON cr.id=d.recipient_id AND cr.organisation_id=d.organisation_id
            WHERE d.organisation_id=p_org AND d.channel='whatsapp' AND d.provider='meta' AND d.whatsapp_phone_number_id=p_phone_id
              AND cr.contact_id=p_contact_id AND cr.player_id IS NULL AND cr.whatsapp_e164=p_recipient
              AND d.whatsapp_consent_confirmed_at IS NOT NULL AND d.whatsapp_consent_confirmed_by IS NOT NULL
              AND d.status IN ('accepted','sent','delivered','read') AND d.provider_message_id NOT LIKE 'dry-run-%')
          AND NOT EXISTS (SELECT FROM public.organisation_whatsapp_replies stop
            WHERE stop.organisation_id=p_org AND stop.phone_number_id=p_phone_id AND stop.sender_phone=p_recipient
              AND lower(btrim(stop.body, E' \t\r\n')) IN ('stop','stopall','unsubscribe','cancel','end','quit','revoke','optout'))
    );
$$;
REVOKE ALL ON FUNCTION public.club_whatsapp_reply_eligible(uuid,text,text,text,uuid) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.club_whatsapp_reply_eligible(uuid,text,text,text,uuid) TO service_role;
GRANT SELECT (provider_received_at) ON public.organisation_whatsapp_replies TO service_role;
