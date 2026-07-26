
-- ===== Bookings triggers =====
DROP TRIGGER IF EXISTS trg_bookings_validate ON public.bookings;
CREATE TRIGGER trg_bookings_validate
BEFORE INSERT OR UPDATE ON public.bookings
FOR EACH ROW EXECUTE FUNCTION public.validate_booking();

DROP TRIGGER IF EXISTS trg_bookings_role ON public.bookings;
CREATE TRIGGER trg_bookings_role
BEFORE INSERT OR UPDATE ON public.bookings
FOR EACH ROW EXECUTE FUNCTION public.enforce_booking_role();

DROP TRIGGER IF EXISTS trg_bookings_type_role ON public.bookings;
CREATE TRIGGER trg_bookings_type_role
BEFORE INSERT OR UPDATE ON public.bookings
FOR EACH ROW EXECUTE FUNCTION public.enforce_booking_type_role();

DROP TRIGGER IF EXISTS trg_bookings_hours ON public.bookings;
CREATE TRIGGER trg_bookings_hours
BEFORE INSERT OR UPDATE OF status ON public.bookings
FOR EACH ROW EXECUTE FUNCTION public.apply_booking_hours();

-- ===== Members triggers =====
DROP TRIGGER IF EXISTS trg_members_cap ON public.members;
CREATE TRIGGER trg_members_cap
BEFORE INSERT OR UPDATE ON public.members
FOR EACH ROW EXECUTE FUNCTION public.enforce_member_cap();

DROP TRIGGER IF EXISTS trg_members_pianist ON public.members;
CREATE TRIGGER trg_members_pianist
BEFORE INSERT OR UPDATE ON public.members
FOR EACH ROW EXECUTE FUNCTION public.enforce_single_active_pianist();

DROP TRIGGER IF EXISTS trg_members_sync_role ON public.members;
CREATE TRIGGER trg_members_sync_role
AFTER INSERT OR UPDATE OF membership_type_id ON public.members
FOR EACH ROW EXECUTE FUNCTION public.sync_member_role();

-- ===== Events triggers =====
DROP TRIGGER IF EXISTS trg_events_host ON public.events;
CREATE TRIGGER trg_events_host
BEFORE INSERT OR UPDATE ON public.events
FOR EACH ROW EXECUTE FUNCTION public.enforce_event_host();

-- ===== Event tickets triggers =====
DROP TRIGGER IF EXISTS trg_tickets_capacity ON public.event_tickets;
CREATE TRIGGER trg_tickets_capacity
BEFORE INSERT OR UPDATE ON public.event_tickets
FOR EACH ROW EXECUTE FUNCTION public.enforce_event_capacity();

DROP TRIGGER IF EXISTS trg_tickets_sync ON public.event_tickets;
CREATE TRIGGER trg_tickets_sync
AFTER INSERT OR UPDATE OR DELETE ON public.event_tickets
FOR EACH ROW EXECUTE FUNCTION public.sync_event_ticket_counts();

-- ===== Pre-flight hour check function =====
CREATE OR REPLACE FUNCTION public.check_booking_hours(_user_id uuid, _hours numeric)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  m public.members%ROWTYPE;
  mt public.membership_types%ROWTYPE;
  current_period_start date := date_trunc('month', now())::date;
  remaining numeric := 0;
  included int := 0;
  overage_hours numeric := 0;
  overage_amount numeric := 0;
  rate numeric := 0;
  membership_name text := '';
BEGIN
  SELECT * INTO m FROM public.members WHERE user_id = _user_id;
  IF NOT FOUND OR m.membership_type_id IS NULL THEN
    RETURN jsonb_build_object(
      'allowed', true, 'remaining', 0, 'included', 0,
      'overage_hours', 0, 'overage_amount', 0,
      'overage_rate', 0, 'membership_name', ''
    );
  END IF;

  SELECT * INTO mt FROM public.membership_types WHERE id = m.membership_type_id;
  membership_name := COALESCE(mt.name, '');
  included := COALESCE(mt.hours_included, 0);
  rate := COALESCE(mt.overage_rate, 0);

  IF m.hours_period_start IS NULL OR m.hours_period_start < current_period_start THEN
    remaining := included;
  ELSE
    remaining := COALESCE(m.hours_remaining_this_month, included);
  END IF;

  IF _hours > remaining THEN
    overage_hours := _hours - GREATEST(remaining, 0);
    overage_amount := overage_hours * rate;
  END IF;

  RETURN jsonb_build_object(
    'allowed', (overage_hours = 0),
    'remaining', remaining,
    'included', included,
    'overage_hours', overage_hours,
    'overage_amount', overage_amount,
    'overage_rate', rate,
    'membership_name', membership_name
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.check_booking_hours(uuid, numeric) TO authenticated;
