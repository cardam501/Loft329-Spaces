CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA pg_catalog;

-- Cron: every minute, hit the dispatch endpoint with the shared secret.
DO $$
DECLARE
  v_secret text;
  v_url text := 'https://project--879de3ac-e564-4634-a862-b87453a3d3cc.lovable.app/api/public/email/dispatch';
BEGIN
  BEGIN
    v_secret := current_setting('app.email_dispatch_secret', true);
  EXCEPTION WHEN OTHERS THEN v_secret := NULL; END;
END $$;

-- Unschedule prior if exists
DO $$
BEGIN
  PERFORM cron.unschedule('dispatch-emails');
EXCEPTION WHEN OTHERS THEN NULL;
END $$;