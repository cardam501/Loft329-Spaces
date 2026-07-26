-- Step 5: flexible ticketing — support ticket quantities per purchase
ALTER TABLE public.event_tickets
  ADD COLUMN IF NOT EXISTS quantity integer NOT NULL DEFAULT 1;

-- Guard quantity range via trigger (avoid immutable CHECK issues)
CREATE OR REPLACE FUNCTION public.validate_ticket_quantity()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $$
BEGIN
  IF NEW.quantity IS NULL OR NEW.quantity < 1 OR NEW.quantity > 20 THEN
    RAISE EXCEPTION 'Ticket quantity must be between 1 and 20';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_validate_ticket_quantity ON public.event_tickets;
CREATE TRIGGER trg_validate_ticket_quantity
BEFORE INSERT OR UPDATE ON public.event_tickets
FOR EACH ROW EXECUTE FUNCTION public.validate_ticket_quantity();

-- Capacity now counts seats (sum of quantities), not rows
CREATE OR REPLACE FUNCTION public.enforce_event_capacity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  cap int;
  current_seats int;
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

  SELECT COALESCE(SUM(quantity),0) INTO current_seats
  FROM public.event_tickets
  WHERE event_id = NEW.event_id
    AND status IN ('confirmed','pending','checked_in')
    AND id <> COALESCE(NEW.id,'00000000-0000-0000-0000-000000000000'::uuid);

  IF cap > 0 AND current_seats + COALESCE(NEW.quantity,1) > cap THEN
    RAISE EXCEPTION 'Not enough tickets remaining';
  END IF;

  RETURN NEW;
END;
$$;

-- Sold/free/paid counts now sum quantities
CREATE OR REPLACE FUNCTION public.sync_event_ticket_counts()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  evt_id uuid;
  v_confirmed int;
  v_revenue numeric;
  v_paid int;
  v_free int;
BEGIN
  evt_id := COALESCE(NEW.event_id, OLD.event_id);

  SELECT
    COALESCE(SUM(quantity) FILTER (WHERE status IN ('confirmed','checked_in')),0),
    COALESCE(SUM(amount_paid) FILTER (WHERE status IN ('confirmed','checked_in')),0),
    COALESCE(SUM(quantity) FILTER (WHERE status IN ('confirmed','checked_in') AND ticket_type='paid'),0),
    COALESCE(SUM(quantity) FILTER (WHERE status IN ('confirmed','checked_in') AND ticket_type='free'),0)
  INTO v_confirmed, v_revenue, v_paid, v_free
  FROM public.event_tickets
  WHERE event_id = evt_id;

  UPDATE public.events
  SET
    tickets_sold = v_confirmed,
    paid_tickets = v_paid,
    free_tickets = v_free,
    total_revenue = v_revenue,
    revenue = v_revenue,
    updated_at = now()
  WHERE id = evt_id;

  RETURN COALESCE(NEW, OLD);
END;
$$;