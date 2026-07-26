CREATE OR REPLACE FUNCTION public.notify_on_membership_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO public.notifications (user_id, title, message, type, metadata)
    VALUES (
      NEW.user_id,
      'Membership created',
      'Your membership has been created and is currently ' || NEW.status || '.',
      'info',
      jsonb_build_object(
        'membership_id', NEW.id,
        'kind', 'membership_created',
        'status', NEW.status
      )
    );
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' AND NEW.status IS DISTINCT FROM OLD.status THEN
    INSERT INTO public.notifications (user_id, title, message, type, metadata)
    VALUES (
      NEW.user_id,
      CASE
        WHEN NEW.status = 'active' THEN 'Membership activated'
        WHEN NEW.status = 'inactive' THEN 'Membership inactive'
        WHEN NEW.status = 'suspended' THEN 'Membership suspended'
        ELSE 'Membership updated'
      END,
      'Your membership status changed from ' || OLD.status || ' to ' || NEW.status || '.',
      CASE
        WHEN NEW.status IN ('inactive', 'suspended') THEN 'alert'
        ELSE 'info'
      END,
      jsonb_build_object(
        'membership_id', NEW.id,
        'kind', 'membership_status_change',
        'previous_status', OLD.status,
        'new_status', NEW.status
      )
    );
  END IF;

  RETURN NEW;
END;
$$;