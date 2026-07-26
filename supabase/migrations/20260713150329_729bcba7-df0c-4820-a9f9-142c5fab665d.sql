ALTER TABLE public.bookings ALTER COLUMN business_id SET DEFAULT COALESCE(public.current_tenant_id(), '11111111-1111-4111-8111-111111111329'::uuid);
ALTER TABLE public.notifications ALTER COLUMN business_id SET DEFAULT COALESCE(public.current_tenant_id(), '11111111-1111-4111-8111-111111111329'::uuid);
ALTER TABLE public.chat_messages ALTER COLUMN business_id SET DEFAULT COALESCE(public.current_tenant_id(), '11111111-1111-4111-8111-111111111329'::uuid);
ALTER TABLE public.event_messages ALTER COLUMN business_id SET DEFAULT COALESCE(public.current_tenant_id(), '11111111-1111-4111-8111-111111111329'::uuid);
ALTER TABLE public.events ALTER COLUMN business_id SET DEFAULT COALESCE(public.current_tenant_id(), '11111111-1111-4111-8111-111111111329'::uuid);