-- Clean placeholder vault entry
DELETE FROM vault.secrets WHERE name = 'email_dispatch_secret';

-- Idempotent function that POSTs the notification id to the dispatch endpoint
CREATE OR REPLACE FUNCTION public.dispatch_notification_email()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_url text := 'https://project--879de3ac-e564-4634-a862-b87453a3d3cc.lovable.app/api/public/email/dispatch';
BEGIN
  IF NEW.email_template_key IS NULL OR NEW.email_template_key = '' THEN
    RETURN NEW;
  END IF;

  PERFORM net.http_post(
    url := v_url,
    headers := jsonb_build_object('content-type', 'application/json'),
    body := jsonb_build_object('notification_id', NEW.id),
    timeout_milliseconds := 5000
  );
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RETURN NEW; -- never block notification insert
END $$;

REVOKE EXECUTE ON FUNCTION public.dispatch_notification_email() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_dispatch_notification_email ON public.notifications;
CREATE TRIGGER trg_dispatch_notification_email
AFTER INSERT ON public.notifications
FOR EACH ROW EXECUTE FUNCTION public.dispatch_notification_email();