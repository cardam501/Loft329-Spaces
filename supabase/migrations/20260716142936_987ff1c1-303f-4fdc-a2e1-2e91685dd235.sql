ALTER TABLE public.booking_policies
  ADD COLUMN IF NOT EXISTS business_id UUID REFERENCES public.businesses(id) ON DELETE RESTRICT;

UPDATE public.booking_policies
SET business_id = COALESCE(
  business_id,
  (SELECT id FROM public.businesses WHERE slug = 'loft329' LIMIT 1),
  '11111111-1111-4111-8111-111111111329'::uuid
)
WHERE business_id IS NULL;

ALTER TABLE public.booking_policies
  ALTER COLUMN business_id SET NOT NULL;

ALTER TABLE public.booking_policies
  ALTER COLUMN business_id SET DEFAULT COALESCE(public.current_tenant_id(), '11111111-1111-4111-8111-111111111329'::uuid);

CREATE INDEX IF NOT EXISTS idx_booking_policies_business_id
  ON public.booking_policies (business_id);

ALTER TABLE public.booking_policies ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.booking_policies FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS policies_read ON public.booking_policies;
DROP POLICY IF EXISTS policies_admin ON public.booking_policies;
DROP POLICY IF EXISTS tenant_isolation_booking_policies ON public.booking_policies;
DROP POLICY IF EXISTS service_role_full_access_booking_policies ON public.booking_policies;

CREATE POLICY tenant_isolation_booking_policies
  ON public.booking_policies
  AS PERMISSIVE
  FOR ALL
  TO authenticated, anon
  USING (
    business_id = public.current_tenant_id()
    OR public.is_platform_admin()
  )
  WITH CHECK (
    business_id = public.current_tenant_id()
    OR public.is_platform_admin()
  );

CREATE POLICY service_role_full_access_booking_policies
  ON public.booking_policies
  AS PERMISSIVE
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);