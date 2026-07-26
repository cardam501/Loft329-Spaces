-- =========================================================
-- ENUMS (create if missing)
-- =========================================================
DO $$ BEGIN
  CREATE TYPE public.application_status AS ENUM ('pending','approved','rejected','waitlisted');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.heard_about_us AS ENUM ('friend','social_media','search','event','press','other');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.payment_status AS ENUM ('pending','completed','failed','refunded');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.billing_type AS ENUM ('membership','event','booking','overage','other');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.stripe_order_status AS ENUM ('pending','completed','failed','refunded');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.stripe_subscription_status AS ENUM ('trialing','active','canceled','incomplete','incomplete_expired','past_due','unpaid','paused');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- =========================================================
-- EXTEND existing tables (add new columns, keep existing data)
-- =========================================================

-- bookings: add fields from target schema
ALTER TABLE public.bookings
  ADD COLUMN IF NOT EXISTS is_private boolean DEFAULT false,
  ADD COLUMN IF NOT EXISTS hours_consumed numeric,
  ADD COLUMN IF NOT EXISTS overage_charge numeric DEFAULT 0,
  ADD COLUMN IF NOT EXISTS within_allowed_window boolean DEFAULT true;

-- members: add stripe + auto_renewal + hours_remaining
ALTER TABLE public.members
  ADD COLUMN IF NOT EXISTS stripe_customer_id text,
  ADD COLUMN IF NOT EXISTS stripe_subscription_id text,
  ADD COLUMN IF NOT EXISTS auto_renewal boolean DEFAULT true,
  ADD COLUMN IF NOT EXISTS hours_remaining_this_month numeric DEFAULT 0;

-- membership_types: add agreement, discounts, max private hours
ALTER TABLE public.membership_types
  ADD COLUMN IF NOT EXISTS agreement_months integer DEFAULT 1,
  ADD COLUMN IF NOT EXISTS max_private_hours_per_month integer,
  ADD COLUMN IF NOT EXISTS discount_6_months numeric DEFAULT 0,
  ADD COLUMN IF NOT EXISTS discount_12_months numeric DEFAULT 0;

-- spaces: add features array + color
ALTER TABLE public.spaces
  ADD COLUMN IF NOT EXISTS features text[] DEFAULT '{}'::text[],
  ADD COLUMN IF NOT EXISTS color text;

-- notifications: add event_id + metadata + updated_at
ALTER TABLE public.notifications
  ADD COLUMN IF NOT EXISTS event_id uuid,
  ADD COLUMN IF NOT EXISTS metadata jsonb,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz DEFAULT now();

-- profiles: ensure phone/avatar_url exist (already do per schema) - no-op safe
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS avatar_url text;

-- =========================================================
-- NEW TABLES
-- =========================================================

-- applications (membership applications)
CREATE TABLE IF NOT EXISTS public.applications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL UNIQUE,
  first_name text NOT NULL,
  last_name text NOT NULL,
  phone text,
  nonprofit_affiliation text,
  legal_company_name text,
  appeal_reason text NOT NULL,
  goals_projects text,
  heard_about_us public.heard_about_us NOT NULL,
  receive_updates boolean DEFAULT true,
  additional_info text,
  status public.application_status DEFAULT 'pending',
  reviewed_at timestamptz,
  reviewed_by uuid REFERENCES auth.users(id),
  submitted_at timestamptz DEFAULT now()
);
ALTER TABLE public.applications ENABLE ROW LEVEL SECURITY;

CREATE POLICY "applications_insert_public" ON public.applications
  FOR INSERT TO anon, authenticated WITH CHECK (true);
CREATE POLICY "applications_admin_all" ON public.applications
  FOR ALL TO authenticated USING (public.has_role(auth.uid(), 'admin'));
CREATE POLICY "applications_select_own" ON public.applications
  FOR SELECT TO authenticated USING (
    email = (SELECT email FROM public.profiles WHERE id = auth.uid())
    OR public.has_role(auth.uid(), 'admin')
  );

