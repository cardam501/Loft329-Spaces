-- 1. Hierarchy columns on spaces
ALTER TABLE public.spaces
  ADD COLUMN IF NOT EXISTS parent_space_id text REFERENCES public.spaces(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS is_container boolean NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS idx_spaces_parent_space_id ON public.spaces(parent_space_id);

-- 2. Recursive helpers
CREATE OR REPLACE FUNCTION public.space_descendants(_id text)
RETURNS TABLE(id text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH RECURSIVE tree AS (
    SELECT s.id FROM public.spaces s WHERE s.id = _id
    UNION ALL
    SELECT s.id FROM public.spaces s
    JOIN tree t ON s.parent_space_id = t.id
  )
  SELECT id FROM tree;
$$;

CREATE OR REPLACE FUNCTION public.space_ancestors(_id text)
RETURNS TABLE(id text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH RECURSIVE tree AS (
    SELECT s.id, s.parent_space_id FROM public.spaces s WHERE s.id = _id
    UNION ALL
    SELECT s.id, s.parent_space_id FROM public.spaces s
    JOIN tree t ON s.id = t.parent_space_id
  )
  SELECT id FROM tree;
$$;

-- 3. Cycle prevention trigger
CREATE OR REPLACE FUNCTION public.prevent_space_cycle()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.parent_space_id IS NOT NULL THEN
    IF NEW.parent_space_id = NEW.id THEN
      RAISE EXCEPTION 'A space cannot be its own parent';
    END IF;
    IF EXISTS (SELECT 1 FROM public.space_descendants(NEW.id) d WHERE d.id = NEW.parent_space_id) THEN
      RAISE EXCEPTION 'Cycle detected in space hierarchy';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_prevent_space_cycle ON public.spaces;
CREATE TRIGGER trg_prevent_space_cycle
  BEFORE INSERT OR UPDATE OF parent_space_id ON public.spaces
  FOR EACH ROW EXECUTE FUNCTION public.prevent_space_cycle();

-- 4. Replace validate_booking() to use hierarchy for conflict detection
CREATE OR REPLACE FUNCTION public.validate_booking()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  conflict_count INT;
  blocked_conflict INT;
  is_admin_override boolean := COALESCE(NEW.admin_override, false)
    AND public.has_role(auth.uid(), 'admin'::app_role);
BEGIN
  -- Reject past bookings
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

  -- Hierarchy-aware overlap check: a booking conflicts with any overlapping booking
  -- whose space is an ancestor OR descendant of NEW.space_id (or NEW.space_id itself).
  IF NOT is_admin_override THEN
    WITH related AS (
      SELECT id FROM public.space_ancestors(NEW.space_id)
      UNION
      SELECT id FROM public.space_descendants(NEW.space_id)
    )
    SELECT COUNT(*) INTO conflict_count
    FROM public.bookings b
    WHERE b.space_id IN (SELECT id FROM related)
      AND b.status IN ('confirmed','awaiting_payment')
      AND b.id <> COALESCE(NEW.id, '00000000-0000-0000-0000-000000000000'::uuid)
      AND tstzrange(b.start_time, b.end_time, '[)') && tstzrange(NEW.start_time, NEW.end_time, '[)');

    IF conflict_count > 0 THEN
      RAISE EXCEPTION 'Booking conflicts with an existing reservation in this space or a related (parent/child) space';
    END IF;
  END IF;

  -- Booking-type block rules (legacy)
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

  RETURN NEW;
END;
$function$;

-- 5. Seed legacy hierarchy if those spaces exist
UPDATE public.spaces SET is_container = true WHERE id IN ('full-suite','suite-b');
UPDATE public.spaces SET parent_space_id = 'full-suite'
 WHERE id IN ('studio-a','studio-b','office-a','office-b')
   AND EXISTS (SELECT 1 FROM public.spaces WHERE id = 'full-suite');