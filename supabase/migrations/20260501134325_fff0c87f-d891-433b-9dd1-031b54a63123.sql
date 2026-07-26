CREATE OR REPLACE FUNCTION public.enforce_booking_role()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.can_book_space(NEW.user_id, NEW.space_id) THEN
    RAISE EXCEPTION 'Your role does not permit booking space %', NEW.space_id;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS bookings_enforce_role ON public.bookings;
CREATE TRIGGER bookings_enforce_role
BEFORE INSERT OR UPDATE OF space_id, user_id ON public.bookings
FOR EACH ROW
EXECUTE FUNCTION public.enforce_booking_role();