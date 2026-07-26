CREATE OR REPLACE FUNCTION public.is_platform_admin()
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path = public
AS $$
  SELECT auth.uid() IS NOT NULL
     AND EXISTS (
       SELECT 1 FROM public.app_roles
       WHERE user_id = auth.uid()
         AND role IN ('admin'::app_role, 'platform_admin'::app_role, 'super_admin'::app_role)
     );
$$;