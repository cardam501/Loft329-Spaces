ALTER TABLE public.events ADD COLUMN IF NOT EXISTS booking_id uuid REFERENCES public.bookings(id) ON DELETE SET NULL;
ALTER TABLE public.events ADD COLUMN IF NOT EXISTS space_cost numeric NOT NULL DEFAULT 0;
ALTER TABLE public.events ADD COLUMN IF NOT EXISTS cleaning_fee numeric NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS events_booking_id_idx ON public.events(booking_id);