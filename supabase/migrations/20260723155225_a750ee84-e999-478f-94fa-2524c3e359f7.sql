
CREATE TABLE public.pricing_history (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  package_id UUID REFERENCES public.platform_packages(id) ON DELETE SET NULL,
  package_name_snapshot TEXT,
  package_price_monthly NUMERIC(10,2),
  package_price_annual NUMERIC(10,2),
  custom_price_monthly NUMERIC(10,2),
  custom_price_annual NUMERIC(10,2),
  effective_price_monthly NUMERIC(10,2),
  effective_price_annual NUMERIC(10,2),
  change_type TEXT NOT NULL CHECK (change_type IN ('package_assigned','package_changed','package_price_updated','custom_override','override_cleared','agreement_update','initial')),
  source TEXT NOT NULL CHECK (source IN ('package_default','custom_override','mixed')),
  notes TEXT,
  changed_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  effective_from TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX pricing_history_business_id_idx ON public.pricing_history(business_id, effective_from DESC);
CREATE INDEX pricing_history_package_id_idx ON public.pricing_history(package_id);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.pricing_history TO authenticated;
GRANT ALL ON public.pricing_history TO service_role;

ALTER TABLE public.pricing_history ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Platform admins manage pricing history"
  ON public.pricing_history
  FOR ALL
  TO authenticated
  USING (public.has_role(auth.uid(), 'platform_admin') OR public.has_role(auth.uid(), 'super_admin'))
  WITH CHECK (public.has_role(auth.uid(), 'platform_admin') OR public.has_role(auth.uid(), 'super_admin'));

CREATE POLICY "Business admins view own pricing history"
  ON public.pricing_history
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.app_roles ar
      WHERE ar.user_id = auth.uid()
        AND ar.business_id = pricing_history.business_id
        AND ar.role = 'admin'
    )
  );

CREATE OR REPLACE FUNCTION public.record_business_pricing_snapshot(
  _business public.businesses,
  _change_type TEXT,
  _notes TEXT DEFAULT NULL,
  _effective_from TIMESTAMPTZ DEFAULT now()
) RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  pkg_name TEXT;
  pkg_monthly NUMERIC(10,2);
  pkg_annual NUMERIC(10,2);
  eff_monthly NUMERIC(10,2);
  eff_annual NUMERIC(10,2);
  src TEXT;
BEGIN
  IF _business.package_id IS NOT NULL THEN
    SELECT name, price_monthly, price_annual
      INTO pkg_name, pkg_monthly, pkg_annual
      FROM public.platform_packages
      WHERE id = _business.package_id;
  END IF;

  eff_monthly := COALESCE(_business.custom_price_monthly, pkg_monthly);
  eff_annual := COALESCE(_business.custom_price_annual, pkg_annual);

  IF _business.custom_price_monthly IS NOT NULL AND _business.custom_price_annual IS NOT NULL THEN
    src := 'custom_override';
  ELSIF _business.custom_price_monthly IS NULL AND _business.custom_price_annual IS NULL THEN
    src := 'package_default';
  ELSE
    src := 'mixed';
  END IF;

  INSERT INTO public.pricing_history (
    business_id, package_id, package_name_snapshot,
    package_price_monthly, package_price_annual,
    custom_price_monthly, custom_price_annual,
    effective_price_monthly, effective_price_annual,
    change_type, source, notes, changed_by, effective_from
  ) VALUES (
    _business.id, _business.package_id, pkg_name,
    pkg_monthly, pkg_annual,
    _business.custom_price_monthly, _business.custom_price_annual,
    eff_monthly, eff_annual,
    _change_type, src, _notes, auth.uid(), _effective_from
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.trg_businesses_pricing_history()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  change_kind TEXT;
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM public.record_business_pricing_snapshot(NEW, 'initial', 'Business created');
    RETURN NEW;
  END IF;

  IF NEW.package_id IS DISTINCT FROM OLD.package_id THEN
    change_kind := CASE WHEN OLD.package_id IS NULL THEN 'package_assigned' ELSE 'package_changed' END;
    PERFORM public.record_business_pricing_snapshot(NEW, change_kind, NULL);
    RETURN NEW;
  END IF;

  IF NEW.custom_price_monthly IS DISTINCT FROM OLD.custom_price_monthly
     OR NEW.custom_price_annual IS DISTINCT FROM OLD.custom_price_annual THEN
    IF NEW.custom_price_monthly IS NULL AND NEW.custom_price_annual IS NULL THEN
      change_kind := 'override_cleared';
    ELSE
      change_kind := 'custom_override';
    END IF;
    PERFORM public.record_business_pricing_snapshot(NEW, change_kind, NEW.custom_notes);
    RETURN NEW;
  END IF;

  IF NEW.agreement_status IS DISTINCT FROM OLD.agreement_status THEN
    PERFORM public.record_business_pricing_snapshot(
      NEW,
      'agreement_update',
      'Agreement status: ' || NEW.agreement_status
    );
    RETURN NEW;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS businesses_pricing_history_ins ON public.businesses;
CREATE TRIGGER businesses_pricing_history_ins
  AFTER INSERT ON public.businesses
  FOR EACH ROW EXECUTE FUNCTION public.trg_businesses_pricing_history();

DROP TRIGGER IF EXISTS businesses_pricing_history_upd ON public.businesses;
CREATE TRIGGER businesses_pricing_history_upd
  AFTER UPDATE OF package_id, custom_price_monthly, custom_price_annual, agreement_status ON public.businesses
  FOR EACH ROW EXECUTE FUNCTION public.trg_businesses_pricing_history();

CREATE OR REPLACE FUNCTION public.trg_platform_packages_price_history()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  biz public.businesses;
BEGIN
  IF NEW.price_monthly IS DISTINCT FROM OLD.price_monthly
     OR NEW.price_annual IS DISTINCT FROM OLD.price_annual THEN
    FOR biz IN SELECT * FROM public.businesses WHERE package_id = NEW.id LOOP
      PERFORM public.record_business_pricing_snapshot(
        biz,
        'package_price_updated',
        'Package "' || NEW.name || '" pricing updated'
      );
    END LOOP;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS platform_packages_price_history ON public.platform_packages;
CREATE TRIGGER platform_packages_price_history
  AFTER UPDATE OF price_monthly, price_annual ON public.platform_packages
  FOR EACH ROW EXECUTE FUNCTION public.trg_platform_packages_price_history();

INSERT INTO public.pricing_history (
  business_id, package_id, package_name_snapshot,
  package_price_monthly, package_price_annual,
  custom_price_monthly, custom_price_annual,
  effective_price_monthly, effective_price_annual,
  change_type, source, notes, effective_from, created_at
)
SELECT
  b.id, b.package_id, p.name,
  p.price_monthly, p.price_annual,
  b.custom_price_monthly, b.custom_price_annual,
  COALESCE(b.custom_price_monthly, p.price_monthly),
  COALESCE(b.custom_price_annual, p.price_annual),
  'initial',
  CASE
    WHEN b.custom_price_monthly IS NOT NULL AND b.custom_price_annual IS NOT NULL THEN 'custom_override'
    WHEN b.custom_price_monthly IS NULL AND b.custom_price_annual IS NULL THEN 'package_default'
    ELSE 'mixed'
  END,
  'Backfilled from current state',
  b.created_at, now()
FROM public.businesses b
LEFT JOIN public.platform_packages p ON p.id = b.package_id
WHERE NOT EXISTS (SELECT 1 FROM public.pricing_history ph WHERE ph.business_id = b.id);
