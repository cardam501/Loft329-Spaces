ALTER TABLE public.membership_types ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT true;
UPDATE public.membership_types SET is_active = false WHERE LOWER(name) = 'admin';