-- 1. Extend booking_status enum
ALTER TYPE booking_status ADD VALUE IF NOT EXISTS 'awaiting_payment';

-- 2. Update validate_booking() to treat awaiting_payment holds as blocking
CREATE OR REPLACE FUNCTION public.validate_booking()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  conflict_count INT;
  studio_b_full_count INT;
  blocked_conflict INT;
  is_admin_override boolean := COALESCE(NEW.admin_override, false)
    AND public.has_role(auth.uid(), 'admin'::app_role);
BEGIN
  IF NOT is_admin_override AND EXTRACT(MINUTE FROM NEW.start_time) NOT IN (0, 30) THEN
    RAISE EXCEPTION 'Bookings must start at :00 or :30';
  END IF;

  IF NOT is_admin_override AND NEW.end_time - NEW.start_time < INTERVAL '30 minutes' THEN
    RAISE EXCEPTION 'Bookings must be at least 30 minutes';
  END IF;

  IF NOT is_admin_override THEN
    SELECT COUNT(*) INTO conflict_count
    FROM public.bookings b
    WHERE b.space_id = NEW.space_id
      AND b.status IN ('confirmed','awaiting_payment')
      AND b.id <> COALESCE(NEW.id, '00000000-0000-0000-0000-000000000000'::uuid)
      AND tstzrange(b.start_time, b.end_time, '[)') && tstzrange(NEW.start_time, NEW.end_time, '[)');

    IF conflict_count > 0 THEN
      RAISE EXCEPTION 'Booking conflicts with an existing reservation in this space';
    END IF;
  END IF;

  IF NOT is_admin_override AND NEW.booking_type_id IS NOT NULL THEN
    SELECT COUNT(*) INTO blocked_conflict
    FROM public.booking_type_blocks btb
    WHERE btb.booking_type_id = NEW.booking_type_id
      AND EXISTS (
        SELECT 1 FROM public.bookings b
        LEFT JOIN public.booking_type_blocks btb2 ON btb2.booking_type_id = b.booking_type_id
        WHERE b.status IN ('confirmed','awaiting_payment')
          AND b.id <> COALESCE(NEW.id, '00000000-0000-0000-0000-000000000000'::uuid)
          AND tstzrange(b.start_time, b.end_time, '[)') && tstzrange(NEW.start_time, NEW.end_time, '[)')
          AND (b.space_id = btb.space_id OR btb2.space_id = btb.space_id)
      );

    IF blocked_conflict > 0 THEN
      RAISE EXCEPTION 'This booking type conflicts with another reservation that overlaps a blocked space';
    END IF;
  END IF;

  IF NOT is_admin_override THEN
    SELECT COUNT(*) INTO blocked_conflict
    FROM public.bookings b
    JOIN public.booking_type_blocks btb ON btb.booking_type_id = b.booking_type_id
    WHERE b.status IN ('confirmed','awaiting_payment')
      AND b.id <> COALESCE(NEW.id, '00000000-0000-0000-0000-000000000000'::uuid)
      AND btb.space_id = NEW.space_id
      AND tstzrange(b.start_time, b.end_time, '[)') && tstzrange(NEW.start_time, NEW.end_time, '[)');

    IF blocked_conflict > 0 THEN
      RAISE EXCEPTION 'This space is blocked by an existing reservation in this time window';
    END IF;
  END IF;

  IF NOT is_admin_override AND NEW.space_id IN ('office-a', 'office-b') THEN
    SELECT COUNT(*) INTO studio_b_full_count
    FROM public.bookings b
    WHERE b.space_id = 'studio-b'
      AND b.privacy_mode = 'full'
      AND b.status IN ('confirmed','awaiting_payment')
      AND tstzrange(b.start_time, b.end_time, '[)') && tstzrange(NEW.start_time, NEW.end_time, '[)');

    IF studio_b_full_count > 0 THEN
      RAISE EXCEPTION 'This space is blocked because Studio B is booked in full privacy mode during this time';
    END IF;
  END IF;

  IF NOT is_admin_override AND NEW.space_id = 'studio-b' AND NEW.privacy_mode = 'full' THEN
    SELECT COUNT(*) INTO studio_b_full_count
    FROM public.bookings b
    WHERE b.space_id IN ('office-a', 'office-b')
      AND b.status IN ('confirmed','awaiting_payment')
      AND tstzrange(b.start_time, b.end_time, '[)') && tstzrange(NEW.start_time, NEW.end_time, '[)');

    IF studio_b_full_count > 0 THEN
      RAISE EXCEPTION 'Cannot book Studio B in full privacy mode: an office is already booked during this time';
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;

-- 3. Auto-redirect admin "confirm" → awaiting_payment when payment still pending
CREATE OR REPLACE FUNCTION public.enforce_payment_before_confirmed()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  -- Admin override bypasses
  IF COALESCE(NEW.admin_override, false) THEN
    RETURN NEW;
  END IF;
  -- If trying to set status=confirmed but payment is still pending and there's money owed,
  -- bump to awaiting_payment instead.
  IF NEW.status = 'confirmed'
     AND COALESCE(NEW.payment_status::text, 'pending') NOT IN ('completed','paid','no_payment_required')
     AND COALESCE(NEW.total_amount,0) + COALESCE(NEW.overage_charge,0) > 0
  THEN
    NEW.status := 'awaiting_payment'::booking_status;
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_enforce_payment_before_confirmed ON public.bookings;
CREATE TRIGGER trg_enforce_payment_before_confirmed
  BEFORE INSERT OR UPDATE OF status, payment_status ON public.bookings
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_payment_before_confirmed();

-- 4. Notify member when status flips to awaiting_payment
CREATE OR REPLACE FUNCTION public.notify_awaiting_payment()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.status = 'awaiting_payment'
     AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM NEW.status)
  THEN
    INSERT INTO public.notifications (user_id, title, message, type, action_url, metadata)
    VALUES (
      NEW.user_id,
      'Payment required',
      'Your booking "' || COALESCE(NEW.title,'space reservation') || '" has been approved. Complete payment to confirm your reservation.',
      'payment',
      '/dashboard?tab=payments&pay_booking=' || NEW.id::text,
      jsonb_build_object('booking_id', NEW.id, 'amount', COALESCE(NEW.total_amount,0) + COALESCE(NEW.overage_charge,0))
    );
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_notify_awaiting_payment ON public.bookings;
CREATE TRIGGER trg_notify_awaiting_payment
  AFTER INSERT OR UPDATE OF status ON public.bookings
  FOR EACH ROW
  EXECUTE FUNCTION public.notify_awaiting_payment();