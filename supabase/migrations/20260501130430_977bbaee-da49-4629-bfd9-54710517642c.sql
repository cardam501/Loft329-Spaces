-- 1. Expand app_role enum
ALTER TYPE public.app_role ADD VALUE IF NOT EXISTS 'non_member';
ALTER TYPE public.app_role ADD VALUE IF NOT EXISTS 'philanthropic';
ALTER TYPE public.app_role ADD VALUE IF NOT EXISTS 'entrepreneur';
ALTER TYPE public.app_role ADD VALUE IF NOT EXISTS 'pianist';