-- events
CREATE TABLE IF NOT EXISTS public.events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL,
  description text NOT NULL,
  space_id text NOT NULL REFERENCES public.spaces(id),
  start_time timestamptz NOT NULL,
  end_time timestamptz NOT NULL,
  capacity integer NOT NULL,
  ticket_price numeric,
  is_public boolean DEFAULT true,
  created_by uuid NOT NULL REFERENCES auth.users(id),
  free_tickets integer DEFAULT 0,
  paid_tickets integer DEFAULT 0,
  revenue numeric DEFAULT 0,
  requires_approval boolean DEFAULT false,
  tags text[] DEFAULT '{}'::text[],
  tickets_sold integer DEFAULT 0,
  total_revenue numeric DEFAULT 0,
  payment_status public.payment_status DEFAULT 'completed',
  booking_type text DEFAULT 'member' CHECK (booking_type IN ('member','nonmember')),
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);
ALTER TABLE public.events ENABLE ROW LEVEL SECURITY;

CREATE POLICY "events_read_public" ON public.events
  FOR SELECT TO anon, authenticated USING (is_public = true OR public.has_role(auth.uid(), 'admin'));
CREATE POLICY "events_insert_auth" ON public.events
  FOR INSERT TO authenticated WITH CHECK (created_by = auth.uid() OR public.has_role(auth.uid(), 'admin'));
CREATE POLICY "events_update_own" ON public.events
  FOR UPDATE TO authenticated USING (created_by = auth.uid() OR public.has_role(auth.uid(), 'admin'));
CREATE POLICY "events_delete_admin" ON public.events
  FOR DELETE TO authenticated USING (public.has_role(auth.uid(), 'admin'));

-- billing
CREATE TABLE IF NOT EXISTS public.billing (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  amount numeric NOT NULL,
  type public.billing_type NOT NULL,
  status public.payment_status DEFAULT 'pending',
  description text NOT NULL,
  event_id uuid,
  booking_id uuid REFERENCES public.bookings(id),
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);
ALTER TABLE public.billing ENABLE ROW LEVEL SECURITY;

CREATE POLICY "billing_select_own" ON public.billing
  FOR SELECT TO authenticated USING (user_id = auth.uid() OR public.has_role(auth.uid(), 'admin'));
CREATE POLICY "billing_admin_all" ON public.billing
  FOR ALL TO authenticated USING (public.has_role(auth.uid(), 'admin'));

-- chat_messages
CREATE TABLE IF NOT EXISTS public.chat_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  user_name text NOT NULL DEFAULT '',
  message text NOT NULL,
  channel text NOT NULL DEFAULT 'general' CHECK (channel IN ('general','events','admin')),
  created_at timestamptz DEFAULT now()
);
ALTER TABLE public.chat_messages ENABLE ROW LEVEL SECURITY;

CREATE POLICY "chat_select_auth" ON public.chat_messages
  FOR SELECT TO authenticated USING (
    channel <> 'admin' OR public.has_role(auth.uid(), 'admin')
  );
CREATE POLICY "chat_insert_own" ON public.chat_messages
  FOR INSERT TO authenticated WITH CHECK (
    user_id = auth.uid()
    AND (channel <> 'admin' OR public.has_role(auth.uid(), 'admin'))
  );
CREATE POLICY "chat_delete_admin" ON public.chat_messages
  FOR DELETE TO authenticated USING (public.has_role(auth.uid(), 'admin'));

-- member_cap_settings
CREATE TABLE IF NOT EXISTS public.member_cap_settings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cap_limit integer NOT NULL DEFAULT 100,
  updated_at timestamptz DEFAULT now(),
  updated_by uuid REFERENCES auth.users(id)
);
ALTER TABLE public.member_cap_settings ENABLE ROW LEVEL SECURITY;

CREATE POLICY "cap_read_auth" ON public.member_cap_settings
  FOR SELECT TO authenticated USING (true);
CREATE POLICY "cap_admin_all" ON public.member_cap_settings
  FOR ALL TO authenticated USING (public.has_role(auth.uid(), 'admin'));

-- studios
CREATE TABLE IF NOT EXISTS public.studios (
  id text PRIMARY KEY,
  name text NOT NULL,
  description text,
  capacity integer NOT NULL,
  base_rate_shared numeric DEFAULT 25.00,
  base_rate_private numeric DEFAULT 50.00,
  is_available boolean DEFAULT true,
  permanently_occupied_by_membership_type text,
  created_at timestamptz DEFAULT now()
);
ALTER TABLE public.studios ENABLE ROW LEVEL SECURITY;

