
-- ================== SUBSCRIPTIONS ==================
CREATE TABLE public.subscriptions (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  business_id UUID NOT NULL UNIQUE REFERENCES public.businesses(id) ON DELETE CASCADE,
  package_id UUID REFERENCES public.platform_packages(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','past_due','renewing','canceled','suspended','trialing')),
  billing_interval TEXT NOT NULL DEFAULT 'monthly' CHECK (billing_interval IN ('monthly','annual')),
  price_amount NUMERIC(10,2) NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'USD',
  current_period_start TIMESTAMPTZ NOT NULL DEFAULT now(),
  current_period_end TIMESTAMPTZ NOT NULL DEFAULT (now() + INTERVAL '1 month'),
  next_renewal_at TIMESTAMPTZ NOT NULL DEFAULT (now() + INTERVAL '1 month'),
  cancel_at TIMESTAMPTZ,
  canceled_at TIMESTAMPTZ,
  paused_at TIMESTAMPTZ,
  trial_ends_at TIMESTAMPTZ,
  external_ref TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX subscriptions_status_idx ON public.subscriptions(status);
CREATE INDEX subscriptions_next_renewal_idx ON public.subscriptions(next_renewal_at);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.subscriptions TO authenticated;
GRANT ALL ON public.subscriptions TO service_role;

ALTER TABLE public.subscriptions ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Platform admins manage subscriptions"
  ON public.subscriptions FOR ALL TO authenticated
  USING (public.has_role(auth.uid(),'platform_admin') OR public.has_role(auth.uid(),'super_admin'))
  WITH CHECK (public.has_role(auth.uid(),'platform_admin') OR public.has_role(auth.uid(),'super_admin'));

CREATE POLICY "Business admins view own subscription"
  ON public.subscriptions FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.app_roles ar
    WHERE ar.user_id=auth.uid() AND ar.business_id=subscriptions.business_id AND ar.role='admin'));

-- ================== PAYMENT METHODS ==================
CREATE TABLE public.payment_methods (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  type TEXT NOT NULL DEFAULT 'card' CHECK (type IN ('card','ach','wire','manual')),
  brand TEXT,
  last4 TEXT,
  exp_month INT,
  exp_year INT,
  holder_name TEXT,
  is_default BOOLEAN NOT NULL DEFAULT false,
  external_ref TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX payment_methods_business_idx ON public.payment_methods(business_id);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.payment_methods TO authenticated;
GRANT ALL ON public.payment_methods TO service_role;

ALTER TABLE public.payment_methods ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Platform admins manage payment methods"
  ON public.payment_methods FOR ALL TO authenticated
  USING (public.has_role(auth.uid(),'platform_admin') OR public.has_role(auth.uid(),'super_admin'))
  WITH CHECK (public.has_role(auth.uid(),'platform_admin') OR public.has_role(auth.uid(),'super_admin'));

CREATE POLICY "Business admins view own payment methods"
  ON public.payment_methods FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.app_roles ar
    WHERE ar.user_id=auth.uid() AND ar.business_id=payment_methods.business_id AND ar.role='admin'));

-- ================== INVOICES ==================
CREATE TABLE public.invoices (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  subscription_id UUID REFERENCES public.subscriptions(id) ON DELETE SET NULL,
  invoice_number TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('draft','open','paid','failed','refunded','partially_refunded','void','uncollectible')),
  amount_due NUMERIC(10,2) NOT NULL DEFAULT 0,
  amount_paid NUMERIC(10,2) NOT NULL DEFAULT 0,
  amount_refunded NUMERIC(10,2) NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'USD',
  period_start TIMESTAMPTZ,
  period_end TIMESTAMPTZ,
  issued_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  due_at TIMESTAMPTZ,
  paid_at TIMESTAMPTZ,
  failed_at TIMESTAMPTZ,
  failure_reason TEXT,
  retry_count INT NOT NULL DEFAULT 0,
  last_retry_at TIMESTAMPTZ,
  pdf_url TEXT,
  line_items JSONB NOT NULL DEFAULT '[]'::jsonb,
  payment_method_id UUID REFERENCES public.payment_methods(id) ON DELETE SET NULL,
  external_ref TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX invoices_business_idx ON public.invoices(business_id, issued_at DESC);
CREATE INDEX invoices_status_idx ON public.invoices(status);
CREATE INDEX invoices_subscription_idx ON public.invoices(subscription_id);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.invoices TO authenticated;
GRANT ALL ON public.invoices TO service_role;

ALTER TABLE public.invoices ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Platform admins manage invoices"
  ON public.invoices FOR ALL TO authenticated
  USING (public.has_role(auth.uid(),'platform_admin') OR public.has_role(auth.uid(),'super_admin'))
  WITH CHECK (public.has_role(auth.uid(),'platform_admin') OR public.has_role(auth.uid(),'super_admin'));

CREATE POLICY "Business admins view own invoices"
  ON public.invoices FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.app_roles ar
    WHERE ar.user_id=auth.uid() AND ar.business_id=invoices.business_id AND ar.role='admin'));

