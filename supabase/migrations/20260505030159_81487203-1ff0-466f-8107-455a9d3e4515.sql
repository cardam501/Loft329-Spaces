
-- 1. is_bookable on spaces
ALTER TABLE public.spaces ADD COLUMN IF NOT EXISTS is_bookable BOOLEAN NOT NULL DEFAULT TRUE;
UPDATE public.spaces SET is_bookable = FALSE WHERE id = 'office-b';

-- 2. booking_types
CREATE TABLE IF NOT EXISTS public.booking_types (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.booking_type_blocks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_type_id TEXT NOT NULL REFERENCES public.booking_types(id) ON DELETE CASCADE,
  space_id TEXT NOT NULL REFERENCES public.spaces(id) ON DELETE CASCADE,
  UNIQUE (booking_type_id, space_id)
);

ALTER TABLE public.booking_types ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.booking_type_blocks ENABLE ROW LEVEL SECURITY;

CREATE POLICY "booking_types_read" ON public.booking_types FOR SELECT TO authenticated USING (true);
CREATE POLICY "booking_types_admin" ON public.booking_types FOR ALL TO authenticated
  USING (has_role(auth.uid(), 'admin'::app_role));

CREATE POLICY "booking_type_blocks_read" ON public.booking_type_blocks FOR SELECT TO authenticated USING (true);
CREATE POLICY "booking_type_blocks_admin" ON public.booking_type_blocks FOR ALL TO authenticated
  USING (has_role(auth.uid(), 'admin'::app_role));

-- 3. Seed data
INSERT INTO public.booking_types (id, name, description) VALUES
  ('studio-b', 'Studio B', 'Reserves Studio B only.'),
  ('suite-b', 'Suite B (Full Privacy)', 'Reserves Studio B plus Office A and Office B for full privacy.'),
  ('full-suite', 'Full Suite', 'Reserves all spaces (Studio A, Studio B, Office A, Office B).')
ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, description = EXCLUDED.description;

INSERT INTO public.booking_type_blocks (booking_type_id, space_id) VALUES
  ('studio-b', 'studio-b'),
  ('suite-b', 'studio-b'),
  ('suite-b', 'office-a'),
  ('suite-b', 'office-b'),
  ('full-suite', 'studio-a'),
  ('full-suite', 'studio-b'),
  ('full-suite', 'office-a'),
  ('full-suite', 'office-b')
ON CONFLICT DO NOTHING;

-- 4. Add booking_type_id to bookings
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS booking_type_id TEXT REFERENCES public.booking_types(id);

-- 5. Update validate_booking to enforce booking_type_blocks conflicts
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

  IF NOT is_admin_override AND NEW.end_time - NEW.start_time < INTERVAL '1 hour' THEN
    RAISE EXCEPTION 'Bookings must be at least 1 hour';
  END IF;

  IF NOT is_admin_override THEN
    SELECT COUNT(*) INTO conflict_count
    FROM public.bookings b
    WHERE b.space_id = NEW.space_id
      AND b.status = 'confirmed'
      AND b.id <> COALESCE(NEW.id, '00000000-0000-0000-0000-000000000000'::uuid)
      AND tstzrange(b.start_time, b.end_time, '[)') && tstzrange(NEW.start_time, NEW.end_time, '[)');

    IF conflict_count > 0 THEN
      RAISE EXCEPTION 'Booking conflicts with an existing reservation in this space';
    END IF;
  END IF;

  -- Booking-type block enforcement: if this booking has a booking_type, ensure
  -- none of its blocked spaces overlap with another confirmed booking (by space_id
  -- OR by another booking whose booking_type also blocks the same space).
  IF NOT is_admin_override AND NEW.booking_type_id IS NOT NULL THEN
    SELECT COUNT(*) INTO blocked_conflict
    FROM public.booking_type_blocks btb
    WHERE btb.booking_type_id = NEW.booking_type_id
      AND EXISTS (
        SELECT 1 FROM public.bookings b
        LEFT JOIN public.booking_type_blocks btb2 ON btb2.booking_type_id = b.booking_type_id
        WHERE b.status = 'confirmed'
          AND b.id <> COALESCE(NEW.id, '00000000-0000-0000-0000-000000000000'::uuid)
          AND tstzrange(b.start_time, b.end_time, '[)') && tstzrange(NEW.start_time, NEW.end_time, '[)')
          AND (b.space_id = btb.space_id OR btb2.space_id = btb.space_id)
      );

    IF blocked_conflict > 0 THEN
      RAISE EXCEPTION 'This booking type conflicts with another reservation that overlaps a blocked space';
    END IF;
  END IF;

  -- Reverse: a new simple booking on a space that an existing booking_type already blocks
  IF NOT is_admin_override THEN
    SELECT COUNT(*) INTO blocked_conflict
    FROM public.bookings b
    JOIN public.booking_type_blocks btb ON btb.booking_type_id = b.booking_type_id
    WHERE b.status = 'confirmed'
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
      AND b.status = 'confirmed'
      AND tstzrange(b.start_time, b.end_time, '[)') && tstzrange(NEW.start_time, NEW.end_time, '[)');

    IF studio_b_full_count > 0 THEN
      RAISE EXCEPTION 'This space is blocked because Studio B is booked in full privacy mode during this time';
    END IF;
  END IF;

  IF NOT is_admin_override AND NEW.space_id = 'studio-b' AND NEW.privacy_mode = 'full' THEN
    SELECT COUNT(*) INTO studio_b_full_count
    FROM public.bookings b
    WHERE b.space_id IN ('office-a', 'office-b')
      AND b.status = 'confirmed'
      AND tstzrange(b.start_time, b.end_time, '[)') && tstzrange(NEW.start_time, NEW.end_time, '[)');

    IF studio_b_full_count > 0 THEN
      RAISE EXCEPTION 'Cannot book Studio B in full privacy mode: an office is already booked during this time';
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;

-- Make sure the trigger exists
DROP TRIGGER IF EXISTS validate_booking_trigger ON public.bookings;
CREATE TRIGGER validate_booking_trigger
  BEFORE INSERT OR UPDATE ON public.bookings
  FOR EACH ROW EXECUTE FUNCTION public.validate_booking();
