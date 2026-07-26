
-- Weekly recurring availability
CREATE TABLE public.staff_availability (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL DEFAULT COALESCE(current_tenant_id(), '11111111-1111-4111-8111-111111111329'::uuid) REFERENCES public.businesses(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  day_of_week smallint NOT NULL CHECK (day_of_week BETWEEN 0 AND 6),
  start_minute smallint NOT NULL CHECK (start_minute BETWEEN 0 AND 1440),
  end_minute smallint NOT NULL CHECK (end_minute BETWEEN 0 AND 1440),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (end_minute > start_minute)
);
CREATE INDEX staff_availability_user_idx ON public.staff_availability(business_id, user_id, day_of_week);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.staff_availability TO authenticated;
GRANT ALL ON public.staff_availability TO service_role;

ALTER TABLE public.staff_availability ENABLE ROW LEVEL SECURITY;

CREATE POLICY staff_availability_read ON public.staff_availability
  FOR SELECT TO authenticated
  USING (
    business_id = current_tenant_id()
    AND current_user_can_access_business(business_id)
    AND (user_id = auth.uid() OR public.has_role(auth.uid(), 'admin'::app_role))
  );

CREATE POLICY staff_availability_admin_manage ON public.staff_availability
  FOR ALL TO authenticated
  USING (
    business_id = current_tenant_id()
    AND current_user_can_access_business(business_id)
    AND public.has_role(auth.uid(), 'admin'::app_role)
  )
  WITH CHECK (
    business_id = current_tenant_id()
    AND current_user_can_access_business(business_id)
    AND public.has_role(auth.uid(), 'admin'::app_role)
  );

CREATE TRIGGER trg_staff_availability_updated_at BEFORE UPDATE ON public.staff_availability
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Time-off records
CREATE TABLE public.staff_time_off (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL DEFAULT COALESCE(current_tenant_id(), '11111111-1111-4111-8111-111111111329'::uuid) REFERENCES public.businesses(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  start_time timestamptz NOT NULL,
  end_time timestamptz NOT NULL,
  reason text,
  status text NOT NULL DEFAULT 'approved',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (end_time > start_time)
);
CREATE INDEX staff_time_off_user_idx ON public.staff_time_off(business_id, user_id, start_time);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.staff_time_off TO authenticated;
GRANT ALL ON public.staff_time_off TO service_role;

ALTER TABLE public.staff_time_off ENABLE ROW LEVEL SECURITY;

CREATE POLICY staff_time_off_read ON public.staff_time_off
  FOR SELECT TO authenticated
  USING (
    business_id = current_tenant_id()
    AND current_user_can_access_business(business_id)
    AND (user_id = auth.uid() OR public.has_role(auth.uid(), 'admin'::app_role))
  );

CREATE POLICY staff_time_off_admin_manage ON public.staff_time_off
  FOR ALL TO authenticated
  USING (
    business_id = current_tenant_id()
    AND current_user_can_access_business(business_id)
    AND public.has_role(auth.uid(), 'admin'::app_role)
  )
  WITH CHECK (
    business_id = current_tenant_id()
    AND current_user_can_access_business(business_id)
    AND public.has_role(auth.uid(), 'admin'::app_role)
  );

CREATE TRIGGER trg_staff_time_off_updated_at BEFORE UPDATE ON public.staff_time_off
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
