DO $$
DECLARE
    a uuid := '10000000-0000-4000-8000-000000000091';
    b uuid := '10000000-0000-4000-8000-000000000092';
BEGIN
    INSERT INTO public.organisations(id,name,slug,status,organisation_type)
    VALUES(a,'Reply test A','synthetic-reply-a','active','club'),
          (b,'Reply test B','synthetic-reply-b','active','club');
    IF NOT public.request_club_email_reply_verification(a,'a@example.invalid','code-a')
       OR public.request_club_email_reply_verification(a,'other@example.invalid','code-other')
    THEN RAISE EXCEPTION 'Challenge reservation failed'; END IF;
    IF public.confirm_club_email_reply_verification(b,'code-a',b)
       OR public.confirm_club_email_reply_verification(a,'wrong',a)
       OR NOT public.confirm_club_email_reply_verification(a,'code-a',a)
       OR public.confirm_club_email_reply_verification(a,'code-a',a)
    THEN RAISE EXCEPTION 'Challenge isolation or replay protection failed'; END IF;
    UPDATE public.club_email_reply_settings SET requested_at=now()-interval '6 minutes' WHERE organisation_id=a;
    PERFORM public.request_club_email_reply_verification(a,'next@example.invalid','code-next');
    IF (SELECT verified_email FROM public.club_email_reply_settings WHERE organisation_id=a) IS DISTINCT FROM 'a@example.invalid'
    THEN RAISE EXCEPTION 'Unverified address replaced verified address'; END IF;
    UPDATE public.club_email_reply_settings SET requested_at=now()-interval '31 minutes' WHERE organisation_id=a;
    IF public.confirm_club_email_reply_verification(a,'code-next',a)
        OR has_function_privilege('authenticated','public.confirm_club_email_reply_verification(uuid,text,uuid)','EXECUTE')
        OR has_table_privilege('anon','public.club_email_reply_settings','SELECT')
    THEN RAISE EXCEPTION 'Expiry or client role isolation failed'; END IF;
END;
$$;