CREATE POLICY "studios_read" ON public.studios
  FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY "studios_admin" ON public.studios
  FOR ALL TO authenticated USING (public.has_role(auth.uid(), 'admin'));

-- studio_booking_rules
CREATE TABLE IF NOT EXISTS public.studio_booking_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  studio_id text NOT NULL REFERENCES public.studios(id) ON DELETE CASCADE,
  rule_type text NOT NULL,
  day_of_week integer,
  start_time time,
  end_time time,
  booking_type text,
  min_advance_hours integer DEFAULT 48,
  cleaning_fee_threshold_attendees integer,
  cleaning_fee_threshold_hours numeric,
  cleaning_fee_amount numeric,
  applies_to_membership_types text[],
  created_at timestamptz DEFAULT now()
);
ALTER TABLE public.studio_booking_rules ENABLE ROW LEVEL SECURITY;

CREATE POLICY "studio_rules_read" ON public.studio_booking_rules
  FOR SELECT TO authenticated USING (true);
CREATE POLICY "studio_rules_admin" ON public.studio_booking_rules
  FOR ALL TO authenticated USING (public.has_role(auth.uid(), 'admin'));

-- stripe_customers
CREATE TABLE IF NOT EXISTS public.stripe_customers (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id uuid NOT NULL UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE,
  customer_id text NOT NULL UNIQUE,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now(),
  deleted_at timestamptz
);
ALTER TABLE public.stripe_customers ENABLE ROW LEVEL SECURITY;
CREATE POLICY "stripe_cust_select_own" ON public.stripe_customers
  FOR SELECT TO authenticated USING (user_id = auth.uid() OR public.has_role(auth.uid(), 'admin'));
CREATE POLICY "stripe_cust_admin" ON public.stripe_customers
  FOR ALL TO authenticated USING (public.has_role(auth.uid(), 'admin'));

-- stripe_orders
CREATE TABLE IF NOT EXISTS public.stripe_orders (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  checkout_session_id text NOT NULL,
  payment_intent_id text NOT NULL,
  customer_id text NOT NULL,
  amount_subtotal bigint NOT NULL,
  amount_total bigint NOT NULL,
  currency text NOT NULL,
  payment_status text NOT NULL,
  status public.stripe_order_status NOT NULL DEFAULT 'pending',
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now(),
  deleted_at timestamptz
);
ALTER TABLE public.stripe_orders ENABLE ROW LEVEL SECURITY;
CREATE POLICY "stripe_orders_admin" ON public.stripe_orders
  FOR ALL TO authenticated USING (public.has_role(auth.uid(), 'admin'));
CREATE POLICY "stripe_orders_select_own" ON public.stripe_orders
  FOR SELECT TO authenticated USING (
    customer_id IN (SELECT customer_id FROM public.stripe_customers WHERE user_id = auth.uid())
  );

-- stripe_subscriptions
CREATE TABLE IF NOT EXISTS public.stripe_subscriptions (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  customer_id text NOT NULL UNIQUE,
  subscription_id text,
  price_id text,
  current_period_start bigint,
  current_period_end bigint,
  cancel_at_period_end boolean DEFAULT false,
  payment_method_brand text,
  payment_method_last4 text,
  status public.stripe_subscription_status NOT NULL,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now(),
  deleted_at timestamptz
);
ALTER TABLE public.stripe_subscriptions ENABLE ROW LEVEL SECURITY;
CREATE POLICY "stripe_subs_admin" ON public.stripe_subscriptions
  FOR ALL TO authenticated USING (public.has_role(auth.uid(), 'admin'));
CREATE POLICY "stripe_subs_select_own" ON public.stripe_subscriptions
  FOR SELECT TO authenticated USING (
    customer_id IN (SELECT customer_id FROM public.stripe_customers WHERE user_id = auth.uid())
  );

-- =========================================================
-- updated_at triggers on new tables
-- =========================================================
CREATE TRIGGER trg_events_updated BEFORE UPDATE ON public.events
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER trg_billing_updated BEFORE UPDATE ON public.billing
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER trg_stripe_cust_updated BEFORE UPDATE ON public.stripe_customers
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER trg_stripe_orders_updated BEFORE UPDATE ON public.stripe_orders
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER trg_stripe_subs_updated BEFORE UPDATE ON public.stripe_subscriptions
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();