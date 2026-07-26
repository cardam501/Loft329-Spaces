-- =========================================================
-- ENUMS
-- =========================================================
CREATE TYPE public.app_role AS ENUM ('admin', 'member');

CREATE TYPE public.membership_status AS ENUM ('active', 'pending', 'inactive', 'suspended');

CREATE TYPE public.booking_status AS ENUM ('confirmed', 'cancelled', 'completed', 'pending');

CREATE TYPE public.privacy_mode AS ENUM ('shared', 'partial', 'full');

CREATE TYPE public.space_type AS ENUM ('studio', 'office');

-- =========================================================
-- profiles
-- =========================================================
CREATE TABLE public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  first_name TEXT NOT NULL DEFAULT '',
  last_name TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL,
  phone TEXT,
  avatar_url TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

-- =========================================================
-- app_roles (separate from profiles to prevent privilege escalation)
-- =========================================================
CREATE TABLE public.app_roles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role public.app_role NOT NULL DEFAULT 'member',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(user_id, role)
);
ALTER TABLE public.app_roles ENABLE ROW LEVEL SECURITY;

-- security-definer role check
CREATE OR REPLACE FUNCTION public.has_role(_user_id UUID, _role public.app_role)
RETURNS BOOLEAN
LANGUAGE SQL STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.app_roles WHERE user_id = _user_id AND role = _role
  )
$$;

