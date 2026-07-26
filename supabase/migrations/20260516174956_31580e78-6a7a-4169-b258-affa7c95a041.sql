ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS cancellation_reason text;
COMMENT ON COLUMN public.bookings.cancellation_reason IS 'Reason provided when a booking is cancelled or rejected';
NOTIFY pgrst, 'reload schema';