
ALTER TABLE public.pricing_rules
  ADD COLUMN IF NOT EXISTS included_hours_apply boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS overage_rate numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS cleaning_fee numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS is_active boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();