-- =========================================================
-- membership_types
-- =========================================================
CREATE TABLE public.membership_types (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL UNIQUE,
  monthly_fee NUMERIC NOT NULL DEFAULT 0,
  hours_included INTEGER NOT NULL DEFAULT 0,
  overage_rate NUMERIC NOT NULL DEFAULT 0,
  allows_collaborative BOOLEAN NOT NULL DEFAULT false,
  description TEXT,
  display_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.membership_types ENABLE ROW LEVEL SECURITY;

-- =========================================================
-- members
-- =========================================================
CREATE TABLE public.members (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE,
  membership_type_id UUID REFERENCES public.membership_types(id),
  status public.membership_status NOT NULL DEFAULT 'pending',
  hours_used_this_month NUMERIC NOT NULL DEFAULT 0,
  hours_period_start DATE NOT NULL DEFAULT CURRENT_DATE,
  agreement_start_date DATE,
  agreement_end_date DATE,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.members ENABLE ROW LEVEL SECURITY;

-- =========================================================
-- spaces
-- =========================================================
CREATE TABLE public.spaces (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT,
  type public.space_type NOT NULL,
  capacity INTEGER NOT NULL DEFAULT 1,
  base_hourly_rate NUMERIC NOT NULL DEFAULT 0,
  allows_collaborative BOOLEAN NOT NULL DEFAULT false,
  restricted_to_membership_id UUID REFERENCES public.membership_types(id),
  is_active BOOLEAN NOT NULL DEFAULT true,
  display_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.spaces ENABLE ROW LEVEL SECURITY;

-- =========================================================
-- pricing_rules (configurable matrix)
-- =========================================================
CREATE TABLE public.pricing_rules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  space_id TEXT REFERENCES public.spaces(id) ON DELETE CASCADE,
  membership_type_id UUID REFERENCES public.membership_types(id) ON DELETE CASCADE,
  privacy_mode public.privacy_mode,
  hourly_rate NUMERIC NOT NULL DEFAULT 0,
  privacy_addon NUMERIC NOT NULL DEFAULT 0,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.pricing_rules ENABLE ROW LEVEL SECURITY;

-- =========================================================
-- booking_policies (single-row config, key/value)
-- =========================================================
CREATE TABLE public.booking_policies (
  key TEXT PRIMARY KEY,
  value JSONB NOT NULL,
  description TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.booking_policies ENABLE ROW LEVEL SECURITY;

-- =========================================================
-- bookings
-- =========================================================
CREATE TABLE public.bookings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  space_id TEXT NOT NULL REFERENCES public.spaces(id),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT,
  start_time TIMESTAMPTZ NOT NULL,
  end_time TIMESTAMPTZ NOT NULL,
  privacy_mode public.privacy_mode NOT NULL DEFAULT 'shared',
  attendees INTEGER NOT NULL DEFAULT 1,
  is_event BOOLEAN NOT NULL DEFAULT false,
  status public.booking_status NOT NULL DEFAULT 'confirmed',
  hourly_rate NUMERIC NOT NULL DEFAULT 0,
  privacy_addon NUMERIC NOT NULL DEFAULT 0,
  cleaning_fee NUMERIC NOT NULL DEFAULT 0,
  total_amount NUMERIC NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT bookings_time_valid CHECK (end_time > start_time)
);
ALTER TABLE public.bookings ENABLE ROW LEVEL SECURITY;

CREATE INDEX bookings_space_time_idx ON public.bookings(space_id, start_time, end_time);
CREATE INDEX bookings_user_idx ON public.bookings(user_id);

-- =========================================================
-- collaborative_sessions
-- =========================================================
CREATE TABLE public.collaborative_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  space_id TEXT NOT NULL REFERENCES public.spaces(id),
  check_in_time TIMESTAMPTZ NOT NULL DEFAULT now(),
  check_out_time TIMESTAMPTZ,
  party_size INTEGER NOT NULL DEFAULT 1,
  with_immediate_family BOOLEAN NOT NULL DEFAULT false,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.collaborative_sessions ENABLE ROW LEVEL SECURITY;

-- =========================================================
-- notifications
-- =========================================================
CREATE TABLE public.notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'info',
  is_read BOOLEAN NOT NULL DEFAULT false,
  action_url TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;

-- =========================================================
-- updated_at trigger function
-- =========================================================
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

CREATE TRIGGER profiles_updated BEFORE UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER members_updated BEFORE UPDATE ON public.members FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER spaces_updated BEFORE UPDATE ON public.spaces FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER bookings_updated BEFORE UPDATE ON public.bookings FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- =========================================================
-- Auto-create profile + member row on signup
-- =========================================================
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  default_membership UUID;
BEGIN
  INSERT INTO public.profiles (id, email, first_name, last_name, phone)
  VALUES (
    NEW.id,
    NEW.email,
    COALESCE(NEW.raw_user_meta_data->>'first_name', ''),
    COALESCE(NEW.raw_user_meta_data->>'last_name', ''),
    NEW.raw_user_meta_data->>'phone'
  );

  INSERT INTO public.app_roles (user_id, role) VALUES (NEW.id, 'member');

  SELECT id INTO default_membership FROM public.membership_types WHERE name = 'Non-Member' LIMIT 1;

  INSERT INTO public.members (user_id, membership_type_id, status)
  VALUES (NEW.id, default_membership, 'pending');

  RETURN NEW;
END;
$$;

CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- =========================================================
-- Booking validation trigger (conflicts + privacy + cap)
-- =========================================================
CREATE OR REPLACE FUNCTION public.validate_booking()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  conflict_count INT;
  studio_b_full_count INT;
BEGIN
  -- 1. Time slot validity (start at :00 or :30)
  IF EXTRACT(MINUTE FROM NEW.start_time) NOT IN (0, 30) THEN
    RAISE EXCEPTION 'Bookings must start at :00 or :30';
  END IF;

  -- 2. Minimum 1 hour
  IF NEW.end_time - NEW.start_time < INTERVAL '1 hour' THEN
    RAISE EXCEPTION 'Bookings must be at least 1 hour';
  END IF;

  -- 3. No overlap on same space
  SELECT COUNT(*) INTO conflict_count
  FROM public.bookings b
  WHERE b.space_id = NEW.space_id
    AND b.status = 'confirmed'
    AND b.id <> COALESCE(NEW.id, '00000000-0000-0000-0000-000000000000'::uuid)
    AND tstzrange(b.start_time, b.end_time, '[)') && tstzrange(NEW.start_time, NEW.end_time, '[)');

  IF conflict_count > 0 THEN
    RAISE EXCEPTION 'Booking conflicts with an existing reservation in this space';
  END IF;

  -- 4. Privacy blocking — Studio B in full privacy mode blocks Office A & Office B
  IF NEW.space_id IN ('office-a', 'office-b') THEN
    SELECT COUNT(*) INTO studio_b_full_count
    FROM public.bookings b
    WHERE b.space_id = 'studio-b'
      AND b.privacy_mode = 'full'
      AND b.status = 'confirmed'
      AND tstzrange(b.start_time, b.end_time, '[)') && tstzrange(NEW.start_time, NEW.end_time, '[)');

    IF studio_b_full_count > 0 THEN
      RAISE EXCEPTION 'This space is blocked because Studio B is booked in full privacy mode during this time';
    END IF;
  END IF;

  -- 5. Studio B full privacy blocks if offices already booked in window
  IF NEW.space_id = 'studio-b' AND NEW.privacy_mode = 'full' THEN
    SELECT COUNT(*) INTO studio_b_full_count
    FROM public.bookings b
    WHERE b.space_id IN ('office-a', 'office-b')
      AND b.status = 'confirmed'
      AND tstzrange(b.start_time, b.end_time, '[)') && tstzrange(NEW.start_time, NEW.end_time, '[)');

    IF studio_b_full_count > 0 THEN
      RAISE EXCEPTION 'Cannot book Studio B in full privacy mode: an office is already booked during this time';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER bookings_validate
  BEFORE INSERT OR UPDATE ON public.bookings
  FOR EACH ROW EXECUTE FUNCTION public.validate_booking();

-- =========================================================
-- Member cap enforcement
-- =========================================================
CREATE OR REPLACE FUNCTION public.enforce_member_cap()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  active_count INT;
  cap INT;
BEGIN
  IF NEW.status = 'active' AND (TG_OP = 'INSERT' OR OLD.status <> 'active') THEN
    SELECT COALESCE((value->>'limit')::INT, 100) INTO cap
    FROM public.booking_policies WHERE key = 'active_member_cap';
    IF cap IS NULL THEN cap := 100; END IF;

    SELECT COUNT(*) INTO active_count FROM public.members WHERE status = 'active';

    IF active_count >= cap THEN
      RAISE EXCEPTION 'Active member cap reached (%) — admin override required', cap;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER members_cap BEFORE INSERT OR UPDATE OF status ON public.members
  FOR EACH ROW EXECUTE FUNCTION public.enforce_member_cap();

-- =========================================================
-- RLS POLICIES
-- =========================================================

-- profiles
CREATE POLICY profiles_select_own ON public.profiles FOR SELECT TO authenticated USING (auth.uid() = id OR public.has_role(auth.uid(), 'admin'));
CREATE POLICY profiles_update_own ON public.profiles FOR UPDATE TO authenticated USING (auth.uid() = id OR public.has_role(auth.uid(), 'admin'));
CREATE POLICY profiles_admin_all ON public.profiles FOR ALL TO authenticated USING (public.has_role(auth.uid(), 'admin'));

-- app_roles (read own; admin manages)
CREATE POLICY roles_select_own ON public.app_roles FOR SELECT TO authenticated USING (user_id = auth.uid() OR public.has_role(auth.uid(), 'admin'));
CREATE POLICY roles_admin_all ON public.app_roles FOR ALL TO authenticated USING (public.has_role(auth.uid(), 'admin'));

-- membership_types (any signed-in can read; admin writes)
CREATE POLICY mt_read ON public.membership_types FOR SELECT TO authenticated USING (true);
CREATE POLICY mt_admin ON public.membership_types FOR ALL TO authenticated USING (public.has_role(auth.uid(), 'admin'));

-- members
CREATE POLICY members_select_own ON public.members FOR SELECT TO authenticated USING (user_id = auth.uid() OR public.has_role(auth.uid(), 'admin'));
CREATE POLICY members_update_own ON public.members FOR UPDATE TO authenticated USING (user_id = auth.uid() OR public.has_role(auth.uid(), 'admin'));
CREATE POLICY members_admin_all ON public.members FOR ALL TO authenticated USING (public.has_role(auth.uid(), 'admin'));

-- spaces
CREATE POLICY spaces_read ON public.spaces FOR SELECT TO authenticated USING (true);
CREATE POLICY spaces_admin ON public.spaces FOR ALL TO authenticated USING (public.has_role(auth.uid(), 'admin'));

-- pricing_rules
CREATE POLICY pricing_read ON public.pricing_rules FOR SELECT TO authenticated USING (true);
CREATE POLICY pricing_admin ON public.pricing_rules FOR ALL TO authenticated USING (public.has_role(auth.uid(), 'admin'));

-- booking_policies
CREATE POLICY policies_read ON public.booking_policies FOR SELECT TO authenticated USING (true);
CREATE POLICY policies_admin ON public.booking_policies FOR ALL TO authenticated USING (public.has_role(auth.uid(), 'admin'));

-- bookings
CREATE POLICY bookings_read_all ON public.bookings FOR SELECT TO authenticated USING (true);
CREATE POLICY bookings_insert_own ON public.bookings FOR INSERT TO authenticated WITH CHECK (user_id = auth.uid() OR public.has_role(auth.uid(), 'admin'));
CREATE POLICY bookings_update_own ON public.bookings FOR UPDATE TO authenticated USING (user_id = auth.uid() OR public.has_role(auth.uid(), 'admin'));
CREATE POLICY bookings_admin_delete ON public.bookings FOR DELETE TO authenticated USING (public.has_role(auth.uid(), 'admin'));

-- collaborative_sessions
CREATE POLICY collab_select_own ON public.collaborative_sessions FOR SELECT TO authenticated USING (user_id = auth.uid() OR public.has_role(auth.uid(), 'admin'));
CREATE POLICY collab_insert_own ON public.collaborative_sessions FOR INSERT TO authenticated WITH CHECK (user_id = auth.uid());
CREATE POLICY collab_update_own ON public.collaborative_sessions FOR UPDATE TO authenticated USING (user_id = auth.uid() OR public.has_role(auth.uid(), 'admin'));

-- notifications
CREATE POLICY notif_select_own ON public.notifications FOR SELECT TO authenticated USING (user_id = auth.uid());
CREATE POLICY notif_update_own ON public.notifications FOR UPDATE TO authenticated USING (user_id = auth.uid());
CREATE POLICY notif_admin ON public.notifications FOR ALL TO authenticated USING (public.has_role(auth.uid(), 'admin'));

-- =========================================================
-- SEED DATA
-- =========================================================
INSERT INTO public.membership_types (name, monthly_fee, hours_included, overage_rate, allows_collaborative, description, display_order) VALUES
  ('Admin', 0, 0, 0, true, 'Full platform access', 1),
  ('Non-Member', 0, 0, 75, false, 'Pay-as-you-go private booking only', 2),
  ('Philanthropic', 0, 0, 0, true, 'Collaborative shared-access membership', 3),
  ('Entrepreneur', 0, 0, 50, false, 'Standard paid workspace membership', 4),
  ('Pianist', 0, 0, 25, false, 'Pianist-only access including Office B', 5);

INSERT INTO public.spaces (id, name, description, type, capacity, base_hourly_rate, allows_collaborative, display_order) VALUES
  ('studio-a', 'Studio A', 'Main creative studio for content creation, sessions, and events', 'studio', 12, 75, true, 1),
  ('studio-b', 'Studio B', 'Secondary studio with full and partial privacy modes', 'studio', 10, 75, true, 2),
  ('office-a', 'Office A', 'Private office — blocked when Studio B is in full privacy mode', 'office', 4, 10, false, 3);

INSERT INTO public.spaces (id, name, description, type, capacity, base_hourly_rate, allows_collaborative, restricted_to_membership_id, display_order)
SELECT 'office-b', 'Office B', 'Reserved for Pianist members only', 'office', 2, 25, false, mt.id, 4
FROM public.membership_types mt WHERE mt.name = 'Pianist';

INSERT INTO public.booking_policies (key, value, description) VALUES
  ('active_member_cap', '{"limit": 100}', 'Maximum number of active members'),
  ('min_advance_hours', '{"hours": 48}', 'Minimum advance notice for bookings'),
  ('reschedule_window_hours', '{"hours": 72}', 'Minimum hours before start time to reschedule'),
  ('cleaning_fee', '{"amount": 100, "min_attendees": 4, "min_hours": 3}', 'Cleaning fee triggered by attendees or duration'),
  ('privacy_addons', '{"shared": 0, "partial": 25, "full": 50}', 'Privacy mode add-on per hour');