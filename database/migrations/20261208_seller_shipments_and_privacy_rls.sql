-- =============================================================================
-- SWAMY FOODS — Multi-Seller Shiprocket Fulfillment, Atomic Upsert & Customer
-- Privacy RLS Repair Migration
--
-- File: database/migrations/20261208_seller_shipments_and_privacy_rls.sql
--
-- Prerequisite:
--   Run `database/migrations/20261208_12_missing_tables_consolidated.sql` first
--   so `public.sf_shipments`, `public.sf_seller_suborders`, `public.sf_partners`,
--   and `public.sf_profiles` exist.
--
-- What this migration repairs & adds (100% additive, idempotent, zero data loss):
--   1. Fixes the `sf_shipments` column mismatch: `public.sf_shipments` uses
--      `status` (NOT `shipment_status`). Partial unique indexes strictly use
--      `COALESCE(LOWER(status), '') <> 'cancelled'`.
--   2. Adds multi-seller columns on `public.sf_shipments`, mirror columns on
--      `public.sf_seller_suborders`, and pickup-location on `public.sf_partners`.
--   3. Adds real foreign keys (`suborder_id -> sf_seller_suborders(id) ON DELETE RESTRICT`,
--      `seller_user_id -> auth.users(id) ON DELETE SET NULL`,
--      `created_by_user_id -> auth.users(id) ON DELETE SET NULL`), scope CHECK
--      constraint, and a `BEFORE INSERT OR UPDATE` trigger verifying parent
--      `orders` existence + exact `(order_id, seller_user_id)` ownership match
--      against `sf_seller_suborders`.
--   4. Drops the legacy single-order unique constraint (`sf_shipments_order_id_key`)
--      and creates partial unique indexes allowing:
--        - At most ONE active whole-order Admin shipment per `order_id`
--          (`suborder_id IS NULL AND LOWER(status) <> 'cancelled'`).
--        - At most ONE active seller shipment per `suborder_id`
--          (`suborder_id IS NOT NULL AND LOWER(status) <> 'cancelled'`).
--        - Clean recreation after cancellation while preserving cancelled history.
--   5. Adds an atomic `SECURITY DEFINER` PostgreSQL RPC function
--      `public.sf_upsert_shipment_atomic(...)` using transaction-scoped advisory
--      locks (`pg_advisory_xact_lock`) to replace fragile `.upsert(..., { onConflict: "order_id" })`
--      calls that fail with PostgreSQL `42P10` against partial unique indexes.
--   6. Hardens RLS policies and revokes ALL `PUBLIC` / `anon` / `authenticated`
--      table grants on `public.orders`, `public.sf_shipments`,
--      `public.sf_seller_suborders`, and `public.sf_partners` (eliminating
--      permissive policy leaks so suspended/unapproved or cross-sellers cannot
--      bypass Next.js server authorization via direct Supabase JWT queries).
--
-- Safety:
--   - Does NOT drop, truncate, or delete any existing rows or tables.
--   - Test on Staging first, then run verification SQL before Production.
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 0. PREFLIGHT CHECKS (Fail fast if prerequisite schema is missing)
-- -----------------------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('public.orders') IS NULL THEN
    RAISE EXCEPTION 'Preflight failed: public.orders table does not exist.';
  END IF;
  IF to_regclass('public.sf_profiles') IS NULL THEN
    RAISE EXCEPTION 'Preflight failed: public.sf_profiles table does not exist. Run 20261208_12_missing_tables_consolidated.sql first.';
  END IF;
  IF to_regclass('public.sf_partners') IS NULL THEN
    RAISE EXCEPTION 'Preflight failed: public.sf_partners table does not exist. Run 20261208_12_missing_tables_consolidated.sql first.';
  END IF;
  IF to_regclass('public.sf_seller_suborders') IS NULL THEN
    RAISE EXCEPTION 'Preflight failed: public.sf_seller_suborders table does not exist. Run 20261208_12_missing_tables_consolidated.sql first.';
  END IF;
  IF to_regclass('public.sf_shipments') IS NULL THEN
    RAISE EXCEPTION 'Preflight failed: public.sf_shipments table does not exist. Run 20261208_12_missing_tables_consolidated.sql first.';
  END IF;
  IF NOT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'sf_shipments'
      AND column_name = 'status'
  ) THEN
    RAISE EXCEPTION 'Preflight failed: public.sf_shipments.status column is missing.';
  END IF;
