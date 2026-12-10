-- =============================================================================
-- SWAMY FOODS — SECURITY AUDIT RLS, GRANTS & PRIVACY HARDENING MIGRATION
-- File: database/migrations/20261210_security_audit_orders_rls_and_privacy_hardening.sql
--
-- Safety Guarantees:
--   * Transactional (BEGIN ... COMMIT) and 100% idempotent (safe to re-run).
--   * ZERO destructive operations (no DROP TABLE, no TRUNCATE, no DELETE,
--     no DISABLE ROW LEVEL SECURITY, no fake/seed data).
--   * Preserves all existing production orders, products, users, settlements,
--     shipments, and marketplace records intact.
--
-- Architecture Decision on `public.orders`:
--   * Repo-wide audit confirmed ZERO browser/client components query `public.orders`
--     directly via the Supabase anon/authenticated client. All reads and writes run
--     strictly server-side via Next.js API routes (`app/api/*`) using `service_role`.
--   * Therefore, keeping `REVOKE ALL ON TABLE public.orders FROM PUBLIC, anon, authenticated`
--     with RLS enabled and `service_role`-only table grants is the strongest
--     production security posture (eliminates direct PostgREST PII exfiltration).
--   * Defense-in-depth RLS policies (`sf_orders_customer_owner_select` and
--     `sf_orders_admin_select`) are also installed WITHOUT granting `authenticated`
--     table SELECT, so even if grants are ever altered in the future, sellers and
--     unrelated users can never read another customer's order row.
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 1. Enforce RLS & least-privilege grants on `public.orders`
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  pol RECORD;
BEGIN
  IF to_regclass('public.orders') IS NOT NULL THEN
    ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;

    -- Keep direct browser/PostgREST access completely revoked for anon & authenticated
    REVOKE ALL ON TABLE public.orders FROM PUBLIC, anon, authenticated;
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.orders TO service_role;

    -- Remove any permissive USING (true) or seller-readable policies if manually added
    FOR pol IN
      SELECT policyname
      FROM pg_policies
      WHERE schemaname = 'public'
        AND tablename = 'orders'
        AND (
          coalesce(qual, '') ~* '^\s*\(?\s*true\s*\)?\s*$'
          OR policyname ILIKE '%seller%'
          OR policyname ILIKE '%partner%'
          OR policyname ILIKE '%public%'
        )
    LOOP
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.orders', pol.policyname);
    END LOOP;

    -- Defense-in-depth customer own-order read policy (effective only if SELECT is ever granted)
    DROP POLICY IF EXISTS sf_orders_customer_owner_select ON public.orders;
    CREATE POLICY sf_orders_customer_owner_select
      ON public.orders
      FOR SELECT
      TO authenticated
      USING (
        auth.uid() IS NOT NULL
        AND user_id IS NOT NULL
        AND user_id = auth.uid()
      );

    -- Defense-in-depth verified active admin read policy
    DROP POLICY IF EXISTS sf_orders_admin_select ON public.orders;
    CREATE POLICY sf_orders_admin_select
      ON public.orders
      FOR SELECT
      TO authenticated
      USING (
        EXISTS (
          SELECT 1
          FROM public.sf_profiles p
          WHERE p.user_id = auth.uid()
            AND p.role = 'admin'
            AND p.is_active = true
        )
      );
  END IF;
END
$$;

-- -----------------------------------------------------------------------------
-- 2. Enforce RLS & least-privilege grants across all 12 marketplace tables +
--    sensitive operational tables WITHOUT breaking Realtime or append-only ACLs
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  tbl TEXT;
  pol RECORD;
  -- Strictly server-side (`service_role` ONLY) tables — zero anon/authenticated table privileges
  service_only_tables TEXT[] := ARRAY[
    'sf_seller_suborders',
    'sf_refunds',
    'sf_shipments',
    'sf_referrals',
    'sf_notification_events',
    'sf_push_subscriptions',
    'sf_audit_events',
    'sf_coupons'
  ];
  -- RLS-protected tables where `authenticated` intentionally holds SELECT ONLY
  -- (e.g., `sf_partner_order_alerts` is required for Supabase Realtime in PartnerOrderAlertBar.tsx;
  --  all writes remain strictly `service_role`-only and every SELECT is guarded by strict RLS)
  rls_select_tables TEXT[] := ARRAY[
    'sf_partners',
    'sf_partner_settlements',
    'sf_seller_price_submissions',
    'sf_partner_documents',
    'sf_partner_order_alerts'
  ];
