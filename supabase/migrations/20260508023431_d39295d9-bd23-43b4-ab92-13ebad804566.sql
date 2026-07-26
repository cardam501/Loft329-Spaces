-- Role-based booking type permission
CREATE OR REPLACE FUNCTION public.can_use_booking_type(_user_id uuid, _booking_type_id text)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF _user_id IS NULL THEN RETURN false; END IF;

  -- Single-space booking (no special booking type) is always allowed at this layer;
  -- per-space access is enforced by can_book_space.
  IF _booking_type_id IS NULL OR _booking_type_id = '' THEN
    RETURN true;
  END IF;

  IF public.has_role(_user_id, 'admin'::app_role) THEN
    RETURN true;
  END IF;

  -- Philanthropic: explicitly allowed to use Suite B and Full Suite booking types
  IF public.has_role(_user_id, 'philanthropic'::app_role) THEN
    RETURN _booking_type_id IN ('suite-b', 'full-suite');
  END IF;

  -- Pianist: only the studio-b booking type (besides plain single-space)
  IF public.has_role(_user_id, 'pianist'::app_role) THEN
    RETURN _booking_type_id IN ('studio-b');
  END IF;

  -- Non-Member: no multi-space booking types
  IF public.has_role(_user_id, 'non_member'::app_role) THEN
    RETURN false;
  END IF;

  -- Entrepreneur / Member: all booking types
  IF public.has_role(_user_id, 'entrepreneur'::app_role)
     OR public.has_role(_user_id, 'member'::app_role) THEN
    RETURN true;
  END IF;

  RETURN false;
END;
$$;

-- Trigger to enforce booking type permission on insert/update
CREATE OR REPLACE FUNCTION public.enforce_booking_type_role()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF COALESCE(NEW.admin_override, false) AND public.has_role(auth.uid(), 'admin'::app_role) THEN
    RETURN NEW;
  END IF;

  IF NEW.booking_type_id IS NOT NULL
     AND NEW.booking_type_id <> ''
     AND NOT public.can_use_booking_type(NEW.user_id, NEW.booking_type_id) THEN
    RAISE EXCEPTION 'Your role does not permit booking type %', NEW.booking_type_id;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS bookings_enforce_booking_type_role ON public.bookings;
CREATE TRIGGER bookings_enforce_booking_type_role
BEFORE INSERT OR UPDATE ON public.bookings
FOR EACH ROW
EXECUTE FUNCTION public.enforce_booking_type_role();
