CREATE OR REPLACE FUNCTION public.current_user_can_access_business(_business_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT auth.uid() IS NOT NULL
    AND (
      public.is_platform_admin()
      OR EXISTS (
        SELECT 1
        FROM public.profiles p
        WHERE p.id = auth.uid()
          AND p.business_id = _business_id
      )
      OR EXISTS (
        SELECT 1
        FROM public.members m
        WHERE m.user_id = auth.uid()
          AND m.business_id = _business_id
      )
      OR EXISTS (
        SELECT 1
        FROM public.app_roles ar
        WHERE ar.user_id = auth.uid()
          AND ar.business_id = _business_id
      )
    );
$$;

GRANT EXECUTE ON FUNCTION public.current_user_can_access_business(uuid) TO authenticated, service_role;
REVOKE EXECUTE ON FUNCTION public.current_user_can_access_business(uuid) FROM anon;

DO $$
DECLARE
  v_tbl text;
  v_tables text[] := ARRAY[
    'applications','billing','bookings','business_modules','chat_messages',
    'event_messages','event_tickets','events','members','membership_types',
    'message_threads','notifications','pricing_rules','spaces',
    'staff_event_assignments','staff_members','staff_shifts',
    'stripe_customers','stripe_orders','stripe_subscriptions','booking_policies'
  ];
BEGIN
  FOREACH v_tbl IN ARRAY v_tables LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', 'tenant_isolation_' || v_tbl, v_tbl);
    EXECUTE format($f$
      CREATE POLICY %I
        ON public.%I
        AS PERMISSIVE
        FOR ALL
        TO authenticated
        USING (
          business_id = public.current_tenant_id()
          AND public.current_user_can_access_business(business_id)
        )
        WITH CHECK (
          business_id = public.current_tenant_id()
          AND public.current_user_can_access_business(business_id)
        )
    $f$, 'tenant_isolation_' || v_tbl, v_tbl);
  END LOOP;
END $$;

DROP POLICY IF EXISTS profiles_tenant_or_self_select ON public.profiles;
CREATE POLICY profiles_tenant_or_self_select
  ON public.profiles FOR SELECT TO authenticated
  USING (
    id = auth.uid()
    OR (
      business_id = public.current_tenant_id()
      AND public.current_user_can_access_business(business_id)
    )
  );

DROP POLICY IF EXISTS app_roles_self_or_tenant_select ON public.app_roles;
CREATE POLICY app_roles_self_or_tenant_select
  ON public.app_roles FOR SELECT TO authenticated
  USING (
    user_id = auth.uid()
    OR (
      business_id = public.current_tenant_id()
      AND public.current_user_can_access_business(business_id)
    )
  );