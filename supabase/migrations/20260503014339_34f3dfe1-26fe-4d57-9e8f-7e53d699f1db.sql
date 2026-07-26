-- Authoritative role check: can this user initiate AI content creation?
-- Rules:
--  * admin / entrepreneur / pianist / member  => allowed
--  * philanthropic                            => BLOCKED (especially in shared/collaborative)
--  * non_member / no role                     => BLOCKED
CREATE OR REPLACE FUNCTION public.can_create_content(
  _user_id uuid,
  _privacy_mode public.privacy_mode DEFAULT 'shared'
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF _user_id IS NULL THEN
    RETURN false;
  END IF;

  IF public.has_role(_user_id, 'admin') THEN
    RETURN true;
  END IF;

  -- Philanthropic: explicitly blocked from initiating content creation.
  -- Per policy, Philanthropic access cannot be used for content creation,
  -- and is hard-blocked in collaborative/shared mode.
  IF public.has_role(_user_id, 'philanthropic') THEN
    RETURN false;
  END IF;

  -- Non-members cannot create content
  IF public.has_role(_user_id, 'non_member') THEN
    RETURN false;
  END IF;

  -- Entrepreneur / member / pianist allowed
  IF public.has_role(_user_id, 'entrepreneur')
     OR public.has_role(_user_id, 'member')
     OR public.has_role(_user_id, 'pianist') THEN
    RETURN true;
  END IF;

  RETURN false;
END;
$$;

GRANT EXECUTE ON FUNCTION public.can_create_content(uuid, public.privacy_mode) TO authenticated;