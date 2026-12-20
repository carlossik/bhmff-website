DO $$
DECLARE
    club uuid := '10000000-0000-4000-8000-000000000071';
    other_club uuid := '10000000-0000-4000-8000-000000000072';
    msg_at timestamptz := now() - interval '30 minutes';
BEGIN
    INSERT INTO public.organisations (id, name, slug, status, organisation_type)
    VALUES (club, 'Synthetic inbox', 'synthetic-inbox-window', 'active', 'club'),
           (other_club, 'Other synthetic inbox', 'other-synthetic-inbox-window', 'active', 'club');

    INSERT INTO public.organisation_whatsapp_connections (
        organisation_id,waba_id,phone_number_id,display_phone_number,token_ciphertext,onboarding_mode,connected_by
    ) VALUES (club,'101701','201701','Synthetic','synthetic','business_app',club),
             (other_club,'101702','201702','Synthetic','synthetic','business_app',other_club);

    PERFORM public.route_meta_customer_reply('201701','90000','ignored',NULL,'+447700900001','wrong WABA',false,msg_at,'101702',NULL,NULL);
    PERFORM public.route_meta_customer_reply('201701','90000','synthetic-media',NULL,'+447700900001','A synthetic document',false,msg_at,'101701','document','301701');
    PERFORM public.route_meta_customer_reply('201701','90000','synthetic-media',NULL,'+447700900001','Replayed',false,now(),'101701','image','301702');
    PERFORM public.route_meta_customer_reply('201701','90000','synthetic-future',NULL,'+447700900001','future',false,now()+interval '1 hour','101701',NULL,NULL);

    IF (SELECT count(*) FROM public.organisation_whatsapp_replies WHERE organisation_id IN (club,other_club)) <> 2
       OR NOT EXISTS (SELECT FROM public.organisation_whatsapp_replies WHERE organisation_id = club
           AND provider_message_id = 'synthetic-media' AND media_type = 'document'
           AND provider_media_id = '301701' AND provider_received_at = msg_at AND body = 'A synthetic document')
       OR NOT EXISTS (SELECT FROM public.organisation_whatsapp_replies WHERE organisation_id = club
           AND provider_message_id = 'synthetic-future' AND provider_received_at IS NULL)
    THEN RAISE EXCEPTION 'WhatsApp inbound isolation, timestamp or replay assertion failed'; END IF;

    IF has_function_privilege('anon','public.route_meta_customer_reply(text,text,text,text,text,text,boolean,timestamptz,text,text,text)','execute')
       OR has_function_privilege('authenticated','public.route_meta_customer_reply(text,text,text,text,text,text,boolean,timestamptz,text,text,text)','execute')
       OR NOT has_function_privilege('service_role','public.route_meta_customer_reply(text,text,text,text,text,text,boolean,timestamptz,text,text,text)','execute')
       OR has_column_privilege('authenticated','public.organisation_whatsapp_replies','provider_media_id','select')
    THEN RAISE EXCEPTION 'WhatsApp inbound execution or media-reference privilege assertion failed'; END IF;
END;
$$;
