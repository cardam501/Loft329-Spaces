
-- ============================================================
-- Phase 5 Part 5: Member pricing + Staff scheduling
-- ============================================================

-- 1. Member-tier pricing on events ---------------------------------------
ALTER TABLE public.events
  ADD COLUMN IF NOT EXISTS member_price numeric,
  ADD COLUMN IF NOT EXISTS nonmember_price numeric;

-- 2. staff_members --------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.staff_members (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role text NOT NULL DEFAULT 'staff',
  active boolean NOT NULL DEFAULT true,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (business_id, user_id)
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.staff_members TO authenticated;
GRANT ALL ON public.staff_members TO service_role;
ALTER TABLE public.staff_members ENABLE ROW LEVEL SECURITY;

CREATE POLICY "staff_members_admin_all"
  ON public.staff_members FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'admin'::app_role))
  WITH CHECK (public.has_role(auth.uid(), 'admin'::app_role));

CREATE POLICY "staff_members_self_read"
  ON public.staff_members FOR SELECT TO authenticated
  USING (user_id = auth.uid());

CREATE TRIGGER trg_staff_members_updated_at
  BEFORE UPDATE ON public.staff_members
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Helper: is this user staff?
CREATE OR REPLACE FUNCTION public.is_staff(_user_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.staff_members
    WHERE user_id = _user_id AND active = true
  );
$$;

-- 3. staff_shifts ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.staff_shifts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  space_id text REFERENCES public.spaces(id) ON DELETE SET NULL,
  start_time timestamptz NOT NULL,
  end_time timestamptz NOT NULL,
  role text NOT NULL DEFAULT 'staff',
  status text NOT NULL DEFAULT 'scheduled',
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT staff_shifts_time_valid CHECK (end_time > start_time)
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.staff_shifts TO authenticated;
GRANT ALL ON public.staff_shifts TO service_role;
ALTER TABLE public.staff_shifts ENABLE ROW LEVEL SECURITY;

CREATE POLICY "staff_shifts_admin_all"
  ON public.staff_shifts FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'admin'::app_role))
  WITH CHECK (public.has_role(auth.uid(), 'admin'::app_role));

CREATE POLICY "staff_shifts_self_read"
  ON public.staff_shifts FOR SELECT TO authenticated
  USING (user_id = auth.uid());

CREATE INDEX IF NOT EXISTS staff_shifts_user_time_idx
  ON public.staff_shifts (user_id, start_time, end_time);

CREATE TRIGGER trg_staff_shifts_updated_at
  BEFORE UPDATE ON public.staff_shifts
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 4. staff_event_assignments ---------------------------------------------
CREATE TABLE IF NOT EXISTS public.staff_event_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  event_id uuid NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role text NOT NULL DEFAULT 'host',
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (event_id, user_id, role)
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.staff_event_assignments TO authenticated;
GRANT ALL ON public.staff_event_assignments TO service_role;
ALTER TABLE public.staff_event_assignments ENABLE ROW LEVEL SECURITY;

CREATE POLICY "sea_admin_all"
  ON public.staff_event_assignments FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'admin'::app_role))
  WITH CHECK (public.has_role(auth.uid(), 'admin'::app_role));

CREATE POLICY "sea_read_self_or_host"
  ON public.staff_event_assignments FOR SELECT TO authenticated
  USING (
    user_id = auth.uid()
    OR EXISTS (
      SELECT 1 FROM public.events e
      WHERE e.id = staff_event_assignments.event_id
        AND (e.host_id = auth.uid() OR e.created_by = auth.uid())
    )
  );

CREATE INDEX IF NOT EXISTS sea_user_event_idx
  ON public.staff_event_assignments (user_id, event_id);

