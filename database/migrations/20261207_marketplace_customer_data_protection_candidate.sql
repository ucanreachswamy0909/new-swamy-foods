-- =============================================================================
-- SWAMY FOODS — ENTERPRISE MARKETPLACE CUSTOMER DATA PROTECTION CANDIDATE SQL
-- File: database/migrations/20261207_marketplace_customer_data_protection_candidate.sql
--
-- SAFETY & GOVERNANCE:
--   - Additive, idempotent, single-transaction candidate migration.
--   - NEVER execute directly on Production without first:
--       1. Running `20261207_customer_privacy_rls_audit_readonly.sql` on Staging & Production.
--       2. Testing this file on Staging Supabase.
--       3. Obtaining explicit owner approval before Production execution.
--   - Does NOT drop, rename, or alter existing columns or tables destructively.
--   - Does NOT modify any `20261206_*` migration file.
--
-- IMPORTANT SCHEMA HONESTY NOTE — `public.profiles`:
--   No local migration in this repository defines `public.profiles`, and application
--   code does not query `public.profiles` directly (`public.sf_profiles` is used).
--   Therefore, this candidate migration intentionally DOES NOT guess an owner column
--   (`id` vs `user_id`) on `public.profiles`. Inspect `public.profiles` first via
--   `20261207_customer_privacy_rls_audit_readonly.sql` before writing any policy on it.
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 1. HARDEN `public.sf_profiles` (Verified columns: user_id, role, is_active)
--    Non-recursive self-read policy so authenticated users read ONLY their own
--    row (avoiding PostgreSQL RLS recursion). Admin APIs use `service_role`.
-- -----------------------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('public.sf_profiles') IS NOT NULL
     AND EXISTS (
       SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'public'
         AND table_name = 'sf_profiles'
         AND column_name = 'user_id'
     )
  THEN
    ALTER TABLE public.sf_profiles ENABLE ROW LEVEL SECURITY;

    REVOKE ALL ON TABLE public.sf_profiles FROM PUBLIC, anon, authenticated;
    GRANT SELECT ON TABLE public.sf_profiles TO authenticated;
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sf_profiles TO service_role;

    IF NOT EXISTS (
      SELECT 1 FROM pg_policies
      WHERE schemaname = 'public'
        AND tablename = 'sf_profiles'
        AND policyname = 'sf_profiles_self_select_only'
    ) THEN
      CREATE POLICY sf_profiles_self_select_only
        ON public.sf_profiles
        FOR SELECT
        TO authenticated
        USING (user_id = auth.uid());
    END IF;
  END IF;
END $$;

-- -----------------------------------------------------------------------------
-- 2. HARDEN `public.sf_audit_events` (Admin-only reads; sellers get 0 rows)
-- -----------------------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('public.sf_audit_events') IS NOT NULL THEN
    ALTER TABLE public.sf_audit_events ENABLE ROW LEVEL SECURITY;

    REVOKE ALL ON TABLE public.sf_audit_events FROM PUBLIC, anon, authenticated;
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sf_audit_events TO service_role;

    IF NOT EXISTS (
      SELECT 1 FROM pg_policies
      WHERE schemaname = 'public'
        AND tablename = 'sf_audit_events'
        AND policyname = 'sf_audit_events_admin_select_only'
    ) THEN
      CREATE POLICY sf_audit_events_admin_select_only
        ON public.sf_audit_events
        FOR SELECT
        TO authenticated
        USING (
          EXISTS (
            SELECT 1 FROM public.sf_profiles p
            WHERE p.user_id = auth.uid()
              AND p.role = 'admin'
              AND p.is_active = true
          )
        );
    END IF;
  END IF;
END $$;

-- -----------------------------------------------------------------------------
-- 3. HARDEN `public.addresses` (ONLY if table AND `user_id` column are verified)
--    Blocks any seller or other customer from reading saved customer addresses
--    directly via Supabase JWT.
-- -----------------------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('public.addresses') IS NOT NULL
     AND EXISTS (
       SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'public'
         AND table_name = 'addresses'
         AND column_name = 'user_id'
     )
  THEN
    ALTER TABLE public.addresses ENABLE ROW LEVEL SECURITY;

    REVOKE ALL ON TABLE public.addresses FROM PUBLIC, anon, authenticated;
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.addresses TO service_role;

    IF NOT EXISTS (
      SELECT 1 FROM pg_policies
      WHERE schemaname = 'public'
        AND tablename = 'addresses'
        AND policyname = 'sf_addresses_owner_select'
    ) THEN
      CREATE POLICY sf_addresses_owner_select
        ON public.addresses
        FOR SELECT
        TO authenticated
        USING (user_id = auth.uid());
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM pg_policies
      WHERE schemaname = 'public'
        AND tablename = 'addresses'
        AND policyname = 'sf_addresses_admin_select'
    ) THEN
      CREATE POLICY sf_addresses_admin_select
        ON public.addresses
        FOR SELECT
        TO authenticated
        USING (
          EXISTS (
            SELECT 1 FROM public.sf_profiles p
            WHERE p.user_id = auth.uid()
              AND p.role = 'admin'
              AND p.is_active = true
          )
        );
    END IF;
  END IF;
END $$;

