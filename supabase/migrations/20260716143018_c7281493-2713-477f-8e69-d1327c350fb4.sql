ALTER TABLE public.booking_policies
  DROP CONSTRAINT IF EXISTS booking_policies_pkey;

ALTER TABLE public.booking_policies
  ADD CONSTRAINT booking_policies_pkey PRIMARY KEY (business_id, key);