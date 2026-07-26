
-- 1) Validate pricing_rules inserts/updates: Non-Member hourly_rate must match space base rate
CREATE OR REPLACE FUNCTION public.validate_pricing_rule_vs_base()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  mt_name text;
  base_rate numeric;
BEGIN
  SELECT name INTO mt_name FROM public.membership_types WHERE id = NEW.membership_type_id;
  SELECT base_hourly_rate INTO base_rate FROM public.spaces WHERE id = NEW.space_id;

  -- Only enforce when the space publishes a base rate (> 0). Spaces with base=0
  -- are intentionally rules-driven (e.g. Suite B, Full Suite).
  IF base_rate IS NULL OR base_rate <= 0 THEN
    RETURN NEW;
  END IF;

  IF lower(coalesce(mt_name,'')) = 'non-member'
     AND NEW.is_active
     AND NEW.hourly_rate IS DISTINCT FROM base_rate THEN
    RAISE EXCEPTION
      'Non-Member pricing rule for % must equal the space base rate ($%/hr), got $%/hr. Update the space base rate or this rule.',
      NEW.space_id, base_rate, NEW.hourly_rate;
  END IF;

  -- Other tiers: discount-only — cannot exceed the base rate.
  IF lower(coalesce(mt_name,'')) <> 'non-member'
     AND NEW.is_active
     AND NEW.hourly_rate > base_rate THEN
    RAISE EXCEPTION
      '% rate for % ($%/hr) cannot exceed the Non-Member base rate ($%/hr).',
      mt_name, NEW.space_id, NEW.hourly_rate, base_rate;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_validate_pricing_rule_vs_base ON public.pricing_rules;
CREATE TRIGGER trg_validate_pricing_rule_vs_base
BEFORE INSERT OR UPDATE OF hourly_rate, membership_type_id, space_id, is_active
ON public.pricing_rules
FOR EACH ROW
EXECUTE FUNCTION public.validate_pricing_rule_vs_base();

-- 2) When a space's base rate changes, auto-sync the Non-Member rule to match
CREATE OR REPLACE FUNCTION public.sync_non_member_rule_on_space_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  non_member_id uuid;
BEGIN
  IF NEW.base_hourly_rate IS NULL OR NEW.base_hourly_rate <= 0 THEN
    RETURN NEW;
  END IF;
  IF NEW.base_hourly_rate IS NOT DISTINCT FROM OLD.base_hourly_rate THEN
    RETURN NEW;
  END IF;

  SELECT id INTO non_member_id
  FROM public.membership_types
  WHERE lower(name) = 'non-member'
  LIMIT 1;

  IF non_member_id IS NULL THEN
    RETURN NEW;
  END IF;

  UPDATE public.pricing_rules
     SET hourly_rate = NEW.base_hourly_rate,
         updated_at = now()
   WHERE space_id = NEW.id
     AND membership_type_id = non_member_id
     AND is_active = true
     AND hourly_rate IS DISTINCT FROM NEW.base_hourly_rate;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_non_member_rule_on_space_change ON public.spaces;
CREATE TRIGGER trg_sync_non_member_rule_on_space_change
AFTER UPDATE OF base_hourly_rate ON public.spaces
FOR EACH ROW
EXECUTE FUNCTION public.sync_non_member_rule_on_space_change();

-- 3) Backfill: align Non-Member rules with current base rates (skip rules-only spaces)
DO $$
DECLARE
  non_member_id uuid;
BEGIN
  SELECT id INTO non_member_id FROM public.membership_types WHERE lower(name) = 'non-member' LIMIT 1;
  IF non_member_id IS NULL THEN RETURN; END IF;

  UPDATE public.pricing_rules pr
     SET hourly_rate = s.base_hourly_rate,
         updated_at = now()
    FROM public.spaces s
   WHERE pr.space_id = s.id
     AND pr.membership_type_id = non_member_id
     AND pr.is_active = true
     AND s.base_hourly_rate > 0
     AND pr.hourly_rate IS DISTINCT FROM s.base_hourly_rate;
END $$;
