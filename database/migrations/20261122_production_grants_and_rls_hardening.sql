-- =============================================================================
-- SWAMY FOODS — Production Grants & RLS Security Hardening
-- Migration: 20261122_production_grants_and_rls_hardening.sql
--
-- Purpose:
--   Reconciles verified Production Supabase schema findings without dropping
--   any existing tables, columns, rows, or RPC overloads:
--   1. public.orders:
--      - Revokes unsafe TRUNCATE and direct anon/authenticated privileges.
--      - Ensures service_role has SELECT, INSERT, UPDATE, DELETE.
--      - Enables Row Level Security (all order access goes through server-side
--        Next.js API routes enforcing Bearer token + ownership / Admin RBAC).
--   2. public.categories:
--      - Revokes unsafe INSERT, UPDATE, DELETE, TRUNCATE from anon/authenticated.
--      - Grants read-only SELECT to anon/authenticated (and CRUD to service_role).
--      - Enables Row Level Security with a safe public read policy for active,
--        non-deleted categories only.
--   3. public.sf_category_seller_access:
--      - Revokes unsafe TRUNCATE and direct anon/authenticated privileges.
--      - Grants SELECT, INSERT, UPDATE, DELETE to service_role (fixing missing
--        service_role grants required by Admin Categories API).
--      - Enables Row Level Security.
--
-- Safety:
--   - 100% idempotent (safe to re-run).
--   - Does NOT drop or alter any columns or data.
--   - Does NOT alter existing sf_record_paid_order_and_decrement_stock overloads.
--   - Review and approve before executing against Production.
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 1. public.orders — lock down direct PostgREST access & revoke TRUNCATE
-- -----------------------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('public.orders') IS NOT NULL THEN
    REVOKE ALL ON TABLE public.orders FROM PUBLIC;
    REVOKE ALL ON TABLE public.orders FROM anon;
    REVOKE ALL ON TABLE public.orders FROM authenticated;

    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.orders TO service_role;

    ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;
  END IF;
END
$$;

-- -----------------------------------------------------------------------------
-- 2. public.categories — revoke write/TRUNCATE from anon/authenticated;
--    preserve storefront SELECT on published/active rows via RLS policy
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  v_has_is_active boolean;
  v_has_status boolean;
  v_has_deleted_at boolean;
  v_cond text := 'true';
BEGIN
  IF to_regclass('public.categories') IS NOT NULL THEN
    REVOKE ALL ON TABLE public.categories FROM PUBLIC;
    REVOKE ALL ON TABLE public.categories FROM anon;
    REVOKE ALL ON TABLE public.categories FROM authenticated;

    GRANT SELECT ON TABLE public.categories TO anon, authenticated;
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.categories TO service_role;

    ALTER TABLE public.categories ENABLE ROW LEVEL SECURITY;

    SELECT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'categories' AND column_name = 'is_active'
    ) INTO v_has_is_active;

    SELECT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'categories' AND column_name = 'status'
    ) INTO v_has_status;

    SELECT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'categories' AND column_name = 'deleted_at'
    ) INTO v_has_deleted_at;

    IF v_has_is_active THEN
      v_cond := v_cond || ' AND coalesce(is_active, true) = true';
    END IF;
    IF v_has_status THEN
      v_cond := v_cond || ' AND lower(coalesce(status, ''published'')) IN (''published'', ''active'')';
    END IF;
    IF v_has_deleted_at THEN
      v_cond := v_cond || ' AND deleted_at IS NULL';
    END IF;

    DROP POLICY IF EXISTS categories_public_read_published ON public.categories;
    EXECUTE format(
      'CREATE POLICY categories_public_read_published ON public.categories FOR SELECT TO anon, authenticated USING (%s)',
      v_cond
    );
  END IF;
END
$$;

-- -----------------------------------------------------------------------------
-- 3. public.sf_category_seller_access — revoke TRUNCATE from anon/authenticated
--    and grant minimum required CRUD privileges to service_role
-- -----------------------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('public.sf_category_seller_access') IS NOT NULL THEN
    REVOKE ALL ON TABLE public.sf_category_seller_access FROM PUBLIC;
    REVOKE ALL ON TABLE public.sf_category_seller_access FROM anon;
    REVOKE ALL ON TABLE public.sf_category_seller_access FROM authenticated;

    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sf_category_seller_access TO service_role;

    ALTER TABLE public.sf_category_seller_access ENABLE ROW LEVEL SECURITY;
  END IF;
END
$$;

COMMIT;
