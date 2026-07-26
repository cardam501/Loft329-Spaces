-- Reset hours when a member's plan changes
CREATE OR REPLACE FUNCTION public.reset_hours_on_plan_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  new_included int := 0;
BEGIN
  IF NEW.membership_type_id IS DISTINCT FROM OLD.membership_type_id THEN
    SELECT COALESCE(hours_included, 0) INTO new_included
    FROM public.membership_types
    WHERE id = NEW.membership_type_id;

    NEW.hours_used_this_month := 0;
    NEW.hours_remaining_this_month := new_included;
    NEW.hours_period_start := date_trunc('month', now())::date;
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_reset_hours_on_plan_change ON public.members;
CREATE TRIGGER trg_reset_hours_on_plan_change
BEFORE UPDATE OF membership_type_id ON public.members
FOR EACH ROW
EXECUTE FUNCTION public.reset_hours_on_plan_change();