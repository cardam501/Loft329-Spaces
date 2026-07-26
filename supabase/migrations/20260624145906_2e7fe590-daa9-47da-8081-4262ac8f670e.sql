DROP POLICY IF EXISTS "Admins can manage businesses" ON public.businesses;
CREATE POLICY "Admins can manage businesses"
ON public.businesses
FOR ALL
USING (
  has_role(auth.uid(), 'admin'::app_role)
  OR has_role(auth.uid(), 'platform_admin'::app_role)
  OR has_role(auth.uid(), 'super_admin'::app_role)
)
WITH CHECK (
  has_role(auth.uid(), 'admin'::app_role)
  OR has_role(auth.uid(), 'platform_admin'::app_role)
  OR has_role(auth.uid(), 'super_admin'::app_role)
);