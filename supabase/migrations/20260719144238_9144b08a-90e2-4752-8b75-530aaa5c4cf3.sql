
ALTER TABLE public.member_cap_settings ADD COLUMN IF NOT EXISTS business_id uuid REFERENCES public.businesses(id) ON DELETE CASCADE;
ALTER TABLE public.member_cap_settings ALTER COLUMN business_id SET DEFAULT public.current_tenant_id();
CREATE INDEX IF NOT EXISTS member_cap_settings_business_id_idx ON public.member_cap_settings(business_id);
