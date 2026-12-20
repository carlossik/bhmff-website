-- Calendar administration is scoped to an active membership in the owning club.
CREATE OR REPLACE FUNCTION public.calendar_is_admin(p_org uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
    SELECT EXISTS (
        SELECT FROM public.organisation_memberships m
        JOIN public.profiles p ON p.id=m.user_id AND p.active
        WHERE m.organisation_id=p_org AND m.user_id=(SELECT auth.uid()) AND m.active
          AND m.role IN ('super_admin','competition_manager')
    );
$$;

CREATE OR REPLACE FUNCTION public.calendar_can_manage(p_org uuid,p_team uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
    SELECT EXISTS (
        SELECT FROM public.organisations o JOIN public.teams t ON t.organisation_id=o.id
        WHERE o.id=p_org AND t.id=p_team AND o.organisation_type='club' AND o.status='active'
          AND o.subscription_status IN ('active','trial','past_due')
          AND (o.subscription_status<>'trial' OR o.trial_end>now()) AND 'Calendar'=ANY(o.enabled_modules)
          AND (o.pilot_expires_at IS NULL OR o.pilot_expires_at>now() OR o.subscription_status='active')
    ) AND (
        public.calendar_is_admin(p_org) OR EXISTS (
            SELECT FROM public.club_calendar_coaches cc
            JOIN public.organisation_memberships m ON m.organisation_id=cc.organisation_id AND m.user_id=cc.user_id
            JOIN public.profiles p ON p.id=m.user_id AND p.active
            WHERE cc.organisation_id=p_org AND cc.team_id=p_team AND cc.user_id=(SELECT auth.uid())
              AND m.active AND m.role='match_official'
        )
    );
$$;
REVOKE ALL ON FUNCTION public.calendar_is_admin(uuid), public.calendar_can_manage(uuid,uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.calendar_is_admin(uuid), public.calendar_can_manage(uuid,uuid) TO authenticated;