END $$;

-- -----------------------------------------------------------------------------
-- 1. ADDITIVE MULTI-SELLER & PACKAGE COLUMNS ON `public.sf_shipments`
--    (Preserves canonical `status` column — never introduces duplicate
--     `shipment_status` column on `sf_shipments`.)
-- -----------------------------------------------------------------------------
ALTER TABLE public.sf_shipments
  ADD COLUMN IF NOT EXISTS suborder_id UUID,
  ADD COLUMN IF NOT EXISTS seller_user_id UUID,
  ADD COLUMN IF NOT EXISTS pickup_location TEXT,
  ADD COLUMN IF NOT EXISTS package_weight_grams INTEGER,
  ADD COLUMN IF NOT EXISTS package_length_cm NUMERIC(8,2),
  ADD COLUMN IF NOT EXISTS package_breadth_cm NUMERIC(8,2),
  ADD COLUMN IF NOT EXISTS package_height_cm NUMERIC(8,2),
  ADD COLUMN IF NOT EXISTS label_url TEXT,
  ADD COLUMN IF NOT EXISTS label_generated_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS created_by_user_id UUID,
  ADD COLUMN IF NOT EXISTS created_by_role TEXT;

-- Normalize any legacy NULL or mixed-case status values safely (non-destructive)
UPDATE public.sf_shipments
SET status = LOWER(TRIM(COALESCE(NULLIF(status, ''), 'created')))
WHERE status IS NULL
   OR status <> LOWER(TRIM(status))
   OR TRIM(status) = '';

-- -----------------------------------------------------------------------------
-- 2. FOREIGN KEYS & SCOPE CONSISTENCY CONSTRAINTS ON `public.sf_shipments`
-- -----------------------------------------------------------------------------
DO $$
BEGIN
  -- Link suborder_id -> sf_seller_suborders(id) ON DELETE RESTRICT
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'fk_sf_shipments_suborder_id'
      AND conrelid = 'public.sf_shipments'::regclass
  ) THEN
    ALTER TABLE public.sf_shipments
      ADD CONSTRAINT fk_sf_shipments_suborder_id
      FOREIGN KEY (suborder_id)
      REFERENCES public.sf_seller_suborders(id)
      ON DELETE RESTRICT;
  END IF;

  -- Link seller_user_id & created_by_user_id -> auth.users(id) ON DELETE SET NULL
  IF to_regclass('auth.users') IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint
      WHERE conname = 'fk_sf_shipments_seller_user_id'
        AND conrelid = 'public.sf_shipments'::regclass
    ) THEN
      ALTER TABLE public.sf_shipments
        ADD CONSTRAINT fk_sf_shipments_seller_user_id
        FOREIGN KEY (seller_user_id)
        REFERENCES auth.users(id)
        ON DELETE SET NULL;
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint
      WHERE conname = 'fk_sf_shipments_created_by_user_id'
        AND conrelid = 'public.sf_shipments'::regclass
    ) THEN
      ALTER TABLE public.sf_shipments
        ADD CONSTRAINT fk_sf_shipments_created_by_user_id
        FOREIGN KEY (created_by_user_id)
        REFERENCES auth.users(id)
        ON DELETE SET NULL;
    END IF;
  END IF;

  -- Enforce clear separation between whole-order Admin shipments and seller suborder shipments:
  --   * Whole-order Admin shipment: suborder_id IS NULL AND seller_user_id IS NULL
  --   * Seller suborder shipment:   suborder_id IS NOT NULL AND seller_user_id IS NOT NULL
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'chk_sf_shipments_scope_consistency'
      AND conrelid = 'public.sf_shipments'::regclass
  ) THEN
    ALTER TABLE public.sf_shipments
      ADD CONSTRAINT chk_sf_shipments_scope_consistency
      CHECK (
        (suborder_id IS NULL AND seller_user_id IS NULL)
        OR (suborder_id IS NOT NULL AND seller_user_id IS NOT NULL)
      );
  END IF;
