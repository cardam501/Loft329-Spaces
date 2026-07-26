
-- Phase 5 Part 2: Enforce tenant isolation via RESTRICTIVE RLS policy.
--
-- A RESTRICTIVE policy is AND-ed with all existing permissive policies, so
-- this layers on top of the current role-based rules without rewriting them.
--
-- Semantics:
--   - If no x-tenant-id header is present, current_tenant_id() returns NULL
--     and the check passes (preserves existing behavior for webhooks,
--     service-role jobs, and any caller that hasn't opted into tenant
--     scoping yet).
--   - If a header IS present, the row's business_id MUST match. Cross-tenant
--     reads/writes are blocked at the database, not just the client.

DO $$
DECLARE
  tbl TEXT;
  tables TEXT[] := ARRAY[
    'profiles','spaces','bookings','members','membership_types',
    'events','event_tickets','chat_messages','event_messages',
    'notifications','billing','applications','pricing_rules',
    'app_roles','stripe_customers','stripe_orders','stripe_subscriptions'
  ];
  policy_name TEXT := 'tenant_isolation';
BEGIN
  FOREACH tbl IN ARRAY tables LOOP
    IF NOT EXISTS (
      SELECT 1 FROM information_schema.tables
      WHERE table_schema='public' AND table_name=tbl
    ) THEN
      CONTINUE;
    END IF;

    -- Drop and recreate so re-running the migration is safe.
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', policy_name, tbl);

    EXECUTE format($p$
      CREATE POLICY %I ON public.%I
      AS RESTRICTIVE
      FOR ALL
      TO anon, authenticated
      USING (
        public.current_tenant_id() IS NULL
        OR business_id = public.current_tenant_id()
      )
      WITH CHECK (
        public.current_tenant_id() IS NULL
        OR business_id = public.current_tenant_id()
      )
    $p$, policy_name, tbl);
  END LOOP;
END $$;
