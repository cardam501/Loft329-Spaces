-- Extend events table to support richer event data for the Events system
ALTER TABLE public.events
  ADD COLUMN IF NOT EXISTS category text,
  ADD COLUMN IF NOT EXISTS banner_url text,
  ADD COLUMN IF NOT EXISTS location_type text NOT NULL DEFAULT 'in_person',
  ADD COLUMN IF NOT EXISTS location_details text,
  ADD COLUMN IF NOT EXISTS online_url text,
  ADD COLUMN IF NOT EXISTS participation text NOT NULL DEFAULT 'everyone';

-- Validate enumerated values via a trigger (CHECK constraints avoided per guidelines)
CREATE OR REPLACE FUNCTION public.validate_event_meta()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.location_type NOT IN ('in_person', 'online', 'hybrid') THEN
    RAISE EXCEPTION 'Invalid location_type: %', NEW.location_type;
  END IF;
  IF NEW.participation NOT IN ('everyone', 'members_only', 'non_members_only') THEN
    RAISE EXCEPTION 'Invalid participation: %', NEW.participation;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_validate_event_meta ON public.events;
CREATE TRIGGER trg_validate_event_meta
BEFORE INSERT OR UPDATE ON public.events
FOR EACH ROW EXECUTE FUNCTION public.validate_event_meta();