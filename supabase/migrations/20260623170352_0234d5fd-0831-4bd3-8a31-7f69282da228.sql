
CREATE TABLE IF NOT EXISTS public.businesses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  subdomain TEXT UNIQUE,
  custom_domain TEXT UNIQUE,
  status TEXT NOT NULL DEFAULT 'Draft'
    CHECK (status IN ('Draft','Setup Incomplete','Payment Required','Active','Suspended','Internal Use')),
  branding JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

GRANT SELECT ON public.businesses TO anon, authenticated;
GRANT ALL ON public.businesses TO service_role;

ALTER TABLE public.businesses ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Businesses are readable by everyone" ON public.businesses;
CREATE POLICY "Businesses are readable by everyone"
  ON public.businesses FOR SELECT USING (true);

DROP POLICY IF EXISTS "Admins can manage businesses" ON public.businesses;
CREATE POLICY "Admins can manage businesses"
  ON public.businesses FOR ALL
  USING (public.has_role(auth.uid(), 'admin'::app_role))
  WITH CHECK (public.has_role(auth.uid(), 'admin'::app_role));

DROP TRIGGER IF EXISTS set_businesses_updated_at ON public.businesses;
CREATE TRIGGER set_businesses_updated_at
  BEFORE UPDATE ON public.businesses
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

INSERT INTO public.businesses (id, slug, name, subdomain, status, branding) VALUES
  ('11111111-1111-4111-8111-111111111329'::uuid, 'loft329', 'Loft329', 'loft329', 'Internal Use',
   '{"primary_color":"#2d2d2d","secondary_color":"#b87333","surface_bg":"#f5f3ee","tagline":"A members studio for creators"}'::jsonb),
  ('22222222-2222-4222-8222-222222222222'::uuid, 'ananda-yoga', 'Ananda Yoga Studio', 'ananda', 'Active',
   '{"primary_color":"#e11d74","secondary_color":"#f59e0b","surface_bg":"#fff7ed","tagline":"Breathe. Move. Glow."}'::jsonb),
  ('33333333-3333-4333-8333-333333333333'::uuid, 'delta-coworking', 'Delta Coworking', 'delta', 'Suspended',
   '{"primary_color":"#7c9eb2","secondary_color":"#c9b1d9","surface_bg":"#f2efe9","tagline":"Soft focus, shared space."}'::jsonb)
ON CONFLICT (slug) DO NOTHING;

DO $$
DECLARE
  loft_id UUID;
  tbl TEXT;
  tables TEXT[] := ARRAY[
    'profiles','spaces','bookings','members','membership_types',
    'events','event_tickets','chat_messages','event_messages',
    'notifications','billing','applications','pricing_rules',
    'app_roles','stripe_customers','stripe_orders','stripe_subscriptions'
  ];
BEGIN
  SELECT id INTO loft_id FROM public.businesses WHERE slug = 'loft329';

  FOREACH tbl IN ARRAY tables LOOP
    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name=tbl) THEN
      EXECUTE format(
        'ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS business_id UUID REFERENCES public.businesses(id) ON DELETE RESTRICT',
        tbl);
      EXECUTE format('UPDATE public.%I SET business_id = %L WHERE business_id IS NULL', tbl, loft_id);
      EXECUTE format('ALTER TABLE public.%I ALTER COLUMN business_id SET NOT NULL', tbl);
      EXECUTE format('ALTER TABLE public.%I ALTER COLUMN business_id SET DEFAULT %L', tbl, loft_id);
      EXECUTE format('CREATE INDEX IF NOT EXISTS %I ON public.%I (business_id)',
                     'idx_' || tbl || '_business_id', tbl);
    END IF;
  END LOOP;
END $$;
