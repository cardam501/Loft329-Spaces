-- Drop duplicate triggers (keep one of each)
DROP TRIGGER IF EXISTS trg_bookings_hours ON public.bookings;
DROP TRIGGER IF EXISTS trg_bookings_role ON public.bookings;
DROP TRIGGER IF EXISTS trg_bookings_type_role ON public.bookings;
DROP TRIGGER IF EXISTS trg_bookings_validate ON public.bookings;
DROP TRIGGER IF EXISTS validate_booking_trigger ON public.bookings;