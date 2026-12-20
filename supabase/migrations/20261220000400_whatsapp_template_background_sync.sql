ALTER TABLE public.whatsapp_workspace_templates ADD COLUMN background_checked_at timestamptz;
CREATE INDEX whatsapp_workspace_templates_background_due
    ON public.whatsapp_workspace_templates (background_checked_at ASC NULLS FIRST, id)
    WHERE local_state IN ('submitted', 'unconfirmed') AND (needs_sync OR provider_state = 'PENDING');
