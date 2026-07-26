CREATE OR REPLACE FUNCTION public.can_host_event(_user_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF _user_id IS NULL THEN RETURN false; END IF;

  -- Admins can always host
  IF has_role(_user_id, 'admin'::app_role) THEN RETURN true; END IF;

  -- Admin suspension / revocation: an explicit inactive permission row blocks hosting
  IF EXISTS (
    SELECT 1 FROM public.event_host_permissions
    WHERE user_id = _user_id AND active = false
  ) THEN
    RETURN false;
  END IF;

  -- Non-members cannot host (they may still view / join / buy tickets)
  IF has_role(_user_id, 'non_member'::app_role) THEN RETURN false; END IF;

  -- All members can host by default
  IF has_role(_user_id, 'member'::app_role)
     OR has_role(_user_id, 'entrepreneur'::app_role)
     OR has_role(_user_id, 'philanthropic'::app_role)
     OR has_role(_user_id, 'pianist'::app_role) THEN
    RETURN true;
  END IF;

  -- Fallback: any explicitly granted, active, non-expired permission
  RETURN EXISTS (
    SELECT 1 FROM public.event_host_permissions
    WHERE user_id = _user_id AND active = true
      AND (expires_at IS NULL OR expires_at > now())
  );
END;
$function$;