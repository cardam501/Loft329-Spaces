
-- =========================================================================
-- 1. Session-aware tenant resolver
-- =========================================================================
CREATE OR REPLACE FUNCTION public.current_tenant_id()
RETURNS uuid
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_setting text;
  v_header  text;
  v_headers json;
BEGIN
  -- 1) Explicit session setting (set via SET LOCAL app.current_tenant_id = '...')
  BEGIN
    v_setting := current_setting('app.current_tenant_id', true);
  EXCEPTION WHEN OTHERS THEN
    v_setting := NULL;
  END;
  IF v_setting IS NOT NULL AND v_setting <> '' THEN
    BEGIN
      RETURN v_setting::uuid;
    EXCEPTION WHEN OTHERS THEN
      RETURN (SELECT id FROM public.businesses WHERE slug = v_setting LIMIT 1);
    END;
  END IF;

  -- 2) Fallback to x-tenant-id request header (existing client wiring)
  BEGIN
    v_headers := current_setting('request.headers', true)::json;
  EXCEPTION WHEN OTHERS THEN
    RETURN NULL;
  END;
  IF v_headers IS NULL THEN RETURN NULL; END IF;

  v_header := v_headers->>'x-tenant-id';
  IF v_header IS NULL OR v_header = '' THEN RETURN NULL; END IF;

  BEGIN
    RETURN v_header::uuid;
  EXCEPTION WHEN OTHERS THEN
    RETURN (SELECT id FROM public.businesses WHERE slug = v_header LIMIT 1);
  END;
END;
$$;

-- =========================================================================
-- 2. Platform-admin helper
-- =========================================================================
CREATE OR REPLACE FUNCTION public.is_platform_admin()
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path = public
AS $$
  SELECT auth.uid() IS NOT NULL
     AND EXISTS (
       SELECT 1 FROM public.app_roles
       WHERE user_id = auth.uid() AND role = 'admin'::app_role
     );
$$;

GRANT EXECUTE ON FUNCTION public.current_tenant_id() TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_platform_admin() TO anon, authenticated, service_role;

-- =========================================================================
-- 3. Backfill NULL business_id rows to Loft329
-- =========================================================================
DO $$
DECLARE
  v_loft uuid := '11111111-1111-4111-8111-111111111329';
  v_tbl text;
  v_tables text[] := ARRAY[
    'applications','billing','bookings','business_modules','chat_messages',
    'event_messages','event_tickets','events','members','membership_types',
    'message_threads','notifications','pricing_rules','spaces',
    'staff_event_assignments','staff_members','staff_shifts',
    'stripe_customers','stripe_orders','stripe_subscriptions',
    'app_roles','profiles'
  ];
BEGIN
  FOREACH v_tbl IN ARRAY v_tables LOOP
    EXECUTE format(
      'UPDATE public.%I SET business_id = %L WHERE business_id IS NULL',
      v_tbl, v_loft
    );
  END LOOP;
END $$;

-- =========================================================================
-- 4. Tenant-isolation RLS on every tenant-scoped table
-- =========================================================================
DO $$
DECLARE
  v_tbl text;
  v_pol record;
  v_tables text[] := ARRAY[
    'applications','billing','bookings','business_modules','chat_messages',
    'event_messages','event_tickets','events','members','membership_types',
    'message_threads','notifications','pricing_rules','spaces',
    'staff_event_assignments','staff_members','staff_shifts',
    'stripe_customers','stripe_orders','stripe_subscriptions'
  ];
BEGIN
  FOREACH v_tbl IN ARRAY v_tables LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', v_tbl);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', v_tbl);

    -- Drop any policy currently attached so we install a single canonical one
    FOR v_pol IN
      SELECT policyname FROM pg_policies
      WHERE schemaname = 'public' AND tablename = v_tbl
    LOOP
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', v_pol.policyname, v_tbl);
    END LOOP;

    -- Canonical tenant policy
    EXECUTE format($f$
      CREATE POLICY "tenant_isolation_%1$s"
        ON public.%1$I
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
        )
    $f$, v_tbl);

    -- Service role bypass (edge functions / admin maintenance)
    EXECUTE format($f$
      CREATE POLICY "service_role_full_access_%1$s"
        ON public.%1$I
        AS PERMISSIVE
        FOR ALL
        TO service_role
        USING (true) WITH CHECK (true)
    $f$, v_tbl);
  END LOOP;
END $$;

-- =========================================================================
-- 5. Special-case tables: keep tenant scope AND preserve self-access
--    (profiles + app_roles must remain readable/editable by the owning user
--     even before the tenant header is set on the very first request.)
-- =========================================================================

-- profiles
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
DO $$
DECLARE v_pol record;
BEGIN
  FOR v_pol IN SELECT policyname FROM pg_policies
               WHERE schemaname='public' AND tablename='profiles'
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.profiles', v_pol.policyname);
  END LOOP;
END $$;

CREATE POLICY "profiles_tenant_or_self_select"
  ON public.profiles FOR SELECT TO authenticated, anon
  USING (
    id = auth.uid()
    OR business_id = public.current_tenant_id()
    OR public.is_platform_admin()
  );

CREATE POLICY "profiles_self_or_admin_update"
  ON public.profiles FOR UPDATE TO authenticated
  USING (id = auth.uid() OR public.is_platform_admin())
  WITH CHECK (id = auth.uid() OR public.is_platform_admin());

CREATE POLICY "profiles_self_insert"
  ON public.profiles FOR INSERT TO authenticated
  WITH CHECK (id = auth.uid() OR public.is_platform_admin());

CREATE POLICY "profiles_admin_delete"
  ON public.profiles FOR DELETE TO authenticated
  USING (public.is_platform_admin());

CREATE POLICY "profiles_service_role"
  ON public.profiles FOR ALL TO service_role
  USING (true) WITH CHECK (true);

-- app_roles
ALTER TABLE public.app_roles ENABLE ROW LEVEL SECURITY;
DO $$
DECLARE v_pol record;
BEGIN
  FOR v_pol IN SELECT policyname FROM pg_policies
               WHERE schemaname='public' AND tablename='app_roles'
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.app_roles', v_pol.policyname);
  END LOOP;
END $$;

CREATE POLICY "app_roles_self_or_tenant_select"
  ON public.app_roles FOR SELECT TO authenticated
  USING (
    user_id = auth.uid()
    OR business_id = public.current_tenant_id()
    OR public.is_platform_admin()
  );

CREATE POLICY "app_roles_admin_write"
  ON public.app_roles FOR ALL TO authenticated
  USING (public.is_platform_admin())
  WITH CHECK (public.is_platform_admin());

CREATE POLICY "app_roles_service_role"
  ON public.app_roles FOR ALL TO service_role
  USING (true) WITH CHECK (true);
