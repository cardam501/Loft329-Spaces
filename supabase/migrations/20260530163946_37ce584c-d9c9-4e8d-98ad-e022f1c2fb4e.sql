
-- 1) Tighten bookings SELECT: own + admin + non-private only
DROP POLICY IF EXISTS bookings_read_all ON public.bookings;
CREATE POLICY bookings_read_visible ON public.bookings
  FOR SELECT TO authenticated
  USING (
    user_id = auth.uid()
    OR has_role(auth.uid(), 'admin'::app_role)
    OR COALESCE(is_private, false) = false
  );

-- 2) Event messages: remove public leak, allow ticket holders to read + post
DROP POLICY IF EXISTS event_messages_select ON public.event_messages;
CREATE POLICY event_messages_select ON public.event_messages
  FOR SELECT TO authenticated
  USING (
    has_role(auth.uid(), 'admin'::app_role)
    OR EXISTS (
      SELECT 1 FROM public.events e
      WHERE e.id = event_messages.event_id
        AND (e.host_id = auth.uid() OR e.created_by = auth.uid())
    )
    OR EXISTS (
      SELECT 1 FROM public.event_tickets t
      WHERE t.event_id = event_messages.event_id
        AND t.user_id = auth.uid()
        AND t.status IN ('confirmed','checked_in','pending')
    )
  );

DROP POLICY IF EXISTS event_messages_insert ON public.event_messages;
CREATE POLICY event_messages_insert ON public.event_messages
  FOR INSERT TO authenticated
  WITH CHECK (
    author_id = auth.uid()
    AND (
      has_role(auth.uid(), 'admin'::app_role)
      OR EXISTS (
        SELECT 1 FROM public.events e
        WHERE e.id = event_messages.event_id
          AND (e.host_id = auth.uid() OR e.created_by = auth.uid())
      )
      OR EXISTS (
        SELECT 1 FROM public.event_tickets t
        WHERE t.event_id = event_messages.event_id
          AND t.user_id = auth.uid()
          AND t.status IN ('confirmed','checked_in')
      )
    )
  );

-- 3) Lock down SECURITY DEFINER function execution.
-- Revoke broad EXECUTE from PUBLIC/anon; re-grant only what the app legitimately calls from clients.
REVOKE EXECUTE ON FUNCTION public.apply_booking_hours() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.notify_admins_alcohol_event() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.enforce_member_cap() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.notify_on_booking_change() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.notify_on_membership_change() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.enforce_payment_before_confirmed() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.notify_awaiting_payment() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.sync_member_role() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.enforce_booking_role() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.enforce_booking_type_role() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.enforce_event_capacity() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.enforce_event_host() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.validate_booking() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.enforce_single_active_pianist() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.reset_hours_on_plan_change() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.recompute_member_hours_trigger() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.sync_event_ticket_counts() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.recompute_member_hours(uuid) FROM PUBLIC, anon, authenticated;

-- Helper / lookup functions used by client code: keep for authenticated, revoke anon
REVOKE EXECUTE ON FUNCTION public.has_role(uuid, app_role) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.can_host_event(uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.can_create_content(uuid, privacy_mode) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.can_book_space(uuid, text) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.can_use_booking_type(uuid, text) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.check_booking_hours(uuid, numeric) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.ensure_user_setup() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.membership_name_to_role(text) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.validate_ticket_quantity() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.validate_event_review_status() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.validate_event_meta() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.set_updated_at() FROM PUBLIC, anon, authenticated;

-- 4) Fix mutable search_path on set_updated_at
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;
