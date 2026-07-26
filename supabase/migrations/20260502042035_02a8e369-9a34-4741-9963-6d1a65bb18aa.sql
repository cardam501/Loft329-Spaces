-- Harden ensure_user_setup: least-privilege execution
-- Recreate with explicit, locked-down search_path and minimal grants

CREATE OR REPLACE FUNCTION public.ensure_user_setup()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = pg_catalog, public
AS $function$
DECLARE
  uid uuid := auth.uid();
  uemail text;
  ufirst text;
  ulast text;
  uphone text;
  default_membership uuid;
BEGIN
  IF uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '28000';
  END IF;

  SELECT email,
         COALESCE(raw_user_meta_data->>'first_name',''),
         COALESCE(raw_user_meta_data->>'last_name',''),
         raw_user_meta_data->>'phone'
    INTO uemail, ufirst, ulast, uphone
  FROM auth.users WHERE id = uid;

  -- Profile
  INSERT INTO public.profiles (id, email, first_name, last_name, phone)
  VALUES (uid, COALESCE(uemail,''), ufirst, ulast, uphone)
  ON CONFLICT (id) DO NOTHING;

  -- Base role (member)
  INSERT INTO public.app_roles (user_id, role)
  VALUES (uid, 'member'::public.app_role)
  ON CONFLICT (user_id, role) DO NOTHING;

  -- Member row with default membership type
  IF NOT EXISTS (SELECT 1 FROM public.members WHERE user_id = uid) THEN
    SELECT id INTO default_membership FROM public.membership_types WHERE name = 'Non-Member' LIMIT 1;
    INSERT INTO public.members (user_id, membership_type_id, status)
    VALUES (uid, default_membership, 'pending');
  END IF;
END;
$function$;

-- Least-privilege execute grants
REVOKE ALL ON FUNCTION public.ensure_user_setup() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ensure_user_setup() FROM anon;
GRANT EXECUTE ON FUNCTION public.ensure_user_setup() TO authenticated;

-- Ensure ownership is postgres (default) so SECURITY DEFINER runs with controlled privileges
ALTER FUNCTION public.ensure_user_setup() OWNER TO postgres;