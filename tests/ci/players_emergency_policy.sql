-- Production parity fixture for the emergency-present CI matrix entry.
CREATE POLICY players_emergency_tenant_guard ON public.players
AS RESTRICTIVE FOR ALL TO anon, authenticated
USING (
  auth.uid() IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.organisation_memberships m
    WHERE m.organisation_id = players.organisation_id AND m.user_id = auth.uid()
      AND m.active AND m.role IN ('super_admin', 'competition_manager')
  )
)
WITH CHECK (
  auth.uid() IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.organisation_memberships m
    WHERE m.organisation_id = players.organisation_id AND m.user_id = auth.uid()
      AND m.active AND m.role IN ('super_admin', 'competition_manager')
  )
);