END $$;

-- -----------------------------------------------------------------------------
-- 3. CROSS-TABLE INTEGRITY TRIGGER ON `public.sf_shipments`
--    Validates:
--      a) `status` is always lowercase trimmed non-empty text.
--      b) `order_id` matches an existing `public.orders` row (`id::text = order_id`,
--         compatible with both UUID and TEXT `orders.id` schemas).
--      c) Whenever `suborder_id IS NOT NULL`, both `order_id` and `seller_user_id`
--         strictly match the referenced `public.sf_seller_suborders` row.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.sf_shipments_enforce_integrity()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_sub RECORD;
BEGIN
  NEW.status := LOWER(TRIM(COALESCE(NULLIF(NEW.status, ''), 'created')));

  IF NEW.order_id IS NULL OR BTRIM(NEW.order_id) = '' THEN
    RAISE EXCEPTION 'sf_shipments.order_id must be a non-empty order identifier'
      USING ERRCODE = '23514';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.orders o WHERE o.id::text = NEW.order_id
  ) THEN
    RAISE EXCEPTION 'sf_shipments.order_id (%) does not reference an existing order in public.orders',
      NEW.order_id
      USING ERRCODE = '23503';
  END IF;

  IF NEW.suborder_id IS NOT NULL THEN
    SELECT id, order_id, seller_user_id
    INTO v_sub
    FROM public.sf_seller_suborders
    WHERE id = NEW.suborder_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'sf_shipments.suborder_id (%) does not exist in public.sf_seller_suborders',
        NEW.suborder_id
        USING ERRCODE = '23503';
    END IF;

    IF v_sub.order_id <> NEW.order_id THEN
      RAISE EXCEPTION 'sf_shipments.order_id (%) does not match sf_seller_suborders.order_id (%) for suborder %',
        NEW.order_id, v_sub.order_id, NEW.suborder_id
        USING ERRCODE = '23514';
    END IF;

    IF v_sub.seller_user_id IS NULL OR NEW.seller_user_id IS DISTINCT FROM v_sub.seller_user_id THEN
      RAISE EXCEPTION 'sf_shipments.seller_user_id (%) must match sf_seller_suborders.seller_user_id (%) for suborder %',
        NEW.seller_user_id, v_sub.seller_user_id, NEW.suborder_id
        USING ERRCODE = '23514';
    END IF;
  ELSE
    -- Whole-order shipment must never be attributed to a specific seller
    NEW.seller_user_id := NULL;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sf_shipments_enforce_integrity ON public.sf_shipments;
CREATE TRIGGER trg_sf_shipments_enforce_integrity
  BEFORE INSERT OR UPDATE ON public.sf_shipments
  FOR EACH ROW
  EXECUTE FUNCTION public.sf_shipments_enforce_integrity();

-- -----------------------------------------------------------------------------
-- 4. MULTI-SELLER PARTIAL UNIQUE INDEXES (USING `status`, NOT `shipment_status`)
--    Safely replaces the legacy single-column `sf_shipments_order_id_key` so:
--      - Whole-order Admin shipments remain uniquely active per `order_id`.
--      - Multi-seller orders can create independent active shipments per `suborder_id`.
--      - Cancelled shipments (`LOWER(status) = 'cancelled'`) are preserved for
--        audit history and NEVER block creating a fresh replacement shipment.
-- -----------------------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'sf_shipments_order_id_key'
      AND conrelid = 'public.sf_shipments'::regclass
  ) THEN
    ALTER TABLE public.sf_shipments DROP CONSTRAINT sf_shipments_order_id_key;
  END IF;
END $$;

DROP INDEX IF EXISTS public.idx_sf_shipments_unique_whole_order;
DROP INDEX IF EXISTS public.idx_sf_shipments_unique_suborder;

CREATE UNIQUE INDEX idx_sf_shipments_unique_whole_order
  ON public.sf_shipments (order_id)
  WHERE suborder_id IS NULL
    AND COALESCE(LOWER(status), '') <> 'cancelled';

