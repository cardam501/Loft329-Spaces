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

    IF NEW.status = 'confirmed' THEN
      SELECT * INTO m FROM public.members WHERE user_id = NEW.user_id;
      IF FOUND AND m.membership_type_id IS NOT NULL THEN
        SELECT * INTO mt FROM public.membership_types WHERE id = m.membership_type_id;
        included := COALESCE(mt.hours_included, 0);
        rate := COALESCE(mt.overage_rate, 0);

        -- Only members with actual included hours benefit from / incur overage.
        -- Non-Members (hours_included = 0) already pay the full hourly rate
        -- via bookings.total_amount, so adding an overage_charge would
        -- double-charge them.
        IF included > 0 THEN
          IF m.hours_period_start IS NULL OR m.hours_period_start < current_period_start THEN
            remaining_before := included;
          ELSE
            remaining_before := COALESCE(m.hours_remaining_this_month, included);
          END IF;

          IF duration_hours > remaining_before THEN
            overage_hours := duration_hours - GREATEST(remaining_before, 0);
          END IF;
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

-- Backfill: zero out spurious overage_charge on Non-Member bookings where
-- total_amount already covers the full price.
UPDATE public.bookings b
SET overage_charge = 0
FROM public.members m
JOIN public.membership_types mt ON mt.id = m.membership_type_id
WHERE b.user_id = m.user_id
  AND COALESCE(mt.hours_included, 0) = 0
  AND COALESCE(b.overage_charge, 0) <> 0;