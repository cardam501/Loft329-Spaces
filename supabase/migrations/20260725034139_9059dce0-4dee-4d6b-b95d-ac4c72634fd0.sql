
-- =========================================================================
--  Restrictive RLS: writes require has_custom_permission(..., 'manage').
--  has_custom_permission() returns TRUE for platform_admin + role='admin',
--  so owners/admins are unaffected. Custom-role users need 'manage'.
-- =========================================================================

-- Reusable helper: for a given (table, module), install restrictive
-- INSERT/UPDATE/DELETE policies that require 'manage' on that module
-- for the row's business_id.
CREATE OR REPLACE FUNCTION public._install_manage_guard(_table regclass, _module text)
RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
  tname text := _table::text;
  ins_name text := 'rls_manage_' || _module || '_ins';
  upd_name text := 'rls_manage_' || _module || '_upd';
  del_name text := 'rls_manage_' || _module || '_del';
BEGIN
  EXECUTE format('DROP POLICY IF EXISTS %I ON %s', ins_name, tname);
  EXECUTE format('DROP POLICY IF EXISTS %I ON %s', upd_name, tname);
  EXECUTE format('DROP POLICY IF EXISTS %I ON %s', del_name, tname);

  EXECUTE format(
    'CREATE POLICY %I ON %s AS RESTRICTIVE FOR INSERT TO authenticated
       WITH CHECK (public.has_custom_permission(auth.uid(), business_id, %L, %L))',
    ins_name, tname, _module, 'manage');

  EXECUTE format(
    'CREATE POLICY %I ON %s AS RESTRICTIVE FOR UPDATE TO authenticated
       USING (public.has_custom_permission(auth.uid(), business_id, %L, %L))
       WITH CHECK (public.has_custom_permission(auth.uid(), business_id, %L, %L))',
    upd_name, tname, _module, 'manage', _module, 'manage');

  EXECUTE format(
    'CREATE POLICY %I ON %s AS RESTRICTIVE FOR DELETE TO authenticated
       USING (public.has_custom_permission(auth.uid(), business_id, %L, %L))',
    del_name, tname, _module, 'manage');
END $$;

-- Bookings module
SELECT public._install_manage_guard('public.bookings',           'bookings');
SELECT public._install_manage_guard('public.booking_types',      'bookings');
SELECT public._install_manage_guard('public.booking_policies',   'bookings');

-- Events module
SELECT public._install_manage_guard('public.events',             'events');
SELECT public._install_manage_guard('public.event_tickets',      'events');
SELECT public._install_manage_guard('public.event_messages',     'events');

-- Staff module
SELECT public._install_manage_guard('public.staff_members',        'staff');
SELECT public._install_manage_guard('public.staff_shifts',         'staff');
SELECT public._install_manage_guard('public.staff_availability',   'staff');
SELECT public._install_manage_guard('public.staff_time_off',       'staff');
SELECT public._install_manage_guard('public.staff_event_assignments','staff');

-- Messaging module
SELECT public._install_manage_guard('public.message_threads',    'messaging');

-- Community Chat module
SELECT public._install_manage_guard('public.chat_messages',      'live_chat');

-- Notifications module
SELECT public._install_manage_guard('public.notifications',      'notifications');

-- Members module
SELECT public._install_manage_guard('public.members',            'members');
SELECT public._install_manage_guard('public.member_cap_settings','members');

-- Applications module
SELECT public._install_manage_guard('public.applications',       'applications');

-- Spaces module
SELECT public._install_manage_guard('public.spaces',             'spaces');
SELECT public._install_manage_guard('public.pricing_rules',      'spaces');

-- Memberships module
SELECT public._install_manage_guard('public.membership_types',   'memberships');

DROP FUNCTION public._install_manage_guard(regclass, text);
