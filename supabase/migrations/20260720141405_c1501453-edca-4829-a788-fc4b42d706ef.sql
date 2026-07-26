-- Re-declare the access helper to ensure it exists in this migration's transaction
CREATE OR REPLACE FUNCTION public.current_user_can_access_business(_business_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT auth.uid() IS NOT NULL
    AND (
      public.is_platform_admin()
      OR EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.business_id = _business_id)
      OR EXISTS (SELECT 1 FROM public.members m WHERE m.user_id = auth.uid() AND m.business_id = _business_id)
      OR EXISTS (SELECT 1 FROM public.app_roles ar WHERE ar.user_id = auth.uid() AND ar.business_id = _business_id)
    );
$$;

ALTER TABLE public.booking_types ADD COLUMN IF NOT EXISTS business_id uuid REFERENCES public.businesses(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS booking_types_business_id_idx ON public.booking_types(business_id);

DROP POLICY IF EXISTS booking_types_read ON public.booking_types;
DROP POLICY IF EXISTS booking_types_admin ON public.booking_types;
DROP POLICY IF EXISTS booking_types_admin_manage ON public.booking_types;

CREATE POLICY booking_types_read ON public.booking_types
  FOR SELECT USING (
    business_id IS NULL
    OR public.current_user_can_access_business(business_id)
  );

CREATE POLICY booking_types_admin_manage ON public.booking_types
  FOR ALL
  TO authenticated
  USING (
    public.has_role(auth.uid(), 'admin'::app_role)
    AND (business_id IS NULL OR public.current_user_can_access_business(business_id))
  )
  WITH CHECK (
    public.has_role(auth.uid(), 'admin'::app_role)
    AND business_id IS NOT NULL
    AND public.current_user_can_access_business(business_id)
  );

GRANT SELECT, INSERT, UPDATE, DELETE ON public.booking_types TO authenticated;
GRANT ALL ON public.booking_types TO service_role;