
-- Ensure module pricing columns exist (idempotent, in case any env is out of sync)
ALTER TABLE public.platform_features
  ADD COLUMN IF NOT EXISTS price_monthly numeric(10,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS price_annual  numeric(10,2) NOT NULL DEFAULT 0;

-- Add Calendar as a standalone module in the platform feature catalog.
INSERT INTO public.platform_features (key, label, description, sort_order, price_monthly, price_annual)
VALUES ('calendar', 'Calendar', 'Unified availability & scheduling calendar (auto-enabled when Bookings, Events, or Staff is on)', 25, 0, 0)
ON CONFLICT (key) DO NOTHING;

-- Ensure Staff / Employees appears with a friendlier label
UPDATE public.platform_features
   SET label = 'Staff / Employees',
       description = COALESCE(description, 'Employee rosters, availability, shift schedules & event assignments')
 WHERE key = 'staff';
