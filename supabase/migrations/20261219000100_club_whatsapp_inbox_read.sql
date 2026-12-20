-- Tenant inbox reads are authorised by the communications worker.
GRANT SELECT (organisation_id, phone_number_id, provider_message_id, sender_phone, body, created_at)
ON public.organisation_whatsapp_replies TO service_role;
