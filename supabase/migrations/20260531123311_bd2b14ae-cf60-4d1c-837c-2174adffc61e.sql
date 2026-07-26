CREATE OR REPLACE FUNCTION public.notify_admins_event_review()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  needs_review boolean;
  reason text;
BEGIN
  needs_review := COALESCE(NEW.serves_alcohol, false)
               OR COALESCE(NEW.requires_insurance, false)
               OR COALESCE(NEW.is_high_risk, false)
               OR NEW.review_status IN ('pending_review','pending_insurance');

  IF NOT needs_review THEN
    RETURN NEW;
  END IF;

  reason := CASE
    WHEN COALESCE(NEW.serves_alcohol,false) THEN 'serves alcohol'
    WHEN COALESCE(NEW.requires_insurance,false) THEN 'requires insurance'
    WHEN COALESCE(NEW.is_high_risk,false) THEN 'is high-risk'
    ELSE 'needs review'
  END;

  INSERT INTO public.notifications (user_id, title, message, type, action_url, event_id, metadata)
  SELECT ar.user_id,
         'Event needs review',
         'New event "' || COALESCE(NEW.title,'Untitled') || '" ' || reason || ' and needs admin approval.',
         'event',
         '/admin?tab=events',
         NEW.id,
         jsonb_build_object('event_id', NEW.id, 'reason', reason,
                            'serves_alcohol', NEW.serves_alcohol,
                            'requires_insurance', NEW.requires_insurance,
                            'is_high_risk', NEW.is_high_risk)
  FROM public.app_roles ar
  WHERE ar.role = 'admin'::app_role;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_notify_admins_alcohol_event ON public.events;
DROP TRIGGER IF EXISTS trg_notify_admins_event_review ON public.events;

CREATE TRIGGER trg_notify_admins_event_review
AFTER INSERT ON public.events
FOR EACH ROW
EXECUTE FUNCTION public.notify_admins_event_review();

-- Backfill: notify admins for the existing pending Yoga event so it can be reviewed now.
INSERT INTO public.notifications (user_id, title, message, type, action_url, event_id, metadata)
SELECT ar.user_id,
       'Event needs review',
       'Event "' || COALESCE(e.title,'Untitled') || '" is pending admin approval.',
       'event',
       '/admin?tab=events',
       e.id,
       jsonb_build_object('event_id', e.id, 'backfill', true)
FROM public.events e
CROSS JOIN public.app_roles ar
WHERE ar.role = 'admin'::app_role
  AND e.review_status IN ('pending_review','pending_insurance')
  AND e.event_status <> 'cancelled'
  AND NOT EXISTS (
    SELECT 1 FROM public.notifications n
    WHERE n.event_id = e.id
      AND n.user_id = ar.user_id
      AND n.title = 'Event needs review'
  );