-- -----------------------------------------------------------------------------
-- 4. HARDEN `public.orders` (ONLY if table AND `user_id` column are verified)
--    Prevents authenticated Business Partners from reading `public.orders`
--    (which contains customer_mobile, full address, and payment fields) via
--    direct Supabase JWT calls. Customers read only their own orders; Admins
--    retain full access; sellers read ONLY their isolated `sf_seller_suborders`
--    through the allowlisted Next.js API.
-- -----------------------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('public.orders') IS NOT NULL
     AND EXISTS (
       SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'public'
         AND table_name = 'orders'
         AND column_name = 'user_id'
     )
  THEN
    ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;

    REVOKE ALL ON TABLE public.orders FROM PUBLIC, anon, authenticated;
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.orders TO service_role;

    IF NOT EXISTS (
      SELECT 1 FROM pg_policies
      WHERE schemaname = 'public'
        AND tablename = 'orders'
        AND policyname = 'sf_orders_customer_owner_select'
    ) THEN
      CREATE POLICY sf_orders_customer_owner_select
        ON public.orders
        FOR SELECT
        TO authenticated
        USING (user_id = auth.uid());
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM pg_policies
      WHERE schemaname = 'public'
        AND tablename = 'orders'
        AND policyname = 'sf_orders_admin_select'
    ) THEN
      CREATE POLICY sf_orders_admin_select
        ON public.orders
        FOR SELECT
        TO authenticated
        USING (
          EXISTS (
            SELECT 1 FROM public.sf_profiles p
            WHERE p.user_id = auth.uid()
              AND p.role = 'admin'
              AND p.is_active = true
          )
        );
    END IF;
  END IF;
END $$;

-- -----------------------------------------------------------------------------
-- 5. VERIFY & REINFORCE LEAST-PRIVILEGE GRANTS ON SENSITIVE MARKETPLACE TABLES
--    (`sf_refunds`, `sf_shipments`, `sf_notification_events`, `sf_partner_activity_logs`)
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'sf_refunds',
    'sf_shipments',
    'sf_notification_events',
    'sf_partner_activity_logs'
  ]
  LOOP
    IF to_regclass('public.' || tbl) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tbl);
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon, authenticated', tbl);
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO service_role', tbl);
    END IF;
  END LOOP;
END $$;

-- -----------------------------------------------------------------------------
-- 6. ADDITIVE COLUMNS ON `public.sf_partners` FOR VERSIONED DATA-PROTECTION
--    & ANTI-SOLICITATION AGREEMENT ACCEPTANCE
-- -----------------------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('public.sf_partners') IS NOT NULL THEN
    ALTER TABLE public.sf_partners
      ADD COLUMN IF NOT EXISTS data_protection_policy_version TEXT,
      ADD COLUMN IF NOT EXISTS data_protection_accepted_at TIMESTAMPTZ;
  END IF;
END $$;

-- -----------------------------------------------------------------------------
-- 7. ADMIN-ONLY PRIVACY INCIDENTS & PROPORTIONATE ENFORCEMENT TABLE
--    (`public.sf_partner_privacy_incidents`)
--    Tracks Warning -> Investigation -> Suspension -> Termination with evidence.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.sf_partner_privacy_incidents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_user_id UUID NOT NULL,
  partner_id UUID,
  action_taken TEXT NOT NULL CHECK (
    action_taken IN ('warning', 'investigation', 'suspension', 'termination')
  ),
  severity TEXT NOT NULL DEFAULT 'medium' CHECK (
    severity IN ('low', 'medium', 'high', 'critical')
  ),
  reason TEXT NOT NULL,
  evidence_summary TEXT,
  related_order_id TEXT,
  actor_admin_id UUID,
  actor_admin_email TEXT,
  status TEXT NOT NULL DEFAULT 'recorded' CHECK (
    status IN ('open', 'recorded', 'enforced', 'resolved', 'appealed')
  ),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_sf_partner_privacy_incidents_partner
  ON public.sf_partner_privacy_incidents (partner_user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_sf_partner_privacy_incidents_action
  ON public.sf_partner_privacy_incidents (action_taken, created_at DESC);

ALTER TABLE public.sf_partner_privacy_incidents ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS sf_partner_privacy_incidents_admin_all
  ON public.sf_partner_privacy_incidents;
CREATE POLICY sf_partner_privacy_incidents_admin_all
  ON public.sf_partner_privacy_incidents
  FOR ALL
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.sf_profiles p
      WHERE p.user_id = auth.uid()
        AND p.role = 'admin'
        AND p.is_active = true
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.sf_profiles p
      WHERE p.user_id = auth.uid()
        AND p.role = 'admin'
        AND p.is_active = true
    )
  );

REVOKE ALL ON TABLE public.sf_partner_privacy_incidents FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sf_partner_privacy_incidents TO service_role;

-- -----------------------------------------------------------------------------
-- 8. COMPOSITE INDEX ON `sf_partner_activity_logs` FOR SECURITY CENTRE QUERIES
-- -----------------------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('public.sf_partner_activity_logs') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_sf_partner_activity_logs_partner_event
      ON public.sf_partner_activity_logs (partner_user_id, event_type, created_at DESC);
  END IF;
END $$;

-- -----------------------------------------------------------------------------
-- 9. SECURITY DEFINER FUNCTION SEARCH_PATH & EXECUTE PRIVILEGE HARDENING
--    Locks search_path on any `public.sf_*` SECURITY DEFINER function and
--    revokes unnecessary `PUBLIC` / `anon` execute grants.
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  fn RECORD;
BEGIN
  FOR fn IN
    SELECT
      p.oid,
      p.proname,
      pg_get_function_identity_arguments(p.oid) AS args
    FROM pg_catalog.pg_proc p
    JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.prosecdef = true
      AND p.proname LIKE 'sf_%'
  LOOP
    BEGIN
      EXECUTE format(
        'ALTER FUNCTION public.%I(%s) SET search_path = public, pg_temp',
        fn.proname,
        fn.args
      );
      EXECUTE format(
        'REVOKE EXECUTE ON FUNCTION public.%I(%s) FROM PUBLIC, anon',
        fn.proname,
        fn.args
      );
    EXCEPTION
      WHEN insufficient_privilege THEN
        NULL;
    END;
  END LOOP;
END $$;

COMMIT;