-- 5. Trigger: events ↔ bookings sync (so the cascade engine already blocks the space) -----
CREATE OR REPLACE FUNCTION public.sync_event_to_booking()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  bk_id uuid;
BEGIN
  IF NEW.event_status = 'cancelled' THEN
    IF NEW.booking_id IS NOT NULL THEN
      UPDATE public.bookings
         SET status = 'cancelled'::booking_status,
             cancellation_reason = COALESCE(NEW.cancellation_reason, 'Event cancelled'),
             updated_at = now()
       WHERE id = NEW.booking_id;
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.booking_id IS NULL THEN
    INSERT INTO public.bookings (
      space_id, user_id, title, description,
      start_time, end_time, attendees, is_event,
      status, payment_status, admin_override, business_id, total_amount
    ) VALUES (
      NEW.space_id, COALESCE(NEW.host_id, NEW.created_by),
      'Event: ' || NEW.title, NEW.description,
      NEW.start_time, NEW.end_time, GREATEST(NEW.capacity, 1), true,
      'confirmed'::booking_status, 'completed'::payment_status, true,
      NEW.business_id, COALESCE(NEW.space_cost, 0)
    ) RETURNING id INTO bk_id;
    NEW.booking_id := bk_id;
  ELSE
    UPDATE public.bookings
       SET space_id = NEW.space_id,
           start_time = NEW.start_time,
           end_time = NEW.end_time,
           title = 'Event: ' || NEW.title,
           updated_at = now()
     WHERE id = NEW.booking_id;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_event_to_booking ON public.events;
CREATE TRIGGER trg_sync_event_to_booking
  BEFORE INSERT OR UPDATE OF space_id, start_time, end_time, event_status, title, capacity
  ON public.events
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_to_booking();

-- 6. Trigger: events ↔ host staff assignment ------------------------------
CREATE OR REPLACE FUNCTION public.sync_event_host_assignment()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.host_id IS NOT NULL THEN
    INSERT INTO public.staff_event_assignments (business_id, event_id, user_id, role)
    VALUES (NEW.business_id, NEW.id, NEW.host_id, 'host')
    ON CONFLICT (event_id, user_id, role) DO NOTHING;
  END IF;

  -- If host changed on UPDATE, remove the old host assignment (kept if same user is also support).
  IF TG_OP = 'UPDATE'
     AND OLD.host_id IS NOT NULL
     AND OLD.host_id IS DISTINCT FROM NEW.host_id THEN
    DELETE FROM public.staff_event_assignments
     WHERE event_id = NEW.id
       AND user_id = OLD.host_id
       AND role = 'host';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_event_host_assignment ON public.events;
CREATE TRIGGER trg_sync_event_host_assignment
  AFTER INSERT OR UPDATE OF host_id ON public.events
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_host_assignment();

-- 7. Pricing resolver ----------------------------------------------------
CREATE OR REPLACE FUNCTION public.effective_event_price(_event_id uuid, _user_id uuid)
RETURNS numeric
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  e public.events%ROWTYPE;
  is_member boolean;
BEGIN
  SELECT * INTO e FROM public.events WHERE id = _event_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Event not found';
  END IF;

  is_member := _user_id IS NOT NULL AND (
    public.has_role(_user_id, 'member'::app_role)
    OR public.has_role(_user_id, 'entrepreneur'::app_role)
    OR public.has_role(_user_id, 'philanthropic'::app_role)
    OR public.has_role(_user_id, 'pianist'::app_role)
    OR public.has_role(_user_id, 'admin'::app_role)
  );

  IF e.participation = 'members_only' AND NOT is_member THEN
    RAISE EXCEPTION 'This event is open to members only';
  END IF;

  IF is_member AND e.member_price IS NOT NULL THEN
    RETURN e.member_price;
  END IF;

  IF NOT is_member AND e.nonmember_price IS NOT NULL THEN
    RETURN e.nonmember_price;
  END IF;

  RETURN COALESCE(e.ticket_price, 0);
END;
$$;

-- 8. Staff-busy lookup (used by availability engine + admin UI) ---------
CREATE OR REPLACE FUNCTION public.staff_is_busy(
  _user_id uuid, _start timestamptz, _end timestamptz, _exclude_event uuid DEFAULT NULL
)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.staff_shifts s
    WHERE s.user_id = _user_id
      AND s.status <> 'cancelled'
      AND tstzrange(s.start_time, s.end_time, '[)') && tstzrange(_start, _end, '[)')
  ) OR EXISTS (
    SELECT 1
    FROM public.staff_event_assignments sea
    JOIN public.events e ON e.id = sea.event_id
    WHERE sea.user_id = _user_id
      AND e.event_status <> 'cancelled'
      AND (_exclude_event IS NULL OR e.id <> _exclude_event)
      AND tstzrange(e.start_time, e.end_time, '[)') && tstzrange(_start, _end, '[)')
  );
$$;
