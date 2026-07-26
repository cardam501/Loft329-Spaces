
CREATE OR REPLACE FUNCTION public.mark_payment_required_read_on_paid()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.status IN ('confirmed','completed')
     AND OLD.status IS DISTINCT FROM NEW.status
     AND OLD.status = 'awaiting_payment' THEN
    UPDATE public.notifications
       SET is_read = true
     WHERE user_id = NEW.user_id
       AND is_read = false
       AND type = 'payment'
       AND title ILIKE 'Payment required%'
       AND (metadata->>'booking_id')::uuid = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_mark_payment_required_read ON public.bookings;
CREATE TRIGGER trg_mark_payment_required_read
AFTER UPDATE OF status ON public.bookings
FOR EACH ROW
EXECUTE FUNCTION public.mark_payment_required_read_on_paid();

-- Backfill: mark stale "Payment required" notifications as read for bookings already paid
UPDATE public.notifications n
   SET is_read = true
  FROM public.bookings b
 WHERE n.is_read = false
   AND n.type = 'payment'
   AND n.title ILIKE 'Payment required%'
   AND (n.metadata->>'booking_id')::uuid = b.id
   AND b.status IN ('confirmed','completed');
