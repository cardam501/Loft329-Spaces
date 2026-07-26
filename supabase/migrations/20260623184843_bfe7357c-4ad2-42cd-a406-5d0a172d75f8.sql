
DO $$ BEGIN
  CREATE TYPE public.thread_kind AS ENUM ('event','booking','business_announcement','support');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.thread_participant_role AS ENUM ('host','attendee','admin','staff','member','support','renter');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS public.message_threads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind public.thread_kind NOT NULL,
  event_id uuid REFERENCES public.events(id) ON DELETE CASCADE,
  booking_id uuid REFERENCES public.bookings(id) ON DELETE CASCADE,
  business_id uuid REFERENCES public.businesses(id) ON DELETE CASCADE,
  subject text,
  created_by uuid NOT NULL,
  last_message_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.message_threads TO authenticated;
GRANT ALL ON public.message_threads TO service_role;
ALTER TABLE public.message_threads ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.message_thread_participants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  thread_id uuid NOT NULL REFERENCES public.message_threads(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  role public.thread_participant_role NOT NULL DEFAULT 'member',
  muted_at timestamptz,
  last_read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (thread_id, user_id)
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.message_thread_participants TO authenticated;
GRANT ALL ON public.message_thread_participants TO service_role;
ALTER TABLE public.message_thread_participants ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  thread_id uuid NOT NULL REFERENCES public.message_threads(id) ON DELETE CASCADE,
  sender_id uuid,
  body text NOT NULL,
  attachments jsonb NOT NULL DEFAULT '[]'::jsonb,
  system boolean NOT NULL DEFAULT false,
  context_ref jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.messages TO authenticated;
GRANT ALL ON public.messages TO service_role;
ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.is_thread_participant(_thread uuid, _user uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.message_thread_participants
                 WHERE thread_id = _thread AND user_id = _user);
$$;

CREATE OR REPLACE FUNCTION public.enforce_thread_context()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.kind = 'event' AND NEW.event_id IS NULL THEN RAISE EXCEPTION 'event threads require event_id';
  ELSIF NEW.kind = 'booking' AND NEW.booking_id IS NULL THEN RAISE EXCEPTION 'booking threads require booking_id';
  ELSIF NEW.kind IN ('business_announcement','support') AND NEW.business_id IS NULL THEN
    RAISE EXCEPTION 'announcement/support threads require business_id';
  END IF; RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_enforce_thread_context ON public.message_threads;
CREATE TRIGGER trg_enforce_thread_context BEFORE INSERT OR UPDATE ON public.message_threads
FOR EACH ROW EXECUTE FUNCTION public.enforce_thread_context();

CREATE OR REPLACE FUNCTION public.bump_thread_last_message()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.message_threads SET last_message_at = now(), updated_at = now() WHERE id = NEW.thread_id;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_bump_thread_last_message ON public.messages;
CREATE TRIGGER trg_bump_thread_last_message AFTER INSERT ON public.messages
FOR EACH ROW EXECUTE FUNCTION public.bump_thread_last_message();

DROP POLICY IF EXISTS "participants read threads" ON public.message_threads;
CREATE POLICY "participants read threads" ON public.message_threads FOR SELECT TO authenticated
USING (public.is_thread_participant(id, auth.uid()) OR public.has_role(auth.uid(),'admin'));
DROP POLICY IF EXISTS "authed create threads" ON public.message_threads;
CREATE POLICY "authed create threads" ON public.message_threads FOR INSERT TO authenticated
WITH CHECK (created_by = auth.uid() OR public.has_role(auth.uid(),'admin'));
DROP POLICY IF EXISTS "admins manage threads" ON public.message_threads;
CREATE POLICY "admins manage threads" ON public.message_threads FOR UPDATE TO authenticated
USING (public.has_role(auth.uid(),'admin'));

DROP POLICY IF EXISTS "read participants of my threads" ON public.message_thread_participants;
CREATE POLICY "read participants of my threads" ON public.message_thread_participants FOR SELECT TO authenticated
USING (user_id = auth.uid() OR public.is_thread_participant(thread_id, auth.uid()) OR public.has_role(auth.uid(),'admin'));
DROP POLICY IF EXISTS "self insert participant" ON public.message_thread_participants;
CREATE POLICY "self insert participant" ON public.message_thread_participants FOR INSERT TO authenticated
WITH CHECK (user_id = auth.uid() OR public.has_role(auth.uid(),'admin'));
DROP POLICY IF EXISTS "self update participant" ON public.message_thread_participants;
CREATE POLICY "self update participant" ON public.message_thread_participants FOR UPDATE TO authenticated
USING (user_id = auth.uid() OR public.has_role(auth.uid(),'admin'));

DROP POLICY IF EXISTS "participants read messages" ON public.messages;
CREATE POLICY "participants read messages" ON public.messages FOR SELECT TO authenticated
USING (public.is_thread_participant(thread_id, auth.uid()) OR public.has_role(auth.uid(),'admin'));
DROP POLICY IF EXISTS "participants send messages" ON public.messages;
CREATE POLICY "participants send messages" ON public.messages FOR INSERT TO authenticated
WITH CHECK (sender_id = auth.uid() AND public.is_thread_participant(thread_id, auth.uid()));

CREATE OR REPLACE FUNCTION public.auto_seed_event_thread()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_thread uuid;
BEGIN
  INSERT INTO public.message_threads (kind, event_id, business_id, subject, created_by)
  VALUES ('event', NEW.id, NEW.business_id, COALESCE(NEW.title,'Event'),
          COALESCE(NEW.host_id, NEW.created_by))
  RETURNING id INTO v_thread;
  IF NEW.host_id IS NOT NULL THEN
    INSERT INTO public.message_thread_participants(thread_id, user_id, role)
    VALUES (v_thread, NEW.host_id, 'host') ON CONFLICT DO NOTHING;
  END IF;
  IF NEW.created_by IS NOT NULL AND NEW.created_by <> COALESCE(NEW.host_id,'00000000-0000-0000-0000-000000000000'::uuid) THEN
    INSERT INTO public.message_thread_participants(thread_id, user_id, role)
    VALUES (v_thread, NEW.created_by, 'admin') ON CONFLICT DO NOTHING;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_auto_seed_event_thread ON public.events;
CREATE TRIGGER trg_auto_seed_event_thread AFTER INSERT ON public.events
FOR EACH ROW EXECUTE FUNCTION public.auto_seed_event_thread();

CREATE OR REPLACE FUNCTION public.add_ticket_buyer_to_event_thread()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_thread uuid;
BEGIN
  IF NEW.user_id IS NULL THEN RETURN NEW; END IF;
  SELECT id INTO v_thread FROM public.message_threads WHERE kind='event' AND event_id = NEW.event_id LIMIT 1;
  IF v_thread IS NOT NULL THEN
    INSERT INTO public.message_thread_participants(thread_id, user_id, role)
    VALUES (v_thread, NEW.user_id, 'attendee') ON CONFLICT DO NOTHING;
    INSERT INTO public.messages(thread_id, sender_id, body, system, context_ref)
    VALUES (v_thread, NULL, 'Ticket purchased — welcome to the event.', true,
            jsonb_build_object('ticket_id', NEW.id, 'event_id', NEW.event_id));
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_add_ticket_buyer_thread ON public.event_tickets;
CREATE TRIGGER trg_add_ticket_buyer_thread AFTER INSERT ON public.event_tickets
FOR EACH ROW EXECUTE FUNCTION public.add_ticket_buyer_to_event_thread();

CREATE OR REPLACE FUNCTION public.auto_seed_booking_thread()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_thread uuid;
BEGIN
  INSERT INTO public.message_threads (kind, booking_id, business_id, subject, created_by)
  VALUES ('booking', NEW.id, NEW.business_id, 'Booking conversation',
          COALESCE(NEW.user_id, '00000000-0000-0000-0000-000000000000'::uuid))
  RETURNING id INTO v_thread;
  IF NEW.user_id IS NOT NULL THEN
    INSERT INTO public.message_thread_participants(thread_id, user_id, role)
    VALUES (v_thread, NEW.user_id, 'renter') ON CONFLICT DO NOTHING;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_auto_seed_booking_thread ON public.bookings;
CREATE TRIGGER trg_auto_seed_booking_thread AFTER INSERT ON public.bookings
FOR EACH ROW EXECUTE FUNCTION public.auto_seed_booking_thread();

ALTER TABLE public.notifications
  ADD COLUMN IF NOT EXISTS source_action text,
  ADD COLUMN IF NOT EXISTS source_table text,
  ADD COLUMN IF NOT EXISTS source_id uuid,
  ADD COLUMN IF NOT EXISTS email_template_key text,
  ADD COLUMN IF NOT EXISTS email_dispatched_at timestamptz;

CREATE OR REPLACE FUNCTION public.enforce_notification_source()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.source_action IS NULL OR NEW.source_table IS NULL OR NEW.source_id IS NULL THEN
    RAISE EXCEPTION 'notifications must include (source_action, source_table, source_id)';
  END IF; RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_enforce_notification_source ON public.notifications;
CREATE TRIGGER trg_enforce_notification_source BEFORE INSERT ON public.notifications
FOR EACH ROW EXECUTE FUNCTION public.enforce_notification_source();

CREATE OR REPLACE FUNCTION public.enqueue_notification(
  _user uuid, _business uuid, _action text, _table text, _id uuid,
  _title text, _message text, _type text DEFAULT 'info',
  _email_template text DEFAULT NULL, _metadata jsonb DEFAULT '{}'::jsonb
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_id uuid;
BEGIN
  IF _user IS NULL THEN RETURN NULL; END IF;
  INSERT INTO public.notifications (
    user_id, business_id, title, message, type,
    source_action, source_table, source_id, email_template_key, metadata
  ) VALUES (
    _user, COALESCE(_business,'00000000-0000-0000-0000-000000000000'::uuid),
    _title, _message, _type, _action, _table, _id, _email_template, _metadata
  ) RETURNING id INTO v_id; RETURN v_id;
END $$;

CREATE OR REPLACE FUNCTION public.notify_booking_change()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM public.enqueue_notification(NEW.user_id, NEW.business_id,'booking_created','bookings',NEW.id,
      'Booking created','Your booking has been created.','info','booking_created',
      jsonb_build_object('booking_id', NEW.id));
  ELSIF TG_OP = 'UPDATE' AND NEW.status IS DISTINCT FROM OLD.status THEN
    IF NEW.status = 'confirmed' THEN
      PERFORM public.enqueue_notification(NEW.user_id, NEW.business_id,'booking_confirmed','bookings',NEW.id,
        'Booking confirmed','Your booking is confirmed.','info','booking_confirmed',
        jsonb_build_object('booking_id', NEW.id));
    ELSIF NEW.status = 'cancelled' THEN
      PERFORM public.enqueue_notification(NEW.user_id, NEW.business_id,'booking_cancelled','bookings',NEW.id,
        'Booking cancelled','Your booking has been cancelled.','alert','booking_cancelled',
        jsonb_build_object('booking_id', NEW.id));
    END IF;
  END IF; RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_notify_booking_change ON public.bookings;
CREATE TRIGGER trg_notify_booking_change AFTER INSERT OR UPDATE ON public.bookings
FOR EACH ROW EXECUTE FUNCTION public.notify_booking_change();

CREATE OR REPLACE FUNCTION public.notify_ticket_purchase()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_business uuid; v_host uuid; v_title text;
BEGIN
  SELECT business_id, host_id, title INTO v_business, v_host, v_title
    FROM public.events WHERE id = NEW.event_id;
  IF NEW.user_id IS NOT NULL THEN
    PERFORM public.enqueue_notification(NEW.user_id, v_business,'ticket_purchased','event_tickets',NEW.id,
      'Ticket confirmed', COALESCE('You have a ticket for '||v_title,'Your ticket is confirmed.'),
      'event','ticket_purchased',
      jsonb_build_object('ticket_id', NEW.id, 'event_id', NEW.event_id));
  END IF;
  IF v_host IS NOT NULL AND v_host <> COALESCE(NEW.user_id,'00000000-0000-0000-0000-000000000000'::uuid) THEN
    PERFORM public.enqueue_notification(v_host, v_business,'ticket_purchased','event_tickets',NEW.id,
      'New ticket sold','A new ticket was purchased for your event.','event','ticket_purchased_host',
      jsonb_build_object('ticket_id', NEW.id, 'event_id', NEW.event_id,'buyer_id', NEW.user_id));
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_notify_ticket_purchase ON public.event_tickets;
CREATE TRIGGER trg_notify_ticket_purchase AFTER INSERT ON public.event_tickets
FOR EACH ROW EXECUTE FUNCTION public.notify_ticket_purchase();

CREATE OR REPLACE FUNCTION public.notify_membership_change()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM public.enqueue_notification(NEW.user_id, NEW.business_id,'membership_purchased','members',NEW.id,
      'Welcome to the membership','Your membership is active.','info','membership_purchased',
      jsonb_build_object('member_id', NEW.id));
  ELSIF TG_OP = 'UPDATE' AND NEW.status IS DISTINCT FROM OLD.status
        AND NEW.status::text IN ('inactive','suspended') THEN
    PERFORM public.enqueue_notification(NEW.user_id, NEW.business_id,'membership_cancelled','members',NEW.id,
      'Membership status changed','Your membership status changed to '||NEW.status||'.','alert','membership_cancelled',
      jsonb_build_object('member_id', NEW.id,'status', NEW.status));
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_notify_membership_change ON public.members;
CREATE TRIGGER trg_notify_membership_change AFTER INSERT OR UPDATE ON public.members
FOR EACH ROW EXECUTE FUNCTION public.notify_membership_change();

CREATE OR REPLACE FUNCTION public.notify_event_update()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r record;
BEGIN
  IF NEW.title IS DISTINCT FROM OLD.title
     OR NEW.start_time IS DISTINCT FROM OLD.start_time
     OR NEW.end_time IS DISTINCT FROM OLD.end_time
     OR NEW.event_status IS DISTINCT FROM OLD.event_status THEN
    FOR r IN SELECT DISTINCT user_id FROM public.event_tickets
              WHERE event_id = NEW.id AND user_id IS NOT NULL
    LOOP
      PERFORM public.enqueue_notification(r.user_id, NEW.business_id,
        CASE WHEN NEW.event_status = 'cancelled' THEN 'event_cancelled' ELSE 'event_updated' END,
        'events', NEW.id, 'Event updated',
        COALESCE(NEW.title,'An event you have a ticket for was updated.'),
        'event','event_updated', jsonb_build_object('event_id', NEW.id));
    END LOOP;
  END IF; RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_notify_event_update ON public.events;
CREATE TRIGGER trg_notify_event_update AFTER UPDATE ON public.events
FOR EACH ROW EXECUTE FUNCTION public.notify_event_update();

CREATE OR REPLACE FUNCTION public.notify_new_message()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r record; v_business uuid;
BEGIN
  IF NEW.system THEN RETURN NEW; END IF;
  SELECT business_id INTO v_business FROM public.message_threads WHERE id = NEW.thread_id;
  FOR r IN SELECT user_id FROM public.message_thread_participants
            WHERE thread_id = NEW.thread_id AND user_id IS DISTINCT FROM NEW.sender_id
  LOOP
    PERFORM public.enqueue_notification(r.user_id, v_business,'message_received','messages',NEW.id,
      'New message', LEFT(NEW.body, 140),'message','message_received',
      jsonb_build_object('thread_id', NEW.thread_id,'message_id', NEW.id));
  END LOOP;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_notify_new_message ON public.messages;
CREATE TRIGGER trg_notify_new_message AFTER INSERT ON public.messages
FOR EACH ROW EXECUTE FUNCTION public.notify_new_message();

ALTER TABLE public.businesses
  ADD COLUMN IF NOT EXISTS status_reason text,
  ADD COLUMN IF NOT EXISTS status_message text;

CREATE OR REPLACE FUNCTION public.assert_business_active(_business uuid)
RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE v_status text;
BEGIN
  SELECT status INTO v_status FROM public.businesses WHERE id = _business;
  IF v_status IS NULL THEN RAISE EXCEPTION 'business not found'; END IF;
  IF v_status IN ('suspended','payment_required') THEN
    RAISE EXCEPTION 'business is %', v_status USING ERRCODE='P0001';
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.business_modules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  module_key text NOT NULL,
  enabled boolean NOT NULL DEFAULT true,
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (business_id, module_key)
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.business_modules TO authenticated;
GRANT ALL ON public.business_modules TO service_role;
ALTER TABLE public.business_modules ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "authed read modules" ON public.business_modules;
CREATE POLICY "authed read modules" ON public.business_modules FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS "admins write modules" ON public.business_modules;
CREATE POLICY "admins write modules" ON public.business_modules FOR ALL TO authenticated
USING (public.has_role(auth.uid(),'admin')) WITH CHECK (public.has_role(auth.uid(),'admin'));

INSERT INTO public.business_modules (business_id, module_key, enabled)
SELECT b.id, m.key, true FROM public.businesses b
  CROSS JOIN (VALUES ('messaging'),('events'),('bookings'),('analytics'),('staff'),('notifications'),('live_chat')) AS m(key)
ON CONFLICT (business_id, module_key) DO NOTHING;

CREATE OR REPLACE VIEW public.analytics_user_growth WITH (security_invoker=true) AS
SELECT date_trunc('day', created_at)::date AS day, count(*)::int AS new_users
  FROM public.profiles WHERE created_at >= now() - interval '90 days'
 GROUP BY 1 ORDER BY 1;

CREATE OR REPLACE VIEW public.analytics_membership_flow WITH (security_invoker=true) AS
SELECT date_trunc('week', created_at)::date AS week, business_id,
       count(*) FILTER (WHERE status::text='active')::int AS joined,
       count(*) FILTER (WHERE status::text IN ('inactive','suspended'))::int AS lost
  FROM public.members WHERE created_at >= now() - interval '180 days'
 GROUP BY 1,2 ORDER BY 1;

CREATE OR REPLACE VIEW public.analytics_space_utilization WITH (security_invoker=true) AS
SELECT date_trunc('week', b.start_time)::date AS week, b.space_id,
       sum(extract(epoch FROM (b.end_time - b.start_time))/3600.0)::numeric(10,2) AS booked_hours
  FROM public.bookings b
 WHERE b.start_time >= now() - interval '90 days'
   AND b.status IN ('confirmed','pending')
 GROUP BY 1,2 ORDER BY 1;

CREATE OR REPLACE VIEW public.analytics_ticket_velocity WITH (security_invoker=true) AS
SELECT date_trunc('day', t.created_at)::date AS day, t.event_id, count(*)::int AS tickets_sold
  FROM public.event_tickets t WHERE t.created_at >= now() - interval '90 days'
 GROUP BY 1,2 ORDER BY 1;

CREATE OR REPLACE VIEW public.analytics_revenue_streams WITH (security_invoker=true) AS
SELECT date_trunc('day', so.created_at)::date AS day, so.business_id,
       sum(coalesce(so.amount_total,0))::numeric(12,2) AS gross_cents
  FROM public.stripe_orders so
 WHERE so.created_at >= now() - interval '90 days'
   AND so.status = 'completed'
 GROUP BY 1,2 ORDER BY 1;

CREATE OR REPLACE VIEW public.analytics_staff_performance WITH (security_invoker=true) AS
SELECT s.id AS staff_id, s.user_id, s.role,
       count(DISTINCT sh.id)::int AS shifts_scheduled,
       count(DISTINCT a.event_id)::int AS events_hosted
  FROM public.staff_members s
  LEFT JOIN public.staff_shifts sh
         ON sh.user_id = s.user_id AND sh.business_id = s.business_id
        AND sh.start_time >= now() - interval '90 days'
  LEFT JOIN public.staff_event_assignments a
         ON a.user_id = s.user_id AND a.business_id = s.business_id
 GROUP BY s.id, s.user_id, s.role;

GRANT SELECT ON public.analytics_user_growth, public.analytics_membership_flow,
               public.analytics_space_utilization, public.analytics_ticket_velocity,
               public.analytics_revenue_streams, public.analytics_staff_performance TO authenticated;

DO $$ BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.messages;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.notifications;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
