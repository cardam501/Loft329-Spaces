
ALTER TABLE public.platform_packages
  ADD COLUMN IF NOT EXISTS price_annual numeric(10,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS is_active boolean NOT NULL DEFAULT true;

INSERT INTO public.platform_features (key, label, description, sort_order)
VALUES ('analytics', 'Analytics', 'Reporting & insights dashboards', 80)
ON CONFLICT (key) DO NOTHING;

ALTER TABLE public.businesses
  ADD COLUMN IF NOT EXISTS custom_price_monthly numeric(10,2),
  ADD COLUMN IF NOT EXISTS custom_price_annual numeric(10,2),
  ADD COLUMN IF NOT EXISTS custom_notes text,
  ADD COLUMN IF NOT EXISTS agreement_status text NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS agreement_accepted_at timestamptz,
  ADD COLUMN IF NOT EXISTS agreement_updated_at timestamptz NOT NULL DEFAULT now();

DO $$ BEGIN
  ALTER TABLE public.businesses
    ADD CONSTRAINT businesses_agreement_status_check
    CHECK (agreement_status IN ('pending','accepted'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
