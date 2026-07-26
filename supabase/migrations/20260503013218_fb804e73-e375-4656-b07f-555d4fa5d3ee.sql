-- Enforce role-based booking permissions per spec:
-- admin: all
-- pianist: office-b, studio-b only
-- entrepreneur: all spaces (private + collaborative)
-- philanthropic: collaborative/shared spaces only (allows_collaborative = true)
-- non_member: cannot book
-- member (legacy fallback): all spaces

CREATE OR REPLACE FUNCTION public.can_book_space(_user_id uuid, _space_id text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  collab boolean;
BEGIN
  IF _user_id IS NULL THEN RETURN false; END IF;

  IF public.has_role(_user_id, 'admin'::app_role) THEN
    RETURN true;
  END IF;

  -- Non-members can never book
  IF public.has_role(_user_id, 'non_member'::app_role) THEN
    RETURN false;
  END IF;

  -- Pianist: only Office B and Studio B
  IF public.has_role(_user_id, 'pianist'::app_role) THEN
    RETURN _space_id IN ('office-b', 'studio-b');
  END IF;

  -- Philanthropic: collaborative/shared spaces only
  IF public.has_role(_user_id, 'philanthropic'::app_role) THEN
    SELECT allows_collaborative INTO collab
      FROM public.spaces WHERE id = _space_id;
    RETURN COALESCE(collab, false);
  END IF;

  -- Entrepreneur and legacy member: any active space
  IF public.has_role(_user_id, 'entrepreneur'::app_role)
     OR public.has_role(_user_id, 'member'::app_role) THEN
    RETURN true;
  END IF;

  RETURN false;
END;
$function$;