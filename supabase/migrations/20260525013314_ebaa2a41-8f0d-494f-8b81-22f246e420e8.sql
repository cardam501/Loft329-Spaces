-- Replace apply_booking_hours with an idempotent recompute that sums
-- confirmed bookings in the current monthly period. This avoids drift from
-- delta-based deduct/restore logic across status flips (awaiting_payment ->
-- confirmed -> cancelled, webhook re-confirmations, deletions, refunds, etc).

CREATE OR REPLACE FUNCTION public.recompute_member_hours(_user_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  m public.members%ROWTYPE;
  mt public.membership_types%ROWTYPE;
  current_period_start date := date_trunc('month', now())::date;
  included numeric := 0;
  rate numeric := 0;
  used numeric := 0;
BEGIN
  SELECT * INTO m FROM public.members WHERE user_id = _user_id;
  IF NOT FOUND THEN RETURN; END IF;

  IF m.membership_type_id IS NOT NULL THEN
    SELECT * INTO mt FROM public.membership_types WHERE id = m.membership_type_id;
    included := COALESCE(mt.hours_included, 0);
    rate := COALESCE(mt.overage_rate, 0);
  END IF;

  SELECT COALESCE(SUM(EXTRACT(EPOCH FROM (end_time - start_time)) / 3600.0), 0)
    INTO used
  FROM public.bookings
  WHERE user_id = _user_id
    AND status = 'confirmed'
    AND start_time >= current_period_start::timestamptz
    AND start_time < (current_period_start + INTERVAL '1 month')::timestamptz;

  UPDATE public.members
     SET hours_used_this_month = used,
         hours_remaining_this_month = GREATEST(included - used, 0),
         hours_period_start = current_period_start,
         updated_at = now()
   WHERE user_id = _user_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.apply_booking_hours()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  duration_hours numeric;
  m public.members%ROWTYPE;
  mt public.membership_types%ROWTYPE;
  current_period_start date := date_trunc('month', now())::date;
  remaining_before numeric := 0;
  included numeric := 0;
  rate numeric := 0;
  overage_hours numeric := 0;
BEGIN
  IF TG_OP IN ('INSERT','UPDATE') THEN
    duration_hours := EXTRACT(EPOCH FROM (NEW.end_time - NEW.start_time)) / 3600.0;

    -- Annotate the row with its consumption + overage charge when confirmed.
    IF NEW.status = 'confirmed' THEN
      SELECT * INTO m FROM public.members WHERE user_id = NEW.user_id;
      IF FOUND AND m.membership_type_id IS NOT NULL THEN
        SELECT * INTO mt FROM public.membership_types WHERE id = m.membership_type_id;
        included := COALESCE(mt.hours_included, 0);
        rate := COALESCE(mt.overage_rate, 0);

        IF m.hours_period_start IS NULL OR m.hours_period_start < current_period_start THEN
          remaining_before := included;
        ELSE
          remaining_before := COALESCE(m.hours_remaining_this_month, included);
        END IF;

        IF duration_hours > remaining_before THEN
          overage_hours := duration_hours - GREATEST(remaining_before, 0);
        END IF;
      END IF;

      NEW.hours_consumed := duration_hours;
      NEW.overage_charge := overage_hours * rate;
    ELSE
      NEW.hours_consumed := 0;
      NEW.overage_charge := 0;
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;

-- AFTER trigger: recompute the member's monthly totals from scratch.
CREATE OR REPLACE FUNCTION public.recompute_member_hours_trigger()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  IF TG_OP = 'DELETE' THEN
    PERFORM public.recompute_member_hours(OLD.user_id);
    RETURN OLD;
  END IF;

  PERFORM public.recompute_member_hours(NEW.user_id);
  IF TG_OP = 'UPDATE' AND OLD.user_id IS DISTINCT FROM NEW.user_id THEN
    PERFORM public.recompute_member_hours(OLD.user_id);
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS bookings_recompute_hours ON public.bookings;
CREATE TRIGGER bookings_recompute_hours
AFTER INSERT OR UPDATE OR DELETE ON public.bookings
FOR EACH ROW EXECUTE FUNCTION public.recompute_member_hours_trigger();

-- One-time reconciliation so existing affected accounts are corrected now.
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT DISTINCT user_id FROM public.members LOOP
    PERFORM public.recompute_member_hours(r.user_id);
  END LOOP;
END $$;