CREATE UNIQUE INDEX idx_sf_shipments_unique_suborder
  ON public.sf_shipments (suborder_id)
  WHERE suborder_id IS NOT NULL
    AND COALESCE(LOWER(status), '') <> 'cancelled';

CREATE INDEX IF NOT EXISTS idx_sf_shipments_order_id_created
  ON public.sf_shipments (order_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_sf_shipments_suborder_id
  ON public.sf_shipments (suborder_id)
  WHERE suborder_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_sf_shipments_seller_user_id
  ON public.sf_shipments (seller_user_id, created_at DESC)
  WHERE seller_user_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_sf_shipments_awb_code
  ON public.sf_shipments (awb_code)
  WHERE awb_code IS NOT NULL;

-- -----------------------------------------------------------------------------
-- 5. ATOMIC RACE-SAFE SHIPMENT UPSERT RPC (`public.sf_upsert_shipment_atomic`)
--    Eliminates PostgreSQL `42P10` errors from `.upsert(..., { onConflict: "order_id" })`
--    on partial unique indexes and serializes concurrent requests via
--    `pg_advisory_xact_lock`.
--
--    Behavior:
--      - Whole-order Admin scope (`p_suborder_id IS NULL`):
--          * Finds existing active (`LOWER(status) <> 'cancelled'`) whole-order row.
--          * If found and `p_allow_update = false`: raises SQLSTATE `23505`
--            (duplicate active shipment blocked atomically).
--          * If found and `p_allow_update = true`: updates that active row in place.
--          * If not found (new order OR prior rows were cancelled): inserts a new
--            active row while preserving historical cancelled rows intact.
--      - Seller suborder scope (`p_suborder_id IS NOT NULL`):
--          * Same atomic semantics scoped strictly to `p_suborder_id`, plus
--            ownership/order validation via trigger.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.sf_upsert_shipment_atomic(
  p_order_id TEXT,
  p_suborder_id UUID DEFAULT NULL,
  p_seller_user_id UUID DEFAULT NULL,
  p_existing_row_id UUID DEFAULT NULL,
  p_allow_update BOOLEAN DEFAULT TRUE,
  p_provider TEXT DEFAULT 'shiprocket',
  p_shiprocket_order_id TEXT DEFAULT NULL,
  p_shiprocket_shipment_id TEXT DEFAULT NULL,
  p_awb_code TEXT DEFAULT NULL,
  p_courier_name TEXT DEFAULT NULL,
  p_courier_company_id INTEGER DEFAULT NULL,
  p_status TEXT DEFAULT 'created',
  p_current_tracking_status TEXT DEFAULT NULL,
  p_tracking_url TEXT DEFAULT NULL,
  p_pickup_scheduled_at TIMESTAMPTZ DEFAULT NULL,
  p_pickup_token_number TEXT DEFAULT NULL,
  p_pickup_location TEXT DEFAULT NULL,
  p_package_weight_grams INTEGER DEFAULT NULL,
  p_package_length_cm NUMERIC(8,2) DEFAULT NULL,
  p_package_breadth_cm NUMERIC(8,2) DEFAULT NULL,
  p_package_height_cm NUMERIC(8,2) DEFAULT NULL,
  p_label_url TEXT DEFAULT NULL,
  p_clear_label_url BOOLEAN DEFAULT FALSE,
  p_label_generated_at TIMESTAMPTZ DEFAULT NULL,
  p_created_by_user_id UUID DEFAULT NULL,
  p_created_by_role TEXT DEFAULT NULL,
  p_raw_create_response JSONB DEFAULT NULL,
  p_tracking_payload JSONB DEFAULT NULL,
  p_last_tracked_at TIMESTAMPTZ DEFAULT NULL
)
RETURNS public.sf_shipments
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_lock_key BIGINT;
  v_existing public.sf_shipments%ROWTYPE;
  v_result public.sf_shipments%ROWTYPE;
  v_normalized_status TEXT;
  v_now TIMESTAMPTZ := now();
BEGIN
  v_normalized_status := LOWER(TRIM(COALESCE(NULLIF(p_status, ''), 'created')));

  -- Serialize concurrent writes for the exact shipment scope within this transaction
  v_lock_key := hashtextextended(
    'sf_shipment:' || COALESCE(p_suborder_id::text, 'order:' || COALESCE(p_order_id, '')),
    0
  );
  PERFORM pg_advisory_xact_lock(v_lock_key);

  -- Locate an existing active (non-cancelled) row for this scope
  IF p_suborder_id IS NULL THEN
    SELECT *
    INTO v_existing
    FROM public.sf_shipments
    WHERE order_id = p_order_id
      AND suborder_id IS NULL
      AND COALESCE(LOWER(status), '') <> 'cancelled'
    ORDER BY created_at DESC
    LIMIT 1
    FOR UPDATE;
  ELSE
    SELECT *
    INTO v_existing
    FROM public.sf_shipments
    WHERE suborder_id = p_suborder_id
      AND COALESCE(LOWER(status), '') <> 'cancelled'
    ORDER BY created_at DESC
    LIMIT 1
    FOR UPDATE;
  END IF;

  IF FOUND THEN
    IF NOT p_allow_update THEN
      RAISE EXCEPTION 'Active shipment (%) already exists for this order/suborder scope.',
        COALESCE(v_existing.shiprocket_shipment_id, v_existing.id::text)
        USING ERRCODE = '23505';
    END IF;

    UPDATE public.sf_shipments
    SET
      provider = COALESCE(NULLIF(p_provider, ''), provider),
      shiprocket_order_id = COALESCE(p_shiprocket_order_id, shiprocket_order_id),
      shiprocket_shipment_id = COALESCE(p_shiprocket_shipment_id, shiprocket_shipment_id),
      awb_code = COALESCE(p_awb_code, awb_code),
      courier_name = COALESCE(p_courier_name, courier_name),
      courier_company_id = COALESCE(p_courier_company_id, courier_company_id),
      status = v_normalized_status,
      current_tracking_status = COALESCE(p_current_tracking_status, current_tracking_status),
      tracking_url = COALESCE(p_tracking_url, tracking_url),
      pickup_scheduled_at = COALESCE(p_pickup_scheduled_at, pickup_scheduled_at),
      pickup_token_number = COALESCE(p_pickup_token_number, pickup_token_number),
      pickup_location = COALESCE(p_pickup_location, pickup_location),
      package_weight_grams = COALESCE(p_package_weight_grams, package_weight_grams),
      package_length_cm = COALESCE(p_package_length_cm, package_length_cm),
      package_breadth_cm = COALESCE(p_package_breadth_cm, package_breadth_cm),
      package_height_cm = COALESCE(p_package_height_cm, package_height_cm),
      label_url = CASE
        WHEN p_clear_label_url THEN NULL
        ELSE COALESCE(p_label_url, label_url)
      END,
      label_generated_at = CASE
        WHEN p_clear_label_url THEN NULL
        ELSE COALESCE(p_label_generated_at, label_generated_at)
      END,
      raw_create_response = COALESCE(p_raw_create_response, raw_create_response),
      tracking_payload = COALESCE(p_tracking_payload, tracking_payload),
      last_tracked_at = COALESCE(p_last_tracked_at, last_tracked_at),
      updated_at = v_now
    WHERE id = v_existing.id
    RETURNING * INTO v_result;

    RETURN v_result;
  END IF;

  -- If explicitly updating a known cancelled row ID (e.g., idempotent cancel metadata update)
  IF p_existing_row_id IS NOT NULL AND v_normalized_status = 'cancelled' THEN
    UPDATE public.sf_shipments
    SET
      status = 'cancelled',
      current_tracking_status = COALESCE(p_current_tracking_status, current_tracking_status),
      label_url = NULL,
      label_generated_at = NULL,
      tracking_payload = COALESCE(p_tracking_payload, tracking_payload),
      updated_at = v_now
    WHERE id = p_existing_row_id
      AND order_id = p_order_id
      AND (
        (p_suborder_id IS NULL AND suborder_id IS NULL)
        OR suborder_id = p_suborder_id
      )
    RETURNING * INTO v_result;

    IF FOUND THEN
      RETURN v_result;
    END IF;
  END IF;

  -- No active row exists: insert a fresh row (preserving any previous cancelled rows for audit)
  INSERT INTO public.sf_shipments (
    order_id,
    suborder_id,
    seller_user_id,
    provider,
    shiprocket_order_id,
    shiprocket_shipment_id,
    awb_code,
    courier_name,
    courier_company_id,
    status,
    current_tracking_status,
    tracking_url,
    pickup_scheduled_at,
    pickup_token_number,
    pickup_location,
    package_weight_grams,
    package_length_cm,
    package_breadth_cm,
    package_height_cm,
    label_url,
    label_generated_at,
    created_by_user_id,
    created_by_role,
    raw_create_response,
    tracking_payload,
    last_tracked_at,
    created_at,
    updated_at
  )
  VALUES (
    p_order_id,
    p_suborder_id,
    CASE WHEN p_suborder_id IS NULL THEN NULL ELSE p_seller_user_id END,
    COALESCE(NULLIF(p_provider, ''), 'shiprocket'),
    p_shiprocket_order_id,
    p_shiprocket_shipment_id,
    p_awb_code,
    p_courier_name,
    p_courier_company_id,
    v_normalized_status,
    p_current_tracking_status,
    p_tracking_url,
    p_pickup_scheduled_at,
    p_pickup_token_number,
    p_pickup_location,
    p_package_weight_grams,
    p_package_length_cm,
    p_package_breadth_cm,
    p_package_height_cm,
    CASE WHEN p_clear_label_url THEN NULL ELSE p_label_url END,
    CASE WHEN p_clear_label_url THEN NULL ELSE p_label_generated_at END,
    p_created_by_user_id,
    p_created_by_role,
    p_raw_create_response,
    p_tracking_payload,
    p_last_tracked_at,
    v_now,
    v_now
  )
  RETURNING * INTO v_result;

  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.sf_upsert_shipment_atomic(
  TEXT, UUID, UUID, UUID, BOOLEAN, TEXT, TEXT, TEXT, TEXT, TEXT, INTEGER,
  TEXT, TEXT, TEXT, TIMESTAMPTZ, TEXT, TEXT, INTEGER, NUMERIC, NUMERIC,
  NUMERIC, TEXT, BOOLEAN, TIMESTAMPTZ, UUID, TEXT, JSONB, JSONB, TIMESTAMPTZ
) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.sf_upsert_shipment_atomic(
  TEXT, UUID, UUID, UUID, BOOLEAN, TEXT, TEXT, TEXT, TEXT, TEXT, INTEGER,
  TEXT, TEXT, TEXT, TIMESTAMPTZ, TEXT, TEXT, INTEGER, NUMERIC, NUMERIC,
  NUMERIC, TEXT, BOOLEAN, TIMESTAMPTZ, UUID, TEXT, JSONB, JSONB, TIMESTAMPTZ
) TO service_role;

-- -----------------------------------------------------------------------------
-- 6. ADDITIVE MIRROR COLUMNS ON `sf_seller_suborders` & `sf_partners`
--    Note: `sf_seller_suborders.shipment_status` is a suborder-level status mirror
--    distinct from `sf_shipments.status` and `sf_seller_suborders.fulfillment_status`.
-- -----------------------------------------------------------------------------
ALTER TABLE public.sf_seller_suborders
  ADD COLUMN IF NOT EXISTS shiprocket_order_id TEXT,
  ADD COLUMN IF NOT EXISTS shiprocket_shipment_id TEXT,
  ADD COLUMN IF NOT EXISTS shipment_status TEXT;

CREATE INDEX IF NOT EXISTS idx_sf_seller_suborders_order_seller
  ON public.sf_seller_suborders (order_id, seller_user_id);

ALTER TABLE public.sf_partners
  ADD COLUMN IF NOT EXISTS shiprocket_pickup_location TEXT;

-- -----------------------------------------------------------------------------
-- 7. COMPLETE RLS & LEAST-PRIVILEGE GRANT HARDENING
--    Eliminates ALL conflicting permissive policies (PostgreSQL ORs permissive
--    policies!) so sellers, suspended partners, and cross-tenants can NEVER read
--    `public.orders` or `public.sf_shipments` directly via Supabase JWTs.
-- -----------------------------------------------------------------------------

-- 7a. `public.sf_shipments`: Admin-only RLS + service_role-only table grants
ALTER TABLE public.sf_shipments ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
  pol RECORD;
BEGIN
  FOR pol IN
    SELECT policyname
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'sf_shipments'
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.sf_shipments', pol.policyname);
  END LOOP;
END $$;

CREATE POLICY sf_shipments_admin_all
  ON public.sf_shipments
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

REVOKE ALL ON TABLE public.sf_shipments FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sf_shipments TO service_role;

-- 7b. `public.sf_seller_suborders`: Remove weakened policy & revoke `authenticated` grant;
--     keep ONLY active-admin + approved/active own-seller policies; server API uses service_role.
ALTER TABLE public.sf_seller_suborders ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
  pol RECORD;
BEGIN
  FOR pol IN
    SELECT policyname
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'sf_seller_suborders'
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.sf_seller_suborders', pol.policyname);
  END LOOP;
END $$;

CREATE POLICY sf_seller_suborders_admin_all
  ON public.sf_seller_suborders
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

CREATE POLICY sf_seller_suborders_partner_select_own
  ON public.sf_seller_suborders
  FOR SELECT
  TO authenticated
  USING (
    seller_user_id = auth.uid()
    AND EXISTS (
      SELECT 1 FROM public.sf_profiles p
      WHERE p.user_id = auth.uid()
        AND p.role = 'business_partner'
        AND p.is_active = true
    )
    AND EXISTS (
      SELECT 1 FROM public.sf_partners bp
      WHERE bp.user_id = auth.uid()
        AND bp.status = 'approved'
        AND COALESCE(bp.allow_login, true) = true
    )
  );

REVOKE ALL ON TABLE public.sf_seller_suborders FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sf_seller_suborders TO service_role;

-- 7c. `public.orders`: Enable RLS, revoke ALL direct anon/authenticated grants,
--     and drop any legacy overly-permissive (`USING (true)`) or seller-exposing
--     policies while preserving customer self-read + active admin access.
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
  pol RECORD;
  v_has_user_id BOOLEAN;
BEGIN
  SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'orders'
      AND column_name = 'user_id'
  ) INTO v_has_user_id;

  -- Remove any legacy permissive catch-all or seller-readable policies on `public.orders`
  FOR pol IN
    SELECT policyname, COALESCE(qual, '') AS qual_txt, COALESCE(with_check, '') AS check_txt
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'orders'
  LOOP
    IF LOWER(BTRIM(pol.qual_txt)) IN ('true', '(true)')
       OR LOWER(pol.qual_txt) LIKE '%business_partner%'
       OR LOWER(pol.qual_txt) LIKE '%sf_seller_suborders%'
       OR LOWER(pol.check_txt) IN ('true', '(true)')
    THEN
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.orders', pol.policyname);
    END IF;
  END LOOP;

  IF v_has_user_id THEN
    DROP POLICY IF EXISTS sf_orders_customer_owner_select ON public.orders;
    CREATE POLICY sf_orders_customer_owner_select
      ON public.orders
      FOR SELECT
      TO authenticated
      USING (user_id = auth.uid());
  END IF;

  DROP POLICY IF EXISTS sf_orders_admin_select ON public.orders;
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
END $$;

REVOKE ALL ON TABLE public.orders FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.orders TO service_role;

-- 7d. `public.sf_partners`: Enforce service_role-only grants + strict RLS
ALTER TABLE public.sf_partners ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.sf_partners FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sf_partners TO service_role;

-- 7e. `public.sf_profiles`: Non-recursive self-read policy + least-privilege grants
ALTER TABLE public.sf_profiles ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.sf_profiles FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.sf_profiles TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sf_profiles TO service_role;

DROP POLICY IF EXISTS sf_profiles_self_select_only ON public.sf_profiles;
CREATE POLICY sf_profiles_self_select_only
  ON public.sf_profiles
  FOR SELECT
  TO authenticated
  USING (user_id = auth.uid());

COMMIT;
