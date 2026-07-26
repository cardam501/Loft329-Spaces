
-- Unified module-enabled check combining business_modules + feature_overrides + package_features,
-- with alias normalization to match the client-side useModuleEnabled logic.
CREATE OR REPLACE FUNCTION public.business_module_enabled(_business_id uuid, _module_key text)
RETURNS boolean
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  keys text[];
  k text;
  bm_val boolean;
  override jsonb;
  pkg uuid;
  pf_val boolean;
BEGIN
  IF _business_id IS NULL OR _module_key IS NULL OR _module_key = '' THEN
    RETURN true;
  END IF;

  keys := CASE lower(_module_key)
    WHEN 'messaging'  THEN ARRAY['messaging','chat','live_chat']
    WHEN 'live_chat'  THEN ARRAY['live_chat','chat','messaging']
    WHEN 'chat'       THEN ARRAY['chat','messaging','live_chat']
    WHEN 'memberships' THEN ARRAY['memberships','membership']
    WHEN 'membership'  THEN ARRAY['membership','memberships']
    WHEN 'bookings'   THEN ARRAY['bookings','booking']
    WHEN 'booking'    THEN ARRAY['booking','bookings']
    ELSE ARRAY[lower(_module_key)]
  END;

  -- 1) business_modules explicit rows
  SELECT bool_or(enabled) INTO bm_val
    FROM public.business_modules
   WHERE business_id = _business_id
     AND lower(module_key) = ANY(keys);
  IF bm_val IS TRUE  THEN RETURN true;  END IF;

  -- 2) businesses.feature_overrides (jsonb)
  SELECT feature_overrides, package_id INTO override, pkg
    FROM public.businesses WHERE id = _business_id;
  IF override IS NOT NULL THEN
    FOREACH k IN ARRAY keys LOOP
      IF override ? k AND COALESCE((override->>k)::boolean, false) THEN
        RETURN true;
      END IF;
    END LOOP;
  END IF;

  -- 3) package_features fallback
  IF pkg IS NOT NULL THEN
    SELECT bool_or(enabled) INTO pf_val
      FROM public.package_features
     WHERE package_id = pkg
       AND lower(feature_key) = ANY(keys);
    IF pf_val IS TRUE THEN RETURN true; END IF;
  END IF;

  -- If nothing anywhere records this module, treat as disabled.
  RETURN false;
END;
$$;

GRANT EXECUTE ON FUNCTION public.business_module_enabled(uuid, text) TO authenticated, anon, service_role;

-- Generic trigger factory: enforce_module_enabled('bookings') reads NEW.business_id.
CREATE OR REPLACE FUNCTION public.enforce_module_bookings()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
  IF NEW.business_id IS NOT NULL AND NOT public.business_module_enabled(NEW.business_id, 'bookings') THEN
    RAISE EXCEPTION 'Bookings module is not enabled for this business' USING ERRCODE='P0001';
  END IF; RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.enforce_module_events()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
  IF NEW.business_id IS NOT NULL AND NOT public.business_module_enabled(NEW.business_id, 'events') THEN
    RAISE EXCEPTION 'Events module is not enabled for this business' USING ERRCODE='P0001';
  END IF; RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.enforce_module_messaging()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
  IF NEW.business_id IS NOT NULL AND NOT public.business_module_enabled(NEW.business_id, 'messaging') THEN
    RAISE EXCEPTION 'Messaging module is not enabled for this business' USING ERRCODE='P0001';
  END IF; RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.enforce_module_messaging_via_thread()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_biz uuid;
BEGIN
  SELECT business_id INTO v_biz FROM public.message_threads WHERE id = NEW.thread_id;
  IF v_biz IS NOT NULL AND NOT public.business_module_enabled(v_biz, 'messaging') THEN
    RAISE EXCEPTION 'Messaging module is not enabled for this business' USING ERRCODE='P0001';
  END IF; RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.enforce_module_membership()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
  IF NEW.business_id IS NOT NULL AND NOT public.business_module_enabled(NEW.business_id, 'memberships') THEN
    RAISE EXCEPTION 'Membership module is not enabled for this business' USING ERRCODE='P0001';
  END IF; RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.enforce_module_staff()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
  IF NEW.business_id IS NOT NULL AND NOT public.business_module_enabled(NEW.business_id, 'staff') THEN
    RAISE EXCEPTION 'Staff module is not enabled for this business' USING ERRCODE='P0001';
  END IF; RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.enforce_module_spaces()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
  IF NEW.business_id IS NOT NULL AND NOT public.business_module_enabled(NEW.business_id, 'bookings') THEN
    RAISE EXCEPTION 'Spaces/Bookings module is not enabled for this business' USING ERRCODE='P0001';
  END IF; RETURN NEW;
