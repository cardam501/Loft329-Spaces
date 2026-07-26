
-- Index for fast unread/list queries at scale
CREATE INDEX IF NOT EXISTS idx_notifications_user_read_created
  ON public.notifications (user_id, is_read, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_notifications_event_id
  ON public.notifications (event_id) WHERE event_id IS NOT NULL;

-- Booking notifications: confirmed / cancelled / rescheduled
CREATE OR REPLACE FUNCTION public.notify_on_booking_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  space_name text;
BEGIN
  SELECT name INTO space_name FROM public.spaces WHERE id = COALESCE(NEW.space_id, OLD.space_id);

  IF TG_OP = 'INSERT' THEN
    INSERT INTO public.notifications (user_id, title, message, type, metadata)
    VALUES (
      NEW.user_id,
      'Booking confirmed',
      'Your booking for ' || COALESCE(space_name, 'a space') ||
        ' on ' || to_char(NEW.start_time AT TIME ZONE 'UTC', 'Mon DD, HH24:MI') || ' is confirmed.',
      'info',
      jsonb_build_object('booking_id', NEW.id, 'kind', 'booking_created')
    );
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.status = 'cancelled' AND COALESCE(OLD.status, '') <> 'cancelled' THEN
      INSERT INTO public.notifications (user_id, title, message, type, metadata)
      VALUES (
        NEW.user_id,
        'Booking cancelled',
        'Your booking for ' || COALESCE(space_name, 'a space') ||
          ' on ' || to_char(NEW.start_time AT TIME ZONE 'UTC', 'Mon DD, HH24:MI') || ' was cancelled.',
        'alert',
        jsonb_build_object('booking_id', NEW.id, 'kind', 'booking_cancelled',
                           'reason', NEW.cancellation_reason)
      );
    ELSIF (NEW.start_time <> OLD.start_time OR NEW.end_time <> OLD.end_time) THEN
      INSERT INTO public.notifications (user_id, title, message, type, metadata)
      VALUES (
        NEW.user_id,
        'Booking updated',
        'Your booking for ' || COALESCE(space_name, 'a space') ||
          ' was rescheduled to ' || to_char(NEW.start_time AT TIME ZONE 'UTC', 'Mon DD, HH24:MI') || '.',
        'info',
        jsonb_build_object('booking_id', NEW.id, 'kind', 'booking_rescheduled')
      );
    ELSIF NEW.payment_status <> OLD.payment_status AND NEW.payment_status = 'completed' THEN
      INSERT INTO public.notifications (user_id, title, message, type, metadata)
      VALUES (
        NEW.user_id,
        'Payment received',
        'Payment received for your booking on ' ||
          to_char(NEW.start_time AT TIME ZONE 'UTC', 'Mon DD, HH24:MI') || '.',
        'payment',
        jsonb_build_object('booking_id', NEW.id, 'kind', 'booking_paid',
                           'amount', NEW.total_amount)
      );
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_notify_on_booking_change ON public.bookings;
CREATE TRIGGER trg_notify_on_booking_change
AFTER INSERT OR UPDATE ON public.bookings
FOR EACH ROW EXECUTE FUNCTION public.notify_on_booking_change();

-- Membership notifications: status changes (pending -> active, cancelled, etc.)
CREATE OR REPLACE FUNCTION public.notify_on_membership_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO public.notifications (user_id, title, message, type, metadata)
    VALUES (
      NEW.user_id,
      'Membership created',
      'Your membership has been created and is currently ' || NEW.status || '.',
      'info',
      jsonb_build_object('membership_id', NEW.id, 'kind', 'membership_created',
                         'status', NEW.status)
    );
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' AND NEW.status <> OLD.status THEN
    INSERT INTO public.notifications (user_id, title, message, type, metadata)
    VALUES (
      NEW.user_id,
      CASE
        WHEN NEW.status = 'active' THEN 'Membership activated'
        WHEN NEW.status = 'cancelled' THEN 'Membership cancelled'
        WHEN NEW.status = 'expired' THEN 'Membership expired'
        ELSE 'Membership updated'
      END,
      'Your membership status changed from ' || OLD.status || ' to ' || NEW.status || '.',
      CASE WHEN NEW.status IN ('cancelled', 'expired') THEN 'alert' ELSE 'info' END,
      jsonb_build_object('membership_id', NEW.id, 'kind', 'membership_status_change',
                         'previous_status', OLD.status, 'new_status', NEW.status)
    );
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_notify_on_membership_change ON public.members;
CREATE TRIGGER trg_notify_on_membership_change
AFTER INSERT OR UPDATE ON public.members
FOR EACH ROW EXECUTE FUNCTION public.notify_on_membership_change();
