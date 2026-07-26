CREATE OR REPLACE FUNCTION public.can_book_space(_user_id uuid, _space_id text)
RETURNS boolean
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  IF _user_id IS NULL THEN RETURN false; END IF;

  IF public.has_role(_user_id, 'admin'::app_role) THEN
    RETURN true;
  END IF;

  IF public.has_role(_user_id, 'pianist'::app_role) THEN
    RETURN _space_id IN ('office-b', 'studio-b');
  END IF;

  IF public.has_role(_user_id, 'philanthropic'::app_role) THEN
    RETURN _space_id IN ('studio-a', 'studio-b', 'office-a', 'suite-b', 'full-suite');
  END IF;

  IF public.has_role(_user_id, 'entrepreneur'::app_role)
     OR public.has_role(_user_id, 'member'::app_role) THEN
    RETURN true;
  END IF;

  -- Non-Member: private bookings allowed on all spaces EXCEPT Office B (Pianist/Admin only).
  IF public.has_role(_user_id, 'non_member'::app_role) THEN
    RETURN _space_id IN ('office-a', 'studio-a', 'studio-b', 'suite-b', 'full-suite');
  END IF;

  RETURN false;
END;
$function$;