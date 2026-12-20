BEGIN;

ALTER TABLE public.organisation_whatsapp_replies
    ADD COLUMN provider_received_at timestamptz,
    ADD COLUMN media_type text CHECK (media_type IN ('image', 'document', 'video', 'audio')),
    ADD COLUMN provider_media_id text,
    ADD CONSTRAINT organisation_whatsapp_reply_media_pair CHECK (
        (media_type IS NULL AND provider_media_id IS NULL)
        OR (media_type IS NOT NULL AND provider_media_id IS NOT NULL AND provider_media_id ~ '^[0-9]{1,32}$')
    );

CREATE INDEX organisation_whatsapp_reply_window_idx
    ON public.organisation_whatsapp_replies (organisation_id, phone_number_id, sender_phone, provider_received_at DESC)
    WHERE provider_received_at IS NOT NULL;

CREATE FUNCTION public.route_meta_customer_reply(
    p_phone_id text, p_platform_phone_id text, p_provider_id text, p_reply_to text,
    p_sender text, p_body text, p_stop boolean, p_received_at timestamptz,
    p_waba_id text, p_media_type text, p_media_id text
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    v_org uuid;
    v_at timestamptz := CASE WHEN p_received_at <= now() THEN p_received_at END;
BEGIN
    IF p_phone_id = p_platform_phone_id AND p_platform_phone_id <> '' THEN
        IF p_media_type IS NULL THEN
            PERFORM public.route_meta_customer_reply(p_phone_id, p_platform_phone_id,
                p_provider_id, p_reply_to, p_sender, p_body, p_stop, p_received_at);
        END IF;
        RETURN;
    END IF;

    SELECT organisation_id INTO v_org
    FROM public.organisation_whatsapp_connections
    WHERE phone_number_id = p_phone_id AND waba_id = p_waba_id;
    IF v_org IS NULL THEN RETURN; END IF;

    INSERT INTO public.organisation_whatsapp_replies (
        phone_number_id, provider_message_id, organisation_id, sender_phone, body,
        provider_received_at, media_type, provider_media_id
    ) VALUES (p_phone_id, p_provider_id, v_org, p_sender, p_body, v_at, p_media_type, p_media_id)
    ON CONFLICT (phone_number_id, provider_message_id) DO UPDATE
        SET provider_received_at = EXCLUDED.provider_received_at
        WHERE organisation_whatsapp_replies.organisation_id = EXCLUDED.organisation_id
          AND organisation_whatsapp_replies.sender_phone = EXCLUDED.sender_phone
          AND organisation_whatsapp_replies.provider_received_at IS NULL
          AND EXCLUDED.provider_received_at IS NOT NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.route_meta_customer_reply(text,text,text,text,text,text,boolean,timestamptz,text,text,text)
    FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.route_meta_customer_reply(text,text,text,text,text,text,boolean,timestamptz,text,text,text)
    TO service_role;
COMMIT;