END $$;

-- Attach BEFORE INSERT triggers (drop first for idempotency).
DROP TRIGGER IF EXISTS trg_module_gate_bookings ON public.bookings;
CREATE TRIGGER trg_module_gate_bookings BEFORE INSERT ON public.bookings
  FOR EACH ROW EXECUTE FUNCTION public.enforce_module_bookings();

DROP TRIGGER IF EXISTS trg_module_gate_events ON public.events;
CREATE TRIGGER trg_module_gate_events BEFORE INSERT ON public.events
  FOR EACH ROW EXECUTE FUNCTION public.enforce_module_events();

DROP TRIGGER IF EXISTS trg_module_gate_event_tickets ON public.event_tickets;
CREATE TRIGGER trg_module_gate_event_tickets BEFORE INSERT ON public.event_tickets
  FOR EACH ROW EXECUTE FUNCTION public.enforce_module_events();

DROP TRIGGER IF EXISTS trg_module_gate_event_messages ON public.event_messages;
CREATE TRIGGER trg_module_gate_event_messages BEFORE INSERT ON public.event_messages
  FOR EACH ROW EXECUTE FUNCTION public.enforce_module_events();

DROP TRIGGER IF EXISTS trg_module_gate_message_threads ON public.message_threads;
CREATE TRIGGER trg_module_gate_message_threads BEFORE INSERT ON public.message_threads
  FOR EACH ROW EXECUTE FUNCTION public.enforce_module_messaging();

DROP TRIGGER IF EXISTS trg_module_gate_chat_messages ON public.chat_messages;
CREATE TRIGGER trg_module_gate_chat_messages BEFORE INSERT ON public.chat_messages
  FOR EACH ROW EXECUTE FUNCTION public.enforce_module_messaging();

DROP TRIGGER IF EXISTS trg_module_gate_messages ON public.messages;
CREATE TRIGGER trg_module_gate_messages BEFORE INSERT ON public.messages
  FOR EACH ROW EXECUTE FUNCTION public.enforce_module_messaging_via_thread();

DROP TRIGGER IF EXISTS trg_module_gate_members ON public.members;
CREATE TRIGGER trg_module_gate_members BEFORE INSERT ON public.members
  FOR EACH ROW EXECUTE FUNCTION public.enforce_module_membership();

DROP TRIGGER IF EXISTS trg_module_gate_membership_types ON public.membership_types;
CREATE TRIGGER trg_module_gate_membership_types BEFORE INSERT ON public.membership_types
  FOR EACH ROW EXECUTE FUNCTION public.enforce_module_membership();

DROP TRIGGER IF EXISTS trg_module_gate_staff_members ON public.staff_members;
CREATE TRIGGER trg_module_gate_staff_members BEFORE INSERT ON public.staff_members
  FOR EACH ROW EXECUTE FUNCTION public.enforce_module_staff();

DROP TRIGGER IF EXISTS trg_module_gate_staff_shifts ON public.staff_shifts;
CREATE TRIGGER trg_module_gate_staff_shifts BEFORE INSERT ON public.staff_shifts
  FOR EACH ROW EXECUTE FUNCTION public.enforce_module_staff();

DROP TRIGGER IF EXISTS trg_module_gate_staff_availability ON public.staff_availability;
CREATE TRIGGER trg_module_gate_staff_availability BEFORE INSERT ON public.staff_availability
  FOR EACH ROW EXECUTE FUNCTION public.enforce_module_staff();

DROP TRIGGER IF EXISTS trg_module_gate_staff_time_off ON public.staff_time_off;
CREATE TRIGGER trg_module_gate_staff_time_off BEFORE INSERT ON public.staff_time_off
  FOR EACH ROW EXECUTE FUNCTION public.enforce_module_staff();

DROP TRIGGER IF EXISTS trg_module_gate_staff_event_assignments ON public.staff_event_assignments;
CREATE TRIGGER trg_module_gate_staff_event_assignments BEFORE INSERT ON public.staff_event_assignments
  FOR EACH ROW EXECUTE FUNCTION public.enforce_module_staff();

DROP TRIGGER IF EXISTS trg_module_gate_spaces ON public.spaces;
CREATE TRIGGER trg_module_gate_spaces BEFORE INSERT ON public.spaces
  FOR EACH ROW EXECUTE FUNCTION public.enforce_module_spaces();