-- ================== BILLING EVENTS ==================
CREATE TABLE public.billing_events (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  subscription_id UUID REFERENCES public.subscriptions(id) ON DELETE SET NULL,
  invoice_id UUID REFERENCES public.invoices(id) ON DELETE SET NULL,
  event_type TEXT NOT NULL CHECK (event_type IN (
    'subscription_created','subscription_activated','subscription_renewed','subscription_canceled',
    'subscription_paused','subscription_resumed','subscription_suspended','subscription_reinstated',
    'status_changed','payment_succeeded','payment_failed','payment_retry','refund_issued',
    'refund_partial','manual_note','plan_changed'
  )),
  amount NUMERIC(10,2),
  currency TEXT DEFAULT 'USD',
  notes TEXT,
  meta JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX billing_events_business_idx ON public.billing_events(business_id, created_at DESC);
CREATE INDEX billing_events_type_idx ON public.billing_events(event_type);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.billing_events TO authenticated;
GRANT ALL ON public.billing_events TO service_role;

ALTER TABLE public.billing_events ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Platform admins manage billing events"
  ON public.billing_events FOR ALL TO authenticated
  USING (public.has_role(auth.uid(),'platform_admin') OR public.has_role(auth.uid(),'super_admin'))
  WITH CHECK (public.has_role(auth.uid(),'platform_admin') OR public.has_role(auth.uid(),'super_admin'));

CREATE POLICY "Business admins view own billing events"
  ON public.billing_events FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.app_roles ar
    WHERE ar.user_id=auth.uid() AND ar.business_id=billing_events.business_id AND ar.role='admin'));

-- ================== TRIGGERS ==================

-- updated_at helper (create if missing)
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = public AS $$
BEGIN NEW.updated_at = now(); RETURN NEW; END; $$;

CREATE TRIGGER subscriptions_set_updated_at BEFORE UPDATE ON public.subscriptions
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER payment_methods_set_updated_at BEFORE UPDATE ON public.payment_methods
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER invoices_set_updated_at BEFORE UPDATE ON public.invoices
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Auto-create subscription when a business is inserted
CREATE OR REPLACE FUNCTION public.trg_businesses_create_subscription()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  pkg_monthly NUMERIC(10,2);
  eff_price NUMERIC(10,2);
BEGIN
  IF NEW.package_id IS NOT NULL THEN
    SELECT price_monthly INTO pkg_monthly FROM public.platform_packages WHERE id = NEW.package_id;
  END IF;
  eff_price := COALESCE(NEW.custom_price_monthly, pkg_monthly, 0);

  INSERT INTO public.subscriptions (business_id, package_id, status, billing_interval, price_amount)
  VALUES (NEW.id, NEW.package_id, 'active', 'monthly', eff_price)
  ON CONFLICT (business_id) DO NOTHING;

  RETURN NEW;
END; $$;

DROP TRIGGER IF EXISTS businesses_create_subscription ON public.businesses;
CREATE TRIGGER businesses_create_subscription
  AFTER INSERT ON public.businesses
  FOR EACH ROW EXECUTE FUNCTION public.trg_businesses_create_subscription();

-- Log subscription status changes as billing events
CREATE OR REPLACE FUNCTION public.trg_subscriptions_status_event()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  ev_type TEXT;
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO public.billing_events (business_id, subscription_id, event_type, notes, created_by)
    VALUES (NEW.business_id, NEW.id, 'subscription_created', 'Subscription initialized', auth.uid());
    RETURN NEW;
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status THEN
    ev_type := CASE NEW.status
      WHEN 'active' THEN CASE WHEN OLD.status IN ('canceled','suspended') THEN 'subscription_reinstated' ELSE 'subscription_activated' END
      WHEN 'canceled' THEN 'subscription_canceled'
      WHEN 'suspended' THEN 'subscription_suspended'
      WHEN 'renewing' THEN 'subscription_renewed'
      ELSE 'status_changed'
    END;
    INSERT INTO public.billing_events (business_id, subscription_id, event_type, notes, meta, created_by)
    VALUES (NEW.business_id, NEW.id, ev_type,
      'Status changed from ' || OLD.status || ' to ' || NEW.status,
      jsonb_build_object('from', OLD.status, 'to', NEW.status),
      auth.uid());
  END IF;

  IF NEW.paused_at IS DISTINCT FROM OLD.paused_at AND NEW.paused_at IS NOT NULL THEN
    INSERT INTO public.billing_events (business_id, subscription_id, event_type, notes, created_by)
    VALUES (NEW.business_id, NEW.id, 'subscription_paused', 'Subscription paused', auth.uid());
  END IF;

  RETURN NEW;
END; $$;

DROP TRIGGER IF EXISTS subscriptions_status_event_ins ON public.subscriptions;
CREATE TRIGGER subscriptions_status_event_ins
  AFTER INSERT ON public.subscriptions
  FOR EACH ROW EXECUTE FUNCTION public.trg_subscriptions_status_event();

DROP TRIGGER IF EXISTS subscriptions_status_event_upd ON public.subscriptions;
CREATE TRIGGER subscriptions_status_event_upd
  AFTER UPDATE ON public.subscriptions
  FOR EACH ROW EXECUTE FUNCTION public.trg_subscriptions_status_event();

-- Backfill subscriptions for existing businesses
INSERT INTO public.subscriptions (business_id, package_id, status, billing_interval, price_amount)
SELECT b.id, b.package_id, 'active', 'monthly',
       COALESCE(b.custom_price_monthly, p.price_monthly, 0)
  FROM public.businesses b
  LEFT JOIN public.platform_packages p ON p.id = b.package_id
 WHERE NOT EXISTS (SELECT 1 FROM public.subscriptions s WHERE s.business_id = b.id);
