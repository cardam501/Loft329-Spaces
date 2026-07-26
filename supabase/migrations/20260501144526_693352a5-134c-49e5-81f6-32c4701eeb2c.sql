-- Self-healing function: ensures a profile, default member row, and base role exist for the calling user.
-- Solves "Account not ready yet" / FK violations when a user exists in auth but is missing related rows.
CREATE OR REPLACE FUNCTION public.ensure_user_setup()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  uid uuid := auth.uid();
  uemail text;
  ufirst text;
  ulast text;
  uphone text;
  default_membership uuid;
BEGIN
  IF uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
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
  VALUES (uid, 'member'::app_role)
  ON CONFLICT (user_id, role) DO NOTHING;

  -- Member row with default membership type
  IF NOT EXISTS (SELECT 1 FROM public.members WHERE user_id = uid) THEN
    SELECT id INTO default_membership FROM public.membership_types WHERE name = 'Non-Member' LIMIT 1;
    INSERT INTO public.members (user_id, membership_type_id, status)
    VALUES (uid, default_membership, 'pending');
  END IF;
END;
$$;

GRANT EXECUTE ON FUNCTION public.ensure_user_setup() TO authenticated;