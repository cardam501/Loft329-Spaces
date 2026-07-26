-- Map membership_types.name -> app_role
CREATE OR REPLACE FUNCTION public.membership_name_to_role(_name text)
RETURNS app_role
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  SELECT CASE lower(coalesce(_name, ''))
    WHEN 'non-member'    THEN 'non_member'::app_role
    WHEN 'philanthropic' THEN 'philanthropic'::app_role
    WHEN 'entrepreneur'  THEN 'entrepreneur'::app_role
    WHEN 'pianist'       THEN 'pianist'::app_role
    ELSE 'member'::app_role
  END;
$$;

-- Sync trigger: when members.membership_type_id changes, update app_roles
CREATE OR REPLACE FUNCTION public.sync_member_role()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  mt_name text;
  new_role app_role;
BEGIN
  IF NEW.membership_type_id IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT name INTO mt_name FROM public.membership_types WHERE id = NEW.membership_type_id;
  new_role := public.membership_name_to_role(mt_name);

  -- Remove all non-admin roles, then insert the new one
  DELETE FROM public.app_roles
   WHERE user_id = NEW.user_id
     AND role <> 'admin'::app_role;

  INSERT INTO public.app_roles (user_id, role)
  VALUES (NEW.user_id, new_role)
  ON CONFLICT (user_id, role) DO NOTHING;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS members_sync_role ON public.members;
CREATE TRIGGER members_sync_role
AFTER INSERT OR UPDATE OF membership_type_id ON public.members
FOR EACH ROW
EXECUTE FUNCTION public.sync_member_role();

-- Ensure unique constraint exists for ON CONFLICT
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'app_roles_user_role_unique'
  ) THEN
    ALTER TABLE public.app_roles
      ADD CONSTRAINT app_roles_user_role_unique UNIQUE (user_id, role);
  END IF;
END$$;

-- Backfill existing users
DO $$
DECLARE
  r RECORD;
  new_role app_role;
  mt_name text;
BEGIN
  FOR r IN SELECT user_id, membership_type_id FROM public.members WHERE membership_type_id IS NOT NULL LOOP
    SELECT name INTO mt_name FROM public.membership_types WHERE id = r.membership_type_id;
    new_role := public.membership_name_to_role(mt_name);

    DELETE FROM public.app_roles
     WHERE user_id = r.user_id
       AND role <> 'admin'::app_role;

    INSERT INTO public.app_roles (user_id, role)
    VALUES (r.user_id, new_role)
    ON CONFLICT (user_id, role) DO NOTHING;
  END LOOP;
END$$;

-- Helper: which spaces can a role book?
CREATE OR REPLACE FUNCTION public.can_book_space(_user_id uuid, _space_id text)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  is_admin boolean;
  is_pianist boolean;
BEGIN
  SELECT public.has_role(_user_id, 'admin'::app_role) INTO is_admin;
  IF is_admin THEN RETURN true; END IF;

  SELECT public.has_role(_user_id, 'pianist'::app_role) INTO is_pianist;
  IF is_pianist THEN
    -- Pianist: only Office B and Studio B
    RETURN _space_id IN ('office-b', 'studio-b');
  END IF;

  -- All other authenticated members can book any active space
  RETURN true;
END;
$$;