BEGIN
  FOREACH tbl IN ARRAY service_only_tables LOOP
    IF to_regclass('public.' || tbl) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tbl);
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon, authenticated', tbl);
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO service_role', tbl);

      FOR pol IN
        SELECT policyname
        FROM pg_policies
        WHERE schemaname = 'public'
          AND tablename = tbl
          AND (
            coalesce(qual, '') ~* '^\s*\(?\s*true\s*\)?\s*$'
            OR coalesce(with_check, '') ~* '^\s*\(?\s*true\s*\)?\s*$'
          )
      LOOP
        EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', pol.policyname, tbl);
      END LOOP;
    END IF;
  END LOOP;

  FOREACH tbl IN ARRAY rls_select_tables LOOP
    IF to_regclass('public.' || tbl) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tbl);
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon, authenticated', tbl);
      EXECUTE format('GRANT SELECT ON TABLE public.%I TO authenticated', tbl);
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO service_role', tbl);

      FOR pol IN
        SELECT policyname
        FROM pg_policies
        WHERE schemaname = 'public'
          AND tablename = tbl
          AND (
            coalesce(qual, '') ~* '^\s*\(?\s*true\s*\)?\s*$'
            OR coalesce(with_check, '') ~* '^\s*\(?\s*true\s*\)?\s*$'
          )
      LOOP
        EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', pol.policyname, tbl);
      END LOOP;
    END IF;
  END LOOP;

  -- Preserve strict APPEND-ONLY ACLs on `public.sf_reward_ledger` (SELECT/INSERT only for service_role)
  IF to_regclass('public.sf_reward_ledger') IS NOT NULL THEN
    ALTER TABLE public.sf_reward_ledger ENABLE ROW LEVEL SECURITY;
    REVOKE ALL ON TABLE public.sf_reward_ledger FROM PUBLIC, anon, authenticated, service_role;
    GRANT SELECT ON TABLE public.sf_reward_ledger TO authenticated;
    GRANT SELECT, INSERT ON TABLE public.sf_reward_ledger TO service_role;

    FOR pol IN
      SELECT policyname
      FROM pg_policies
      WHERE schemaname = 'public'
        AND tablename = 'sf_reward_ledger'
        AND (
          coalesce(qual, '') ~* '^\s*\(?\s*true\s*\)?\s*$'
          OR coalesce(with_check, '') ~* '^\s*\(?\s*true\s*\)?\s*$'
        )
    LOOP
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.sf_reward_ledger', pol.policyname);
    END LOOP;
  END IF;
END
$$;

-- -----------------------------------------------------------------------------
-- 3. Harden `sf_seller_suborders` defense-in-depth policy to require APPROVED
--    active partner status (`status = 'approved'` AND `allow_login = true`)
-- -----------------------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('public.sf_seller_suborders') IS NOT NULL
     AND to_regclass('public.sf_partners') IS NOT NULL THEN
    DROP POLICY IF EXISTS sf_seller_suborders_approved_owner_select ON public.sf_seller_suborders;
    CREATE POLICY sf_seller_suborders_approved_owner_select
      ON public.sf_seller_suborders
      FOR SELECT
      TO authenticated
      USING (
        seller_user_id = auth.uid()
        AND EXISTS (
          SELECT 1
          FROM public.sf_partners sp
          WHERE sp.user_id = auth.uid()
            AND sp.status = 'approved'
            AND sp.allow_login = true
        )
      );
  END IF;
END
$$;

-- -----------------------------------------------------------------------------
-- 4. Lock down ALL non-trigger `SECURITY DEFINER` RPCs in `public` (`sf_*`)
--    to `service_role` ONLY (verified 100% server-side call sites via supabaseAdmin.rpc)
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  fn RECORD;
BEGIN
  FOR fn IN
    SELECT
      n.nspname AS schema_name,
      p.proname AS func_name,
      pg_get_function_identity_arguments(p.oid) AS arg_list
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.prosecdef = true
      AND p.prorettype <> 'trigger'::regtype
      AND p.proname LIKE 'sf_%'
  LOOP
    EXECUTE format(
      'REVOKE ALL ON FUNCTION %I.%I(%s) FROM PUBLIC, anon, authenticated',
      fn.schema_name,
      fn.func_name,
      fn.arg_list
    );
    EXECUTE format(
      'GRANT EXECUTE ON FUNCTION %I.%I(%s) TO service_role',
      fn.schema_name,
      fn.func_name,
      fn.arg_list
    );
  END LOOP;
END
$$;

-- -----------------------------------------------------------------------------
-- 5. Add non-destructive performance & lifecycle-sync indexes (IF NOT EXISTS)
-- -----------------------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('public.sf_seller_suborders') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_sf_seller_suborders_order_seller
      ON public.sf_seller_suborders (order_id, seller_user_id);
    CREATE INDEX IF NOT EXISTS idx_sf_seller_suborders_fulfillment_settlement
      ON public.sf_seller_suborders (fulfillment_status, settlement_status);
  END IF;

  IF to_regclass('public.sf_partner_order_alerts') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_sf_partner_order_alerts_order_status
      ON public.sf_partner_order_alerts (order_id, status);
  END IF;

  IF to_regclass('public.sf_shipments') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_sf_shipments_order_suborder
      ON public.sf_shipments (order_id, suborder_id);
  END IF;
END
$$;

COMMIT;
