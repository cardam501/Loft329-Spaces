-- Enforce a single active Pianist member at any time.
-- When a row becomes active with the Pianist membership type, demote
-- all other active pianists to 'inactive'.
CREATE OR REPLACE FUNCTION public.enforce_single_active_pianist()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  pianist_type_id uuid;
BEGIN
  IF NEW.status <> 'active' OR NEW.membership_type_id IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT id INTO pianist_type_id
  FROM public.membership_types
  WHERE lower(name) = 'pianist'
  LIMIT 1;

  IF pianist_type_id IS NULL OR NEW.membership_type_id <> pianist_type_id THEN
    RETURN NEW;
  END IF;

  UPDATE public.members
     SET status = 'inactive', updated_at = now()
   WHERE membership_type_id = pianist_type_id
     AND status = 'active'
     AND user_id <> NEW.user_id;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS members_single_pianist ON public.members;
CREATE TRIGGER members_single_pianist
AFTER INSERT OR UPDATE OF status, membership_type_id ON public.members
FOR EACH ROW
EXECUTE FUNCTION public.enforce_single_active_pianist();