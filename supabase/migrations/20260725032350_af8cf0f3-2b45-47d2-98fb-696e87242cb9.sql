
-- Permission level enum
DO $$ BEGIN
  CREATE TYPE public.custom_permission_level AS ENUM ('none','view','manage');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Custom roles table
CREATE TABLE IF NOT EXISTS public.custom_roles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT,
  permissions JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (business_id, name)
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.custom_roles TO authenticated;
GRANT ALL ON public.custom_roles TO service_role;
ALTER TABLE public.custom_roles ENABLE ROW LEVEL SECURITY;

CREATE POLICY "custom_roles_select_business_members"
  ON public.custom_roles FOR SELECT TO authenticated
  USING (public.current_user_can_access_business(business_id));

CREATE POLICY "custom_roles_admin_write"
  ON public.custom_roles FOR ALL TO authenticated
  USING (
    public.is_platform_admin()
    OR (business_id = public.current_tenant_id() AND public.has_role(auth.uid(), 'admin'::app_role))
  )
  WITH CHECK (
    public.is_platform_admin()
    OR (business_id = public.current_tenant_id() AND public.has_role(auth.uid(), 'admin'::app_role))
  );

CREATE POLICY "custom_roles_service_role"
  ON public.custom_roles FOR ALL TO service_role
  USING (true) WITH CHECK (true);

CREATE TRIGGER trg_custom_roles_updated_at
  BEFORE UPDATE ON public.custom_roles
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Assignments: one custom role per (user, business)
CREATE TABLE IF NOT EXISTS public.user_custom_roles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  custom_role_id UUID NOT NULL REFERENCES public.custom_roles(id) ON DELETE CASCADE,
  assigned_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, business_id)
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.user_custom_roles TO authenticated;
GRANT ALL ON public.user_custom_roles TO service_role;
ALTER TABLE public.user_custom_roles ENABLE ROW LEVEL SECURITY;

CREATE POLICY "user_custom_roles_self_or_admin_select"
  ON public.user_custom_roles FOR SELECT TO authenticated
  USING (
    user_id = auth.uid()
    OR public.is_platform_admin()
    OR (business_id = public.current_tenant_id() AND public.has_role(auth.uid(), 'admin'::app_role))
  );

CREATE POLICY "user_custom_roles_admin_write"
  ON public.user_custom_roles FOR ALL TO authenticated
  USING (
    public.is_platform_admin()
    OR (business_id = public.current_tenant_id() AND public.has_role(auth.uid(), 'admin'::app_role))
  )
  WITH CHECK (
    public.is_platform_admin()
    OR (business_id = public.current_tenant_id() AND public.has_role(auth.uid(), 'admin'::app_role))
  );

CREATE POLICY "user_custom_roles_service_role"
  ON public.user_custom_roles FOR ALL TO service_role
  USING (true) WITH CHECK (true);

CREATE TRIGGER trg_user_custom_roles_updated_at
  BEFORE UPDATE ON public.user_custom_roles
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- has_custom_permission(user, business, module, min_level): true when
--   user is admin/platform admin, OR their custom role grants >= min_level.
CREATE OR REPLACE FUNCTION public.has_custom_permission(
  _user_id UUID,
  _business_id UUID,
  _module TEXT,
  _min_level TEXT DEFAULT 'view'
) RETURNS BOOLEAN
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  lvl TEXT;
BEGIN
  IF _user_id IS NULL OR _business_id IS NULL THEN RETURN FALSE; END IF;
  IF public.is_platform_admin() THEN RETURN TRUE; END IF;
  IF public.has_role(_user_id, 'admin'::app_role) THEN RETURN TRUE; END IF;

  SELECT COALESCE(cr.permissions->>_module, 'none') INTO lvl
    FROM public.user_custom_roles ucr
    JOIN public.custom_roles cr ON cr.id = ucr.custom_role_id
   WHERE ucr.user_id = _user_id
     AND ucr.business_id = _business_id
   LIMIT 1;

  IF lvl IS NULL THEN RETURN FALSE; END IF;

  RETURN CASE _min_level
    WHEN 'view'   THEN lvl IN ('view','manage')
    WHEN 'manage' THEN lvl = 'manage'
    ELSE FALSE
  END;
END $$;

GRANT EXECUTE ON FUNCTION public.has_custom_permission(UUID, UUID, TEXT, TEXT) TO authenticated, service_role;
