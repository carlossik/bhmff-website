DO $$
DECLARE
    club uuid := '10000000-0000-4000-8000-000000000081';
    other_club uuid := '10000000-0000-4000-8000-000000000082';
    contact uuid;
    outgoing uuid;
    recipient uuid;
    phone text := '+447700900081';
BEGIN
    INSERT INTO public.organisations(id,name,slug,status,organisation_type)
    VALUES(club,'Synthetic reply','synthetic-reply-window','active','club'),
          (other_club,'Other club','synthetic-reply-other','active','club');
    INSERT INTO public.organisation_whatsapp_connections(
        organisation_id,waba_id,phone_number_id,display_phone_number,token_ciphertext,onboarding_mode,connected_by,requires_customer_activation,customer_activated_at)
    VALUES(club,'110081','210081','Synthetic','synthetic','business_app',club,true,now());
    INSERT INTO public.communication_contacts(organisation_id,subject_type,display_name,whatsapp_e164)
    VALUES(club,'club_contact','Synthetic adult',phone) RETURNING id INTO contact;
    INSERT INTO public.communication_messages(organisation_id,body_template)
    VALUES(club,'Synthetic template') RETURNING id INTO outgoing;
    INSERT INTO public.communication_recipients(organisation_id,message_id,contact_id,recipient_name,whatsapp_e164)
    VALUES(club,outgoing,contact,'Synthetic adult',phone) RETURNING id INTO recipient;
    INSERT INTO public.communication_deliveries(organisation_id,message_id,recipient_id,channel,provider,status,provider_message_id,
        whatsapp_phone_number_id,whatsapp_consent_confirmed_at,whatsapp_consent_confirmed_by)
    VALUES(club,outgoing,recipient,'whatsapp','meta','delivered','wamid.synthetic','210081',now(),club);
    INSERT INTO public.organisation_whatsapp_replies(organisation_id,phone_number_id,provider_message_id,sender_phone,body,provider_received_at)
    VALUES(club,'210081','current',phone,'Hello',now()-interval '1 hour'),
          (club,'210081','expired',phone,'Hello',now()-interval '24 hours'),
          (club,'210081','unknown',phone,'Hello',null),
          (club,'210081','future',phone,'Hello',now()+interval '1 hour');
    IF NOT public.club_whatsapp_reply_eligible(club,'210081',phone,'current',contact)
        OR public.club_whatsapp_reply_eligible(club,'210081',phone,'expired',contact)
        OR public.club_whatsapp_reply_eligible(club,'210081',phone,'unknown',contact)
        OR public.club_whatsapp_reply_eligible(club,'210081',phone,'future',contact)
        OR public.club_whatsapp_reply_eligible(other_club,'210081',phone,'current',contact)
        OR public.club_whatsapp_reply_eligible(club,'999999',phone,'current',contact)
    THEN RAISE EXCEPTION 'WhatsApp reply window or tenant isolation failed'; END IF;

    UPDATE public.organisation_whatsapp_connections SET customer_activated_at=null WHERE organisation_id=club;
    IF public.club_whatsapp_reply_eligible(club,'210081',phone,'current',contact)
    THEN RAISE EXCEPTION 'Unactivated sender eligible'; END IF;
    UPDATE public.organisation_whatsapp_connections SET customer_activated_at=now() WHERE organisation_id=club;
    UPDATE public.communication_contacts SET operational_whatsapp_enabled=false WHERE id=contact;
    IF public.club_whatsapp_reply_eligible(club,'210081',phone,'current',contact)
    THEN RAISE EXCEPTION 'Opted out contact eligible'; END IF;
    UPDATE public.communication_contacts SET operational_whatsapp_enabled=true WHERE id=contact;
    INSERT INTO public.communication_contacts(organisation_id,subject_type,display_name,whatsapp_e164)
    VALUES(club,'player','Synthetic player',phone);
    IF public.club_whatsapp_reply_eligible(club,'210081',phone,'current',contact)
    THEN RAISE EXCEPTION 'Player number eligible'; END IF;
    DELETE FROM public.communication_contacts WHERE organisation_id=club AND subject_type='player';
    INSERT INTO public.organisation_whatsapp_replies(organisation_id,phone_number_id,provider_message_id,sender_phone,body,provider_received_at)
    VALUES(club,'210081','stop',phone,'  STOP  ',now());
    IF public.club_whatsapp_reply_eligible(club,'210081',phone,'current',contact)
    THEN RAISE EXCEPTION 'STOP sender eligible'; END IF;
    IF has_function_privilege('anon','public.club_whatsapp_reply_eligible(uuid,text,text,text,uuid)','execute')
       OR has_function_privilege('authenticated','public.club_whatsapp_reply_eligible(uuid,text,text,text,uuid)','execute')
    THEN RAISE EXCEPTION 'Client role can access private reply eligibility'; END IF;
END;
$$;
