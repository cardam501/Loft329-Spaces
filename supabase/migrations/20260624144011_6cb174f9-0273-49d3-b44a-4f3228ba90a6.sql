CREATE OR REPLACE FUNCTION public.notify_on_membership_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO public.notifications (user_id, title, message, type, metadata, source_action, source_table, source_id)
    VALUES (
      NEW.user_id,
      'Membership created',
      'Your membership has been created and is currently ' || NEW.status || '.',
      'info',
      jsonb_build_object('membership_id', NEW.id, 'kind', 'membership_created', 'status', NEW.status),
      'membership_created', 'members', NEW.id
    );
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' AND NEW.status IS DISTINCT FROM OLD.status THEN
    INSERT INTO public.notifications (user_id, title, message, type, metadata, source_action, source_table, source_id)
    VALUES (
      NEW.user_id,
      CASE
        WHEN NEW.status = 'active' THEN 'Membership activated'
        WHEN NEW.status = 'inactive' THEN 'Membership inactive'
        WHEN NEW.status = 'suspended' THEN 'Membership suspended'
        ELSE 'Membership updated'
      END,
      'Your membership status changed from ' || OLD.status || ' to ' || NEW.status || '.',
      CASE WHEN NEW.status IN ('inactive','suspended') THEN 'alert' ELSE 'info' END,
      jsonb_build_object('membership_id', NEW.id, 'kind', 'membership_status_change',
                         'previous_status', OLD.status, 'new_status', NEW.status),
      'membership_status_change', 'members', NEW.id
    );
  END IF;

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.notify_on_booking_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  space_name text;
BEGIN
  SELECT name INTO space_name FROM public.spaces WHERE id = COALESCE(NEW.space_id, OLD.space_id);

  IF TG_OP = 'INSERT' THEN
    INSERT INTO public.notifications (user_id, title, message, type, metadata, source_action, source_table, source_id)
    VALUES (
      NEW.user_id, 'Booking confirmed',
      'Your booking for ' || COALESCE(space_name,'a space') || ' on ' ||
        to_char(NEW.start_time AT TIME ZONE 'UTC','Mon DD, HH24:MI') || ' is confirmed.',
      'info',
      jsonb_build_object('booking_id', NEW.id, 'kind', 'booking_created'),
      'booking_created', 'bookings', NEW.id
    );
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.status = 'cancelled' AND COALESCE(OLD.status::text,'') <> 'cancelled' THEN
      INSERT INTO public.notifications (user_id, title, message, type, metadata, source_action, source_table, source_id)
      VALUES (NEW.user_id, 'Booking cancelled',
        'Your booking for ' || COALESCE(space_name,'a space') || ' on ' ||
          to_char(NEW.start_time AT TIME ZONE 'UTC','Mon DD, HH24:MI') || ' was cancelled.',
        'alert',
        jsonb_build_object('booking_id', NEW.id, 'kind', 'booking_cancelled', 'reason', NEW.cancellation_reason),
        'booking_cancelled', 'bookings', NEW.id);
    ELSIF (NEW.start_time <> OLD.start_time OR NEW.end_time <> OLD.end_time) THEN
      INSERT INTO public.notifications (user_id, title, message, type, metadata, source_action, source_table, source_id)
      VALUES (NEW.user_id, 'Booking updated',
        'Your booking for ' || COALESCE(space_name,'a space') ||
          ' was rescheduled to ' || to_char(NEW.start_time AT TIME ZONE 'UTC','Mon DD, HH24:MI') || '.',
        'info',
        jsonb_build_object('booking_id', NEW.id, 'kind', 'booking_rescheduled'),
        'booking_rescheduled', 'bookings', NEW.id);
    ELSIF NEW.payment_status IS DISTINCT FROM OLD.payment_status AND NEW.payment_status = 'completed' THEN
      INSERT INTO public.notifications (user_id, title, message, type, metadata, source_action, source_table, source_id)
      VALUES (NEW.user_id, 'Payment received',
        'Payment received for your booking on ' ||
          to_char(NEW.start_time AT TIME ZONE 'UTC','Mon DD, HH24:MI') || '.',
        'payment',
        jsonb_build_object('booking_id', NEW.id, 'kind', 'booking_paid', 'amount', NEW.total_amount),
        'booking_paid', 'bookings', NEW.id);
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.notify_awaiting_payment()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.status = 'awaiting_payment'
     AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM NEW.status) THEN
    INSERT INTO public.notifications (user_id, title, message, type, action_url, metadata, source_action, source_table, source_id)
    VALUES (NEW.user_id, 'Payment required',
      'Your booking "' || COALESCE(NEW.title,'space reservation') || '" has been approved. Complete payment to confirm your reservation.',
      'payment',
      '/dashboard?tab=payments&pay_booking=' || NEW.id::text,
      jsonb_build_object('booking_id', NEW.id, 'amount', COALESCE(NEW.total_amount,0)+COALESCE(NEW.overage_charge,0)),
      'awaiting_payment', 'bookings', NEW.id);
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.notify_admins_event_review()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE needs_review boolean; reason text;
BEGIN
  needs_review := COALESCE(NEW.serves_alcohol,false) OR COALESCE(NEW.requires_insurance,false)
               OR COALESCE(NEW.is_high_risk,false)
               OR NEW.review_status IN ('pending_review','pending_insurance');
  IF NOT needs_review THEN RETURN NEW; END IF;
  reason := CASE
    WHEN COALESCE(NEW.serves_alcohol,false) THEN 'serves alcohol'
    WHEN COALESCE(NEW.requires_insurance,false) THEN 'requires insurance'
    WHEN COALESCE(NEW.is_high_risk,false) THEN 'is high-risk'
    ELSE 'needs review' END;
  INSERT INTO public.notifications (user_id, title, message, type, action_url, event_id, metadata, source_action, source_table, source_id)
  SELECT ar.user_id, 'Event needs review',
    'New event "' || COALESCE(NEW.title,'Untitled') || '" ' || reason || ' and needs admin approval.',
    'event', '/admin?tab=events', NEW.id,
    jsonb_build_object('event_id', NEW.id, 'reason', reason,
      'serves_alcohol', NEW.serves_alcohol, 'requires_insurance', NEW.requires_insurance,
      'is_high_risk', NEW.is_high_risk),
    'event_needs_review', 'events', NEW.id
  FROM public.app_roles ar WHERE ar.role = 'admin'::app_role;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.notify_admins_alcohol_event()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.serves_alcohol THEN
    INSERT INTO public.notifications (user_id, title, message, type, action_url, event_id, metadata, source_action, source_table, source_id)
    SELECT ar.user_id, 'Alcohol event needs review',
      'A new event "' || COALESCE(NEW.title,'Untitled') || '" indicates alcohol will be served and needs admin review.',
      'event', '/admin?tab=events', NEW.id,
      jsonb_build_object('event_id', NEW.id, 'serves_alcohol', true, 'requires_insurance', NEW.requires_insurance),
      'event_alcohol_review', 'events', NEW.id
    FROM public.app_roles ar WHERE ar.role = 'admin'::app_role;
  END IF;
  RETURN NEW;
END;
$function$;