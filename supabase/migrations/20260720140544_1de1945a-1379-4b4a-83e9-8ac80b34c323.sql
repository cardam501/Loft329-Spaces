
-- Scope booking_types (aka "space groups") per business
ALTER TABLE public.booking_types ADD COLUMN IF NOT EXISTS business_id uuid REFERENCES public.businesses(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS booking_types_business_id_idx ON public.booking_types(business_id);

DROP POLICY IF EXISTS booking_types_read ON public.booking_types;
DROP POLICY IF EXISTS booking_types_admin ON public.booking_types;

CREATE POLICY booking_types_read ON public.booking_types
  FOR SELECT USING (
    business_id IS NULL
    OR public.current_user_can_access_business(business_id)
  );

CREATE POLICY booking_types_admin_manage ON public.booking_types
  FOR ALL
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
