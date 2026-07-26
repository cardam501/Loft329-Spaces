CREATE OR REPLACE FUNCTION public.sync_event_ticket_counts()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  evt_id uuid;
  v_confirmed int;
  v_revenue numeric;
  v_paid int;
  v_free int;
BEGIN
  evt_id := COALESCE(NEW.event_id, OLD.event_id);

  SELECT
    COUNT(*) FILTER (WHERE status IN ('confirmed','checked_in')),
    COALESCE(SUM(amount_paid) FILTER (WHERE status IN ('confirmed','checked_in')),0),
    COUNT(*) FILTER (WHERE status IN ('confirmed','checked_in') AND ticket_type='paid'),
    COUNT(*) FILTER (WHERE status IN ('confirmed','checked_in') AND ticket_type='free')
  INTO v_confirmed, v_revenue, v_paid, v_free
  FROM public.event_tickets
  WHERE event_id = evt_id;

  UPDATE public.events
  SET
    tickets_sold = v_confirmed,
    paid_tickets = v_paid,
    free_tickets = v_free,
    total_revenue = v_revenue,
    revenue = v_revenue,
    updated_at = now()
  WHERE id = evt_id;

  RETURN COALESCE(NEW, OLD);
END;
$function$;