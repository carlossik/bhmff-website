CREATE TABLE public.club_email_reply_settings (
    organisation_id uuid PRIMARY KEY REFERENCES public.organisations(id) ON DELETE CASCADE,
    verified_email text, verified_at timestamptz, verified_by uuid,
    pending_email text, pending_hash text, requested_at timestamptz NOT NULL
);
ALTER TABLE public.club_email_reply_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.club_email_reply_settings FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.club_email_reply_settings TO service_role;

CREATE FUNCTION public.request_club_email_reply_verification(p_org uuid,p_email text,p_hash text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
    INSERT INTO public.club_email_reply_settings(organisation_id,pending_email,pending_hash,requested_at)
    VALUES(p_org,p_email,p_hash,now())
    ON CONFLICT(organisation_id) DO UPDATE SET pending_email=EXCLUDED.pending_email,
        pending_hash=EXCLUDED.pending_hash,requested_at=EXCLUDED.requested_at
    WHERE club_email_reply_settings.requested_at <= now()-interval '5 minutes';
    RETURN FOUND;
END;
$$;

CREATE FUNCTION public.confirm_club_email_reply_verification(p_org uuid,p_hash text,p_actor uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
    UPDATE public.club_email_reply_settings SET verified_email=pending_email,verified_at=now(),verified_by=p_actor,
        pending_email=NULL,pending_hash=NULL
    WHERE organisation_id=p_org AND pending_hash=p_hash AND pending_email IS NOT NULL
        AND requested_at>now()-interval '30 minutes';
    RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION public.request_club_email_reply_verification(uuid,text,text),
    public.confirm_club_email_reply_verification(uuid,text,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.request_club_email_reply_verification(uuid,text,text),
    public.confirm_club_email_reply_verification(uuid,text,uuid) TO service_role;
