-- Allow Non-Members to book standard private spaces (excluding Office B which is Pianist/Admin only)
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
    RETURN _space_id IN ('studio-a', 'studio-b', 'office-a');
  END IF;

  IF public.has_role(_user_id, 'entrepreneur'::app_role)
     OR public.has_role(_user_id, 'member'::app_role) THEN
    RETURN true;
  END IF;

  -- Non-Member: private bookings allowed on all spaces EXCEPT Office B (Pianist/Admin only).
  -- Collaborative/shared benefits are gated elsewhere (can_create_content, pricing, hours).
  IF public.has_role(_user_id, 'non_member'::app_role) THEN
    RETURN _space_id IN ('office-a', 'studio-a', 'studio-b');
  END IF;

  RETURN false;
END;
$function$;

-- Allow Non-Members to use Suite B and Full Suite booking types for private reservations
CREATE OR REPLACE FUNCTION public.can_use_booking_type(_user_id uuid, _booking_type_id text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF _user_id IS NULL THEN RETURN false; END IF;

  IF _booking_type_id IS NULL OR _booking_type_id = '' THEN
    RETURN true;
  END IF;

  IF public.has_role(_user_id, 'admin'::app_role) THEN
    RETURN true;
  END IF;

  IF public.has_role(_user_id, 'philanthropic'::app_role) THEN
    RETURN _booking_type_id IN ('suite-b', 'full-suite');
  END IF;

  IF public.has_role(_user_id, 'pianist'::app_role) THEN
    RETURN _booking_type_id IN ('studio-b');
  END IF;

  -- Non-Member: allowed to use Suite B and Full Suite as private reservations
  IF public.has_role(_user_id, 'non_member'::app_role) THEN
    RETURN _booking_type_id IN ('suite-b', 'full-suite');
  END IF;

  IF public.has_role(_user_id, 'entrepreneur'::app_role)
     OR public.has_role(_user_id, 'member'::app_role) THEN
    RETURN true;
  END IF;

  RETURN false;
END;
$function$;