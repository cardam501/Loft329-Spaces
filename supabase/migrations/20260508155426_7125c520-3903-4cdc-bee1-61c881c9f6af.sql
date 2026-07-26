
-- Trigger to maintain members.hours_used_this_month and bookings.overage_charge
-- when bookings transition between confirmed and cancelled states.

CREATE OR REPLACE FUNCTION public.apply_booking_hours()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  duration_hours numeric;
  m_record RECORD;
  mt_record RECORD;
  current_period_start date := date_trunc('month', now())::date;
  remaining numeric;
  overage_hours numeric := 0;
  overage_amt numeric := 0;
BEGIN
  -- Compute booking duration in hours
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'confirmed' THEN
      RETURN NEW;
    END IF;
    duration_hours := EXTRACT(EPOCH FROM (NEW.end_time - NEW.start_time)) / 3600.0;
  ELSIF TG_OP = 'UPDATE' THEN
    -- Only act on status transitions in/out of 'confirmed'
    IF NEW.status = OLD.status THEN
      RETURN NEW;
    END IF;
    duration_hours := EXTRACT(EPOCH FROM (NEW.end_time - NEW.start_time)) / 3600.0;
  ELSE
    RETURN NEW;
  END IF;

  -- Load member + plan
  SELECT * INTO m_record FROM public.members WHERE user_id = NEW.user_id;
  IF NOT FOUND THEN RETURN NEW; END IF;

  SELECT * INTO mt_record FROM public.membership_types WHERE id = m_record.membership_type_id;

  -- Reset monthly counters if month rolled over
  IF m_record.hours_period_start IS NULL OR m_record.hours_period_start < current_period_start THEN
    UPDATE public.members
       SET hours_used_this_month = 0,
           hours_remaining_this_month = COALESCE(mt_record.hours_included, 0),
           hours_period_start = current_period_start
     WHERE user_id = NEW.user_id;
    m_record.hours_used_this_month := 0;
    m_record.hours_remaining_this_month := COALESCE(mt_record.hours_included, 0);
  END IF;

  IF TG_OP = 'INSERT' OR (TG_OP = 'UPDATE' AND NEW.status = 'confirmed' AND OLD.status <> 'confirmed') THEN
    -- Confirming booking: consume hours, compute overage
    remaining := COALESCE(m_record.hours_remaining_this_month, 0);
    IF duration_hours > remaining THEN
      overage_hours := duration_hours - GREATEST(remaining, 0);
      overage_amt := overage_hours * COALESCE(mt_record.overage_rate, 0);
    END IF;

    UPDATE public.members
       SET hours_used_this_month = COALESCE(hours_used_this_month, 0) + duration_hours,
           hours_remaining_this_month = GREATEST(COALESCE(hours_remaining_this_month, 0) - duration_hours, 0),
           updated_at = now()
     WHERE user_id = NEW.user_id;

    NEW.hours_consumed := duration_hours;
    NEW.overage_charge := overage_amt;
  ELSIF TG_OP = 'UPDATE' AND OLD.status = 'confirmed' AND NEW.status <> 'confirmed' THEN
    -- Reverting confirmed booking: restore hours
    UPDATE public.members
       SET hours_used_this_month = GREATEST(COALESCE(hours_used_this_month, 0) - COALESCE(OLD.hours_consumed, duration_hours), 0),
           hours_remaining_this_month = COALESCE(hours_remaining_this_month, 0) + COALESCE(OLD.hours_consumed, duration_hours),
           updated_at = now()
     WHERE user_id = NEW.user_id;
    NEW.hours_consumed := 0;
    NEW.overage_charge := 0;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS bookings_apply_hours ON public.bookings;
CREATE TRIGGER bookings_apply_hours
BEFORE INSERT OR UPDATE OF status ON public.bookings
FOR EACH ROW EXECUTE FUNCTION public.apply_booking_hours();
