
CREATE OR REPLACE FUNCTION public.log_booking_audit()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  mt_name text;
  short_notice boolean;
  acting_uid uuid;
  acted_by_admin boolean;
  target_is_admin boolean;
BEGIN
  BEGIN
    acting_uid := auth.uid();
    acted_by_admin := acting_uid IS NOT NULL AND public.has_role(acting_uid, 'admin'::app_role);
    target_is_admin := NEW.user_id IS NOT NULL AND public.has_role(NEW.user_id, 'admin'::app_role);

    IF TG_OP = 'INSERT' THEN
      SELECT mt.name INTO mt_name
      FROM public.members m
      LEFT JOIN public.membership_types mt ON mt.id = m.membership_type_id
      WHERE m.user_id = NEW.user_id
      LIMIT 1;

      -- If the booking belongs to an admin, or an admin is creating it via
      -- override, label the Member Type as "Admin" rather than falling back
      -- to the underlying Non-Member plan row.
      IF target_is_admin
         OR (acted_by_admin AND COALESCE(NEW.admin_override, false)) THEN
        mt_name := 'Admin';
      END IF;

      short_notice := NEW.start_time IS NOT NULL
        AND NEW.start_time <= (now() + INTERVAL '48 hours');

      INSERT INTO public.admin_audit_log (admin_id, action, target_table, target_id, reason, metadata)
      VALUES (
        acting_uid,
        'booking_created',
        'bookings',
        NEW.id::text,
        'User created booking (' || COALESCE(mt_name, 'Unknown') ||
          ') - Original Price: $' || COALESCE(NEW.total_amount, 0)::text,
        jsonb_build_object(
          'user_id', NEW.user_id,
          'space_id', NEW.space_id,
          'title', NEW.title,
          'start_time', NEW.start_time,
          'end_time', NEW.end_time,
          'total_amount', NEW.total_amount,
          'overage_charge', NEW.overage_charge,
          'membership_type', mt_name,
          'status', NEW.status,
          'payment_status', NEW.payment_status,
          'short_notice_48h', short_notice,
          'admin_override', NEW.admin_override
        )
      );

      IF short_notice
         AND NEW.status::text IN ('pending', 'awaiting_payment', 'awaiting_approval') THEN
        INSERT INTO public.admin_audit_log (admin_id, action, target_table, target_id, reason, metadata)
        VALUES (
          acting_uid,
          'booking_short_notice_flagged',
          'bookings',
          NEW.id::text,
          'Booking starts within 48 hours — admin approval flow triggered',
          jsonb_build_object(
            'user_id', NEW.user_id,
            'start_time', NEW.start_time,
            'status', NEW.status
          )
        );
      END IF;
      RETURN NEW;
    END IF;

    IF TG_OP = 'UPDATE' THEN
      IF NEW.status IS DISTINCT FROM OLD.status THEN
        INSERT INTO public.admin_audit_log (admin_id, action, target_table, target_id, reason, metadata)
        VALUES (
          acting_uid,
          'booking_status_changed',
          'bookings',
          NEW.id::text,
          'Booking status changed from ' || OLD.status::text || ' → ' || NEW.status::text,
          jsonb_build_object(
            'user_id', NEW.user_id,
            'old_status', OLD.status,
            'new_status', NEW.status,
            'admin_override', NEW.admin_override
          )
        );

        IF NEW.admin_override IS TRUE
           AND COALESCE(OLD.admin_override, false) = false
           AND NEW.status::text IN ('confirmed', 'approved') THEN
          INSERT INTO public.admin_audit_log (admin_id, action, target_table, target_id, reason, metadata)
          VALUES (
            acting_uid,
            'booking_admin_approved',
            'bookings',
            NEW.id::text,
            'Admin approved booking via override (now ' || NEW.status::text || ')',
            jsonb_build_object(
              'user_id', NEW.user_id,
              'previous_status', OLD.status,
              'new_status', NEW.status
            )
          );
        END IF;

        IF NEW.status::text IN ('cancelled', 'denied', 'rejected', 'refunded')
           AND OLD.status::text IN ('pending', 'awaiting_payment', 'awaiting_approval', 'confirmed') THEN
          INSERT INTO public.admin_audit_log (admin_id, action, target_table, target_id, reason, metadata)
          VALUES (
            acting_uid,
            'booking_admin_denied',
            'bookings',
            NEW.id::text,
            'Booking changed from ' || OLD.status::text || ' to ' || NEW.status::text ||
              COALESCE(' — ' || NEW.cancellation_reason, ''),
            jsonb_build_object(
              'user_id', NEW.user_id,
              'previous_status', OLD.status,
              'new_status', NEW.status,
              'cancellation_reason', NEW.cancellation_reason
            )
          );
        END IF;
      END IF;

      IF NEW.total_amount IS DISTINCT FROM OLD.total_amount
         OR NEW.overage_charge IS DISTINCT FROM OLD.overage_charge THEN
        INSERT INTO public.admin_audit_log (admin_id, action, target_table, target_id, reason, metadata)
        VALUES (
          acting_uid,
          'booking_pricing_recalculated',
          'bookings',
          NEW.id::text,
          'Pricing recalculated: $' || COALESCE(OLD.total_amount, 0)::text ||
            ' → $' || COALESCE(NEW.total_amount, 0)::text,
          jsonb_build_object(
            'user_id', NEW.user_id,
            'old_total', OLD.total_amount,
            'new_total', NEW.total_amount,
            'old_overage', OLD.overage_charge,
            'new_overage', NEW.overage_charge
          )
        );
      END IF;

      IF NEW.payment_status IS DISTINCT FROM OLD.payment_status THEN
        INSERT INTO public.admin_audit_log (admin_id, action, target_table, target_id, reason, metadata)
        VALUES (
          acting_uid,
          CASE
            WHEN NEW.payment_status::text IN ('completed', 'paid') THEN 'payment_attempt_succeeded'
            WHEN NEW.payment_status::text IN ('failed', 'cancelled') THEN 'payment_attempt_failed'
            ELSE 'booking_payment_status_changed'
          END,
          'bookings',
          NEW.id::text,
          'Payment status: ' || COALESCE(OLD.payment_status::text, 'pending') ||
            ' → ' || COALESCE(NEW.payment_status::text, 'pending') ||
            ' (Booking ID ' || NEW.id::text || ')',
          jsonb_build_object(
            'user_id', NEW.user_id,
            'old_payment_status', OLD.payment_status,
            'new_payment_status', NEW.payment_status,
            'amount', COALESCE(NEW.total_amount, 0) + COALESCE(NEW.overage_charge, 0)
          )
        );
      END IF;

      RETURN NEW;
    END IF;

    RETURN NEW;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING '[audit_log_fail] booking trigger: %', SQLERRM;
    RETURN COALESCE(NEW, OLD);
  END;
END;
$function$;
