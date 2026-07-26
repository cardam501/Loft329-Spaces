-- Phase 4: Events system

-- Extend events table
ALTER TABLE public.events
  ADD COLUMN IF NOT EXISTS host_id uuid,
  ADD COLUMN IF NOT EXISTS tickets_total integer,
  ADD COLUMN IF NOT EXISTS tickets_free_total integer DEFAULT 0,
  ADD COLUMN IF NOT EXISTS event_status text NOT NULL DEFAULT 'published',
  ADD COLUMN IF NOT EXISTS host_payout_amount numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS cancelled_at timestamptz,
  ADD COLUMN IF NOT EXISTS cancellation_reason text;

-- Backfill host_id from created_by
UPDATE public.events SET host_id = created_by WHERE host_id IS NULL;
UPDATE public.events SET tickets_total = capacity WHERE tickets_total IS NULL;

-- event_tickets: one row per ticket purchase/claim
CREATE TABLE IF NOT EXISTS public.event_tickets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  ticket_type text NOT NULL DEFAULT 'free', -- 'free' | 'paid'
  status text NOT NULL DEFAULT 'pending',   -- 'pending' | 'confirmed' | 'refunded' | 'cancelled' | 'checked_in'
  amount_paid numeric NOT NULL DEFAULT 0,
  stripe_session_id text,
  stripe_payment_intent_id text,
  purchased_at timestamptz NOT NULL DEFAULT now(),
  confirmed_at timestamptz,
  checked_in_at timestamptz,
  refunded_at timestamptz,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_event_tickets_event ON public.event_tickets(event_id);
CREATE INDEX IF NOT EXISTS idx_event_tickets_user ON public.event_tickets(user_id);

ALTER TABLE public.event_tickets ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS event_tickets_select ON public.event_tickets;
CREATE POLICY event_tickets_select ON public.event_tickets FOR SELECT TO authenticated
USING (
  user_id = auth.uid()
  OR has_role(auth.uid(),'admin'::app_role)
  OR EXISTS(SELECT 1 FROM public.events e WHERE e.id = event_id AND e.host_id = auth.uid())
);

DROP POLICY IF EXISTS event_tickets_insert ON public.event_tickets;
CREATE POLICY event_tickets_insert ON public.event_tickets FOR INSERT TO authenticated
WITH CHECK (user_id = auth.uid() OR has_role(auth.uid(),'admin'::app_role));

DROP POLICY IF EXISTS event_tickets_update ON public.event_tickets;
CREATE POLICY event_tickets_update ON public.event_tickets FOR UPDATE TO authenticated
USING (
  has_role(auth.uid(),'admin'::app_role)
  OR EXISTS(SELECT 1 FROM public.events e WHERE e.id = event_id AND e.host_id = auth.uid())
);

DROP POLICY IF EXISTS event_tickets_delete ON public.event_tickets;
CREATE POLICY event_tickets_delete ON public.event_tickets FOR DELETE TO authenticated
USING (has_role(auth.uid(),'admin'::app_role));

-- event_messages: host announcements / updates
CREATE TABLE IF NOT EXISTS public.event_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  author_id uuid NOT NULL,
  body text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_event_messages_event ON public.event_messages(event_id);

ALTER TABLE public.event_messages ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS event_messages_select ON public.event_messages;
CREATE POLICY event_messages_select ON public.event_messages FOR SELECT TO authenticated
USING (
  has_role(auth.uid(),'admin'::app_role)
  OR EXISTS(SELECT 1 FROM public.events e WHERE e.id = event_id AND (e.host_id = auth.uid() OR e.is_public = true))
  OR EXISTS(SELECT 1 FROM public.event_tickets t WHERE t.event_id = event_messages.event_id AND t.user_id = auth.uid())
);

DROP POLICY IF EXISTS event_messages_insert ON public.event_messages;
CREATE POLICY event_messages_insert ON public.event_messages FOR INSERT TO authenticated
WITH CHECK (
  author_id = auth.uid() AND (
    has_role(auth.uid(),'admin'::app_role)
    OR EXISTS(SELECT 1 FROM public.events e WHERE e.id = event_id AND e.host_id = auth.uid())
  )
);

DROP POLICY IF EXISTS event_messages_delete ON public.event_messages;
CREATE POLICY event_messages_delete ON public.event_messages FOR DELETE TO authenticated
USING (
  has_role(auth.uid(),'admin'::app_role)
  OR author_id = auth.uid()
);

-- event_host_permissions: explicit grants (e.g. entrepreneur add-on, admin override)
CREATE TABLE IF NOT EXISTS public.event_host_permissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL UNIQUE,
  granted_by uuid,
  source text NOT NULL DEFAULT 'admin',  -- 'admin' | 'addon' | 'role'
  active boolean NOT NULL DEFAULT true,
  expires_at timestamptz,
  stripe_subscription_id text,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.event_host_permissions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ehp_select ON public.event_host_permissions;
CREATE POLICY ehp_select ON public.event_host_permissions FOR SELECT TO authenticated
USING (user_id = auth.uid() OR has_role(auth.uid(),'admin'::app_role));

DROP POLICY IF EXISTS ehp_admin_all ON public.event_host_permissions;
CREATE POLICY ehp_admin_all ON public.event_host_permissions FOR ALL TO authenticated
USING (has_role(auth.uid(),'admin'::app_role))
WITH CHECK (has_role(auth.uid(),'admin'::app_role));

-- can_host_event(): admin OR philanthropic OR active host permission
CREATE OR REPLACE FUNCTION public.can_host_event(_user_id uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF _user_id IS NULL THEN RETURN false; END IF;
  IF has_role(_user_id,'admin'::app_role) THEN RETURN true; END IF;
  IF has_role(_user_id,'philanthropic'::app_role) THEN RETURN true; END IF;
  RETURN EXISTS (
    SELECT 1 FROM public.event_host_permissions
    WHERE user_id = _user_id AND active = true
      AND (expires_at IS NULL OR expires_at > now())
  );
END;
$$;

-- Trigger: on event insert/update, enforce host can host
CREATE OR REPLACE FUNCTION public.enforce_event_host()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.host_id IS NULL THEN
    NEW.host_id := NEW.created_by;
  END IF;
  IF has_role(auth.uid(),'admin'::app_role) THEN
    RETURN NEW;
  END IF;
  IF NOT public.can_host_event(NEW.host_id) THEN
    RAISE EXCEPTION 'User is not permitted to host events';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_event_host ON public.events;
CREATE TRIGGER trg_enforce_event_host
BEFORE INSERT OR UPDATE OF host_id ON public.events
FOR EACH ROW EXECUTE FUNCTION public.enforce_event_host();

-- Trigger: maintain tickets_sold counter on confirmed/refunded ticket changes
CREATE OR REPLACE FUNCTION public.sync_event_ticket_counts()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  evt_id uuid;
  total_confirmed int;
  total_revenue numeric;
  total_paid int;
  total_free int;
BEGIN
  evt_id := COALESCE(NEW.event_id, OLD.event_id);

  SELECT
    COUNT(*) FILTER (WHERE status IN ('confirmed','checked_in')),
    COALESCE(SUM(amount_paid) FILTER (WHERE status IN ('confirmed','checked_in')),0),
    COUNT(*) FILTER (WHERE status IN ('confirmed','checked_in') AND ticket_type='paid'),
    COUNT(*) FILTER (WHERE status IN ('confirmed','checked_in') AND ticket_type='free')
  INTO total_confirmed, total_revenue, total_paid, total_free
  FROM public.event_tickets
  WHERE event_id = evt_id;

  UPDATE public.events
  SET
    tickets_sold = total_confirmed,
    paid_tickets = total_paid,
    free_tickets = total_free,
    total_revenue = total_revenue,
    revenue = total_revenue,
    updated_at = now()
  WHERE id = evt_id;

  RETURN COALESCE(NEW, OLD);
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_event_ticket_counts ON public.event_tickets;
CREATE TRIGGER trg_sync_event_ticket_counts
AFTER INSERT OR UPDATE OR DELETE ON public.event_tickets
FOR EACH ROW EXECUTE FUNCTION public.sync_event_ticket_counts();

-- Trigger: prevent overselling on confirmed insert/update
CREATE OR REPLACE FUNCTION public.enforce_event_capacity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  cap int;
  current_confirmed int;
  evt_status text;
BEGIN
  IF NEW.status NOT IN ('confirmed','pending','checked_in') THEN
    RETURN NEW;
  END IF;

  SELECT COALESCE(tickets_total, capacity, 0), event_status
    INTO cap, evt_status
  FROM public.events WHERE id = NEW.event_id;

  IF evt_status = 'cancelled' THEN
    RAISE EXCEPTION 'Event is cancelled';
  END IF;

  SELECT COUNT(*) INTO current_confirmed
  FROM public.event_tickets
  WHERE event_id = NEW.event_id
    AND status IN ('confirmed','pending','checked_in')
    AND id <> COALESCE(NEW.id,'00000000-0000-0000-0000-000000000000'::uuid);

  IF cap > 0 AND current_confirmed + 1 > cap THEN
    RAISE EXCEPTION 'Event is sold out';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_event_capacity ON public.event_tickets;
CREATE TRIGGER trg_enforce_event_capacity
BEFORE INSERT OR UPDATE OF status ON public.event_tickets
FOR EACH ROW EXECUTE FUNCTION public.enforce_event_capacity();

-- updated_at triggers
DROP TRIGGER IF EXISTS trg_event_tickets_updated_at ON public.event_tickets;
CREATE TRIGGER trg_event_tickets_updated_at BEFORE UPDATE ON public.event_tickets
FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_ehp_updated_at ON public.event_host_permissions;
CREATE TRIGGER trg_ehp_updated_at BEFORE UPDATE ON public.event_host_permissions
FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Booking policy entries for hosting add-on price (admin-configurable)
INSERT INTO public.booking_policies (key, value, description)
VALUES ('event_host_addon', '{"enabled": true, "price_id": "event_host_addon_monthly", "amount": 25, "interval": "month"}'::jsonb, 'Entrepreneur event-hosting add-on configuration')
ON CONFLICT (key) DO NOTHING;