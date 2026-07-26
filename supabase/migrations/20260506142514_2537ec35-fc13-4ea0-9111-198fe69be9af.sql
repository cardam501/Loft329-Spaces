ALTER TABLE public.bookings
  ADD COLUMN IF NOT EXISTS payment_status public.payment_status NOT NULL DEFAULT 'pending';

CREATE INDEX IF NOT EXISTS idx_bookings_payment_status ON public.bookings(payment_status);