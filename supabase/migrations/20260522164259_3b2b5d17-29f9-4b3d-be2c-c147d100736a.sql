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
  -- Reject past bookings on INSERT and on UPDATEs that move the start time.
  -- Cancellations and admin overrides are allowed to modify historical rows.
  IF NOT is_admin_override
     AND NEW.status NOT IN ('cancelled','refunded')
     AND (
       TG_OP = 'INSERT'
       OR NEW.start_time IS DISTINCT FROM OLD.start_time
       OR NEW.end_time   IS DISTINCT FROM OLD.end_time
     )
  THEN
    IF NEW.start_time <= now() THEN
      RAISE EXCEPTION 'Bookings cannot start in the past';
    END IF;
    IF NEW.end_time <= now() THEN
      RAISE EXCEPTION 'Bookings cannot end in the past';
    END IF;
  END IF;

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