
-- Allow system-generated audit rows (triggers/webhooks may not have an auth.uid()).
ALTER TABLE public.admin_audit_log ALTER COLUMN admin_id DROP NOT NULL;

-- Relax the insert policy so SECURITY DEFINER triggers (running as table owner)
-- still work, but client-side inserts continue to require the admin scoping.
-- The existing audit_admin_insert policy enforces admin_id = auth.uid(); SECURITY
-- DEFINER functions bypass RLS entirely, so no policy change is needed for them.

-- ============================================================
-- Booking activity logger
-- ============================================================
CREATE OR REPLACE FUNCTION public.log_booking_audit()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $fn$
DECLARE
  mt_name text;
  short_notice boolean;
BEGIN
  BEGIN
    IF TG_OP = 'INSERT' THEN
      SELECT mt.name INTO mt_name
      FROM public.members m
      LEFT JOIN public.membership_types mt ON mt.id = m.membership_type_id
      WHERE m.user_id = NEW.user_id
      LIMIT 1;

      short_notice := NEW.start_time IS NOT NULL
        AND NEW.start_time <= (now() + INTERVAL '48 hours');

      INSERT INTO public.admin_audit_log (admin_id, action, target_table, target_id, reason, metadata)
      VALUES (
        auth.uid(),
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
          auth.uid(),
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
          auth.uid(),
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
            auth.uid(),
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
            auth.uid(),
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
          auth.uid(),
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
          auth.uid(),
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
$fn$;

DROP TRIGGER IF EXISTS trg_log_booking_audit ON public.bookings;
CREATE TRIGGER trg_log_booking_audit
AFTER INSERT OR UPDATE ON public.bookings
FOR EACH ROW EXECUTE FUNCTION public.log_booking_audit();

-- ============================================================
-- Member / membership change logger
-- ============================================================
CREATE OR REPLACE FUNCTION public.log_member_audit()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $fn$
DECLARE
  old_name text;
  new_name text;
BEGIN
  BEGIN
    IF TG_OP = 'UPDATE' AND NEW.membership_type_id IS DISTINCT FROM OLD.membership_type_id THEN
      SELECT name INTO old_name FROM public.membership_types WHERE id = OLD.membership_type_id;
      SELECT name INTO new_name FROM public.membership_types WHERE id = NEW.membership_type_id;

      INSERT INTO public.admin_audit_log (admin_id, action, target_table, target_id, reason, metadata)
      VALUES (
        auth.uid(),
        'membership_changed',
        'members',
        NEW.id::text,
        'User changed membership from ' || COALESCE(old_name, '(none)') ||
          ' to ' || COALESCE(new_name, '(none)'),
        jsonb_build_object(
          'user_id', NEW.user_id,
          'old_type', old_name,
          'new_type', new_name,
          'old_type_id', OLD.membership_type_id,
          'new_type_id', NEW.membership_type_id
        )
      );
    END IF;

    IF TG_OP = 'UPDATE' AND NEW.status IS DISTINCT FROM OLD.status THEN
      INSERT INTO public.admin_audit_log (admin_id, action, target_table, target_id, reason, metadata)
      VALUES (
        auth.uid(),
        'membership_status_changed',
        'members',
        NEW.id::text,
        'Membership status changed from ' || OLD.status::text || ' → ' || NEW.status::text,
        jsonb_build_object(
          'user_id', NEW.user_id,
          'old_status', OLD.status,
          'new_status', NEW.status
        )
      );
    END IF;

    RETURN NEW;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING '[audit_log_fail] member trigger: %', SQLERRM;
    RETURN COALESCE(NEW, OLD);
  END;
END;
$fn$;

DROP TRIGGER IF EXISTS trg_log_member_audit ON public.members;
CREATE TRIGGER trg_log_member_audit
AFTER UPDATE ON public.members
FOR EACH ROW EXECUTE FUNCTION public.log_member_audit();
