
-- Packages catalog
CREATE TABLE IF NOT EXISTS public.platform_packages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  description TEXT,
  price_monthly NUMERIC(10,2) NOT NULL DEFAULT 0,
  sort_order INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
GRANT SELECT ON public.platform_packages TO authenticated;
GRANT ALL ON public.platform_packages TO service_role;
ALTER TABLE public.platform_packages ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Packages readable by authenticated" ON public.platform_packages;
CREATE POLICY "Packages readable by authenticated" ON public.platform_packages
  FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS "Admins manage packages" ON public.platform_packages;
CREATE POLICY "Admins manage packages" ON public.platform_packages
  FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'admin'::app_role))
  WITH CHECK (public.has_role(auth.uid(), 'admin'::app_role));
DROP TRIGGER IF EXISTS set_platform_packages_updated_at ON public.platform_packages;
CREATE TRIGGER set_platform_packages_updated_at BEFORE UPDATE ON public.platform_packages
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Feature catalog
CREATE TABLE IF NOT EXISTS public.platform_features (
  key TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  description TEXT,
  sort_order INT NOT NULL DEFAULT 0
);
GRANT SELECT ON public.platform_features TO anon, authenticated;
GRANT ALL ON public.platform_features TO service_role;
ALTER TABLE public.platform_features ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Features readable by all" ON public.platform_features;
CREATE POLICY "Features readable by all" ON public.platform_features
  FOR SELECT USING (true);
DROP POLICY IF EXISTS "Admins manage features" ON public.platform_features;
CREATE POLICY "Admins manage features" ON public.platform_features
  FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'admin'::app_role))
  WITH CHECK (public.has_role(auth.uid(), 'admin'::app_role));

-- Package x Feature matrix
CREATE TABLE IF NOT EXISTS public.package_features (
  package_id UUID NOT NULL REFERENCES public.platform_packages(id) ON DELETE CASCADE,
  feature_key TEXT NOT NULL REFERENCES public.platform_features(key) ON DELETE CASCADE,
  enabled BOOLEAN NOT NULL DEFAULT false,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (package_id, feature_key)
);
GRANT SELECT ON public.package_features TO authenticated;
GRANT ALL ON public.package_features TO service_role;
ALTER TABLE public.package_features ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Package features readable" ON public.package_features;
CREATE POLICY "Package features readable" ON public.package_features
  FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS "Admins manage package features" ON public.package_features;
CREATE POLICY "Admins manage package features" ON public.package_features
  FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'admin'::app_role))
  WITH CHECK (public.has_role(auth.uid(), 'admin'::app_role));

-- Extend businesses
ALTER TABLE public.businesses
  ADD COLUMN IF NOT EXISTS package_id UUID REFERENCES public.platform_packages(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS feature_overrides JSONB NOT NULL DEFAULT '{}'::jsonb;

-- Seed features
INSERT INTO public.platform_features (key, label, description, sort_order) VALUES
  ('memberships','Memberships','Member tiers, signups, status',10),
  ('bookings','Bookings','Spaces and reservations',20),
  ('events','Events','Event creation, tickets, hosting',30),
  ('chat','Chat','In-app messaging between members',40),
  ('payments','Payments','Stripe checkout, invoicing, refunds',50),
  ('notifications','Notifications','In-app and email notifications',60),
  ('staff','Staff','Team accounts and roles',70),
  ('approvals','Approvals','Booking and event approval flows',80)
ON CONFLICT (key) DO NOTHING;

-- Seed packages
INSERT INTO public.platform_packages (slug, name, description, price_monthly, sort_order) VALUES
  ('starter','Starter','Essentials to get up and running',49,10),
  ('pro','Pro','Growing teams with bookings & events',149,20),
  ('full','Full Platform','Everything on, all modules included',349,30),
  ('custom','Custom','Tailored entitlements for enterprise',0,40)
ON CONFLICT (slug) DO NOTHING;

-- Seed default tier entitlements
DO $$
DECLARE
  starter_id UUID := (SELECT id FROM public.platform_packages WHERE slug='starter');
  pro_id UUID := (SELECT id FROM public.platform_packages WHERE slug='pro');
  full_id UUID := (SELECT id FROM public.platform_packages WHERE slug='full');
  custom_id UUID := (SELECT id FROM public.platform_packages WHERE slug='custom');
  f TEXT;
BEGIN
  FOR f IN SELECT key FROM public.platform_features LOOP
    INSERT INTO public.package_features (package_id, feature_key, enabled) VALUES
      (starter_id, f, f IN ('memberships','notifications')),
      (pro_id, f, f IN ('memberships','bookings','events','notifications','payments')),
      (full_id, f, true),
      (custom_id, f, false)
    ON CONFLICT (package_id, feature_key) DO NOTHING;
  END LOOP;

  -- Default existing businesses to the "full" package
  UPDATE public.businesses SET package_id = full_id WHERE package_id IS NULL;
END $$;

-- Effective feature check
CREATE OR REPLACE FUNCTION public.business_has_feature(_business_id UUID, _feature_key TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  override JSONB;
  pkg_id UUID;
  enabled BOOLEAN;
BEGIN
  SELECT feature_overrides, package_id INTO override, pkg_id
  FROM public.businesses WHERE id = _business_id;

  IF override ? _feature_key THEN
    RETURN COALESCE((override->>_feature_key)::boolean, false);
  END IF;

  IF pkg_id IS NULL THEN
    RETURN true;
  END IF;

  SELECT pf.enabled INTO enabled
  FROM public.package_features pf
  WHERE pf.package_id = pkg_id AND pf.feature_key = _feature_key;

  RETURN COALESCE(enabled, false);
END;
$$;

GRANT EXECUTE ON FUNCTION public.business_has_feature(UUID, TEXT) TO anon, authenticated, service_role;
