-- 1. New columns on events
ALTER TABLE public.events
  ADD COLUMN IF NOT EXISTS serves_alcohol boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS is_high_risk boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS requires_insurance boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS insurance_document_url text,
  ADD COLUMN IF NOT EXISTS review_status text NOT NULL DEFAULT 'approved';

-- Validate review_status values via trigger (avoid immutable CHECK issues)
CREATE OR REPLACE FUNCTION public.validate_event_review_status()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $$
BEGIN
  IF NEW.review_status NOT IN ('pending_insurance','pending_review','approved','rejected') THEN
    RAISE EXCEPTION 'Invalid review_status: %', NEW.review_status;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_validate_event_review_status ON public.events;
CREATE TRIGGER trg_validate_event_review_status
  BEFORE INSERT OR UPDATE ON public.events
  FOR EACH ROW EXECUTE FUNCTION public.validate_event_review_status();

-- 2. Notify admins when an alcohol-serving event is created
CREATE OR REPLACE FUNCTION public.notify_admins_alcohol_event()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF NEW.serves_alcohol THEN
    INSERT INTO public.notifications (user_id, title, message, type, action_url, event_id, metadata)
    SELECT ar.user_id,
           'Alcohol event needs review',
           'A new event "' || COALESCE(NEW.title,'Untitled') || '" indicates alcohol will be served and needs admin review.',
           'event',
           '/admin?tab=events',
           NEW.id,
           jsonb_build_object('event_id', NEW.id, 'serves_alcohol', true, 'requires_insurance', NEW.requires_insurance)
    FROM public.app_roles ar
    WHERE ar.role = 'admin'::app_role;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_notify_admins_alcohol_event ON public.events;
CREATE TRIGGER trg_notify_admins_alcohol_event
  AFTER INSERT ON public.events
  FOR EACH ROW EXECUTE FUNCTION public.notify_admins_alcohol_event();

-- 3. Private storage bucket for insurance documents
INSERT INTO storage.buckets (id, name, public)
VALUES ('event-insurance', 'event-insurance', false)
ON CONFLICT (id) DO NOTHING;

CREATE POLICY "Hosts upload own insurance docs"
ON storage.objects FOR INSERT TO authenticated
WITH CHECK (bucket_id = 'event-insurance' AND auth.uid()::text = (storage.foldername(name))[1]);

CREATE POLICY "Hosts view own insurance docs"
ON storage.objects FOR SELECT TO authenticated
USING (
  bucket_id = 'event-insurance'
  AND (auth.uid()::text = (storage.foldername(name))[1] OR has_role(auth.uid(), 'admin'::app_role))
);

CREATE POLICY "Hosts update own insurance docs"
ON storage.objects FOR UPDATE TO authenticated
USING (bucket_id = 'event-insurance' AND auth.uid()::text = (storage.foldername(name))[1]);

CREATE POLICY "Admins manage insurance docs"
ON storage.objects FOR DELETE TO authenticated
USING (bucket_id = 'event-insurance' AND has_role(auth.uid(), 'admin'::app_role));