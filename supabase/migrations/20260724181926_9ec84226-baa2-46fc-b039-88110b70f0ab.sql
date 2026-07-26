ALTER TABLE public.platform_features
  ADD COLUMN IF NOT EXISTS price_monthly numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS price_annual numeric NOT NULL DEFAULT 0;