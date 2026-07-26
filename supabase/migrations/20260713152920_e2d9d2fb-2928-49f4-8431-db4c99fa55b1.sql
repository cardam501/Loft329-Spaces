-- Make business_id default to the active tenant on all admin-facing tables,
-- so rows inserted from any workspace stay scoped to that workspace.

ALTER TABLE public.spaces
  ALTER COLUMN business_id SET DEFAULT COALESCE(public.current_tenant_id(), '11111111-1111-4111-8111-111111111329'::uuid);

ALTER TABLE public.members
  ALTER COLUMN business_id SET DEFAULT COALESCE(public.current_tenant_id(), '11111111-1111-4111-8111-111111111329'::uuid);

ALTER TABLE public.membership_types
  ALTER COLUMN business_id SET DEFAULT COALESCE(public.current_tenant_id(), '11111111-1111-4111-8111-111111111329'::uuid);

ALTER TABLE public.pricing_rules
  ALTER COLUMN business_id SET DEFAULT COALESCE(public.current_tenant_id(), '11111111-1111-4111-8111-111111111329'::uuid);

ALTER TABLE public.event_tickets
  ALTER COLUMN business_id SET DEFAULT COALESCE(public.current_tenant_id(), '11111111-1111-4111-8111-111111111329'::uuid);

ALTER TABLE public.applications
  ALTER COLUMN business_id SET DEFAULT COALESCE(public.current_tenant_id(), '11111111-1111-4111-8111-111111111329'::uuid);

ALTER TABLE public.billing
  ALTER COLUMN business_id SET DEFAULT COALESCE(public.current_tenant_id(), '11111111-1111-4111-8111-111111111329'::uuid);

ALTER TABLE public.profiles
  ALTER COLUMN business_id SET DEFAULT COALESCE(public.current_tenant_id(), '11111111-1111-4111-8111-111111111329'::uuid);

ALTER TABLE public.app_roles
  ALTER COLUMN business_id SET DEFAULT COALESCE(public.current_tenant_id(), '11111111-1111-4111-8111-111111111329'::uuid);

ALTER TABLE public.stripe_customers
  ALTER COLUMN business_id SET DEFAULT COALESCE(public.current_tenant_id(), '11111111-1111-4111-8111-111111111329'::uuid);

ALTER TABLE public.stripe_orders
  ALTER COLUMN business_id SET DEFAULT COALESCE(public.current_tenant_id(), '11111111-1111-4111-8111-111111111329'::uuid);

ALTER TABLE public.stripe_subscriptions
  ALTER COLUMN business_id SET DEFAULT COALESCE(public.current_tenant_id(), '11111111-1111-4111-8111-111111111329'::uuid);

-- Tables that had no default at all
ALTER TABLE public.staff_members
  ALTER COLUMN business_id SET DEFAULT COALESCE(public.current_tenant_id(), '11111111-1111-4111-8111-111111111329'::uuid);

ALTER TABLE public.staff_shifts
  ALTER COLUMN business_id SET DEFAULT COALESCE(public.current_tenant_id(), '11111111-1111-4111-8111-111111111329'::uuid);

ALTER TABLE public.staff_event_assignments
  ALTER COLUMN business_id SET DEFAULT COALESCE(public.current_tenant_id(), '11111111-1111-4111-8111-111111111329'::uuid);
