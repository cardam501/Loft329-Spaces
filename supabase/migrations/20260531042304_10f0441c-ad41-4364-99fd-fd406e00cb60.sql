
-- 1) Remove anon read access to events (financial fields exposure)
DROP POLICY IF EXISTS events_read_public ON public.events;
CREATE POLICY events_read_public ON public.events
  FOR SELECT TO authenticated
  USING ((is_public = true) OR has_role(auth.uid(), 'admin'::app_role));

-- 2) Lock down members self-updates. All real update paths go through admin or
-- service_role (stripe webhook). Drop the broad self-update policy so members
-- can no longer flip status, hours, membership_type_id, or Stripe IDs.
DROP POLICY IF EXISTS members_update_own ON public.members;

-- 3) Prevent profile email hijack: block non-admin users from changing email.
CREATE OR REPLACE FUNCTION public.prevent_profile_email_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.email IS DISTINCT FROM OLD.email
     AND NOT public.has_role(auth.uid(), 'admin'::app_role) THEN
    RAISE EXCEPTION 'Email changes are not allowed';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.prevent_profile_email_change() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_prevent_profile_email_change ON public.profiles;
CREATE TRIGGER trg_prevent_profile_email_change
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_profile_email_change();
