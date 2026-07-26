-- Allow event hosts/creators to view reconciliation audit entries for their own events.
-- Admins continue to see everything via the existing audit_admin_select policy.
CREATE POLICY "audit_host_select_reconcile"
ON public.admin_audit_log
FOR SELECT
TO authenticated
USING (
  action = 'reconcile_pending_tickets'
  AND target_table = 'event_tickets'
  AND target_id IS NOT NULL
  AND EXISTS (
    SELECT 1 FROM public.events e
    WHERE e.id::text = admin_audit_log.target_id
      AND (e.host_id = auth.uid() OR e.created_by = auth.uid())
  )
);