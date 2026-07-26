CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  default_membership UUID;
BEGIN
  INSERT INTO public.profiles (id, email, first_name, last_name, phone)
  VALUES (
    NEW.id,
    NEW.email,
    COALESCE(NEW.raw_user_meta_data->>'first_name', ''),
    COALESCE(NEW.raw_user_meta_data->>'last_name', ''),
    NEW.raw_user_meta_data->>'phone'
  )
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.app_roles (user_id, role)
  VALUES (NEW.id, 'non_member'::public.app_role)
  ON CONFLICT (user_id, role) DO NOTHING;

  SELECT id INTO default_membership
    FROM public.membership_types
    WHERE name = 'Non-Member'
    LIMIT 1;

  IF NOT EXISTS (SELECT 1 FROM public.members WHERE user_id = NEW.id) THEN
    INSERT INTO public.members (user_id, membership_type_id, status)
    VALUES (NEW.id, default_membership, 'pending');
  END IF;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- Also update ensure_user_setup() for parity (used as fallback for existing users)
CREATE OR REPLACE FUNCTION public.ensure_user_setup()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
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

  INSERT INTO public.profiles (id, email, first_name, last_name, phone)
  VALUES (uid, COALESCE(uemail,''), ufirst, ulast, uphone)
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.app_roles (user_id, role)
  VALUES (uid, 'non_member'::public.app_role)
  ON CONFLICT (user_id, role) DO NOTHING;

  IF NOT EXISTS (SELECT 1 FROM public.members WHERE user_id = uid) THEN
    SELECT id INTO default_membership FROM public.membership_types WHERE name = 'Non-Member' LIMIT 1;
    INSERT INTO public.members (user_id, membership_type_id, status)
    VALUES (uid, default_membership, 'pending');
  END IF;
END;
$function$;