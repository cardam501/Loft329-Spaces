CREATE OR REPLACE FUNCTION public.notify_on_booking_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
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
    IF NEW.status = 'cancelled' AND COALESCE(OLD.status::text, '') <> 'cancelled' THEN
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
    ELSIF NEW.payment_status IS DISTINCT FROM OLD.payment_status AND NEW.payment_status = 'completed' THEN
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
$function$;