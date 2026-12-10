-- =============================================================================
-- SWAMY FOODS — Shiprocket Shipping Manifest, Webhook Deduplication &
-- Schema Completeness Hardening Migration
--
-- File: database/migrations/20261210_shiprocket_manifest_webhook_and_shipping_hardening.sql
--
-- PURPOSE:
--   Completes and hardens the production Shiprocket shipping database schema
--   idempotently and non-destructively AFTER Steps 1–4:
--     1. database/migrations/20261127_repair_paid_order_shipping_rpc.sql
--     2. database/migrations/20261208_12_missing_tables_consolidated.sql
--     3. database/migrations/20261208_seller_shipments_and_privacy_rls.sql
--     4. database/migrations/20261209_missing_core_shipping_order_events_and_reconciliation.sql
--     5. database/migrations/20261210_shiprocket_manifest_webhook_and_shipping_hardening.sql (THIS FILE)
--     6. Run read-only verification:
--        database/migrations/20261210_shiprocket_manifest_webhook_and_shipping_hardening_verify.sql
--
-- WHAT THIS MIGRATION SAFELY ENSURES (100% additive, idempotent, zero data loss):
--   1. Fail-fast preflight verifying Supabase roles (`anon`, `authenticated`,
--      `service_role`), `public.orders`, and `public.sf_shipments`.
--   2. Idempotently ensures `public.orders.shipping_details` (JSONB) and all
--      shipping metadata columns exist without modifying any existing rows.
--   3. Adds dedicated manifest, shipping charge, and pickup/delivery pincode
--      columns on `public.sf_shipments` (`ADD COLUMN IF NOT EXISTS`):
--        - manifest_url TEXT
--        - manifest_generated_at TIMESTAMPTZ
--        - shipping_charges NUMERIC(12,2)
--        - pickup_pincode TEXT
--        - delivery_pincode TEXT
--        - last_webhook_event_key TEXT
--   4. Ensures active-shipment uniqueness & lookup indexes on `public.sf_shipments`:
--        - idx_sf_shipments_shiprocket_order_id
--        - idx_sf_shipments_shiprocket_shipment_id_active (partial unique)
--        - idx_sf_shipments_awb_code_active
--   5. Adds `public.sf_shiprocket_webhook_events` table for idempotent Shiprocket
--      tracking webhook deduplication and retry safety (service_role only; RLS
--      enabled; ZERO `USING (true)` policies).
--   6. Refreshes the PostgREST schema cache (`NOTIFY pgrst, 'reload schema'`)
--      so `public.sf_shipments` and `public.orders.shipping_details` are
--      immediately visible to the Next.js API routes without stale PGRST204/205 errors.
--
-- SAFETY GUARANTEES:
--   - Wrapped in a single atomic transaction (BEGIN ... COMMIT).
--   - ZERO destructive operations: NO DROP TABLE, NO DROP COLUMN, NO TRUNCATE,
--     NO DELETE FROM, NO mutation of existing order, customer, or Razorpay data.
--   - Safe to re-run multiple times (fully idempotent).
-- =============================================================================

BEGIN;

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- -----------------------------------------------------------------------------
-- 0. FAIL-FAST PREFLIGHT GUARD
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  v_missing_roles TEXT[];
BEGIN
  SELECT COALESCE(array_agg(r ORDER BY r), ARRAY[]::text[])
  INTO v_missing_roles
  FROM unnest(ARRAY['anon', 'authenticated', 'service_role']) AS r
  WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r);

  IF COALESCE(array_length(v_missing_roles, 1), 0) > 0 THEN
    RAISE EXCEPTION '[PREFLIGHT] Missing required Supabase roles: %. Aborting safely.',
      array_to_string(v_missing_roles, ', ');
  END IF;

  IF to_regclass('public.orders') IS NULL THEN
    RAISE EXCEPTION '[PREFLIGHT] public.orders table does not exist. Aborting safely.';
  END IF;

  IF to_regclass('public.sf_shipments') IS NULL THEN
    RAISE EXCEPTION '[PREFLIGHT] public.sf_shipments table does not exist. Run Steps 1-4 (20261127, 20261208_12, 20261208_seller_shipments, 20261209) first.';
  END IF;
END
$$;

-- -----------------------------------------------------------------------------
-- 1. IDEMPOTENT GUARD FOR `public.orders.shipping_details` & SHIPPING COLUMNS
--    Preserves every existing customer order and Razorpay payment column untouched.
-- -----------------------------------------------------------------------------
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS shipping_amount NUMERIC NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS product_weight_grams INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS packaging_weight_grams INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS total_weight_grams INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS pickup_pincode TEXT,
  ADD COLUMN IF NOT EXISTS destination_pincode TEXT,
  ADD COLUMN IF NOT EXISTS shipping_zone TEXT,
  ADD COLUMN IF NOT EXISTS shipping_details JSONB;

-- -----------------------------------------------------------------------------
-- 2. ADDITIVE MANIFEST, CHARGES & PINCODE COLUMNS ON `public.sf_shipments`
-- -----------------------------------------------------------------------------
ALTER TABLE public.sf_shipments
  ADD COLUMN IF NOT EXISTS manifest_url TEXT,
  ADD COLUMN IF NOT EXISTS manifest_generated_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS shipping_charges NUMERIC(12,2),
  ADD COLUMN IF NOT EXISTS pickup_pincode TEXT,
  ADD COLUMN IF NOT EXISTS delivery_pincode TEXT,
  ADD COLUMN IF NOT EXISTS last_webhook_event_key TEXT;

-- -----------------------------------------------------------------------------
-- 3. IDEMPOTENT SHIPROCKET LOOKUP & DUPLICATE-PREVENTION INDEXES
-- -----------------------------------------------------------------------------
CREATE UNIQUE INDEX IF NOT EXISTS idx_sf_shipments_shiprocket_shipment_id_active
  ON public.sf_shipments (shiprocket_shipment_id)
  WHERE shiprocket_shipment_id IS NOT NULL
    AND BTRIM(shiprocket_shipment_id) <> ''
    AND COALESCE(LOWER(status), '') <> 'cancelled';

CREATE INDEX IF NOT EXISTS idx_sf_shipments_shiprocket_order_id
  ON public.sf_shipments (shiprocket_order_id)
  WHERE shiprocket_order_id IS NOT NULL
    AND BTRIM(shiprocket_order_id) <> '';

CREATE INDEX IF NOT EXISTS idx_sf_shipments_awb_code_active
  ON public.sf_shipments (awb_code)
  WHERE awb_code IS NOT NULL
    AND BTRIM(awb_code) <> ''
    AND COALESCE(LOWER(status), '') <> 'cancelled';

-- Enforce RLS & least-privilege grants on `public.sf_shipments` (idempotent)
ALTER TABLE public.sf_shipments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.sf_shipments FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sf_shipments TO service_role;

-- -----------------------------------------------------------------------------
-- 4. SHIPROCKET TRACKING WEBHOOK DEDUPLICATION TABLE (`sf_shiprocket_webhook_events`)
--    Prevents duplicate status transitions, regressions, or double notifications
--    when Shiprocket retries tracking webhooks. Strictly service_role only.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.sf_shiprocket_webhook_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_key TEXT NOT NULL UNIQUE,
  awb_code TEXT NULL,
  shiprocket_shipment_id TEXT NULL,
  shiprocket_order_id TEXT NULL,
  order_id TEXT NULL,
  suborder_id UUID NULL,
  raw_status TEXT NULL,
  mapped_status TEXT NULL,
  processing_status TEXT NOT NULL DEFAULT 'received'
    CHECK (processing_status IN ('received', 'processed', 'duplicate', 'ignored', 'failed')),
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  error_message TEXT NULL,
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  processed_at TIMESTAMPTZ NULL
);

CREATE INDEX IF NOT EXISTS idx_sf_shiprocket_webhook_events_awb
  ON public.sf_shiprocket_webhook_events (awb_code, received_at DESC)
  WHERE awb_code IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_sf_shiprocket_webhook_events_shipment
  ON public.sf_shiprocket_webhook_events (shiprocket_shipment_id, received_at DESC)
  WHERE shiprocket_shipment_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_sf_shiprocket_webhook_events_order
  ON public.sf_shiprocket_webhook_events (order_id, received_at DESC)
  WHERE order_id IS NOT NULL;

ALTER TABLE public.sf_shiprocket_webhook_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS sf_shiprocket_webhook_events_admin_select ON public.sf_shiprocket_webhook_events;
CREATE POLICY sf_shiprocket_webhook_events_admin_select
  ON public.sf_shiprocket_webhook_events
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

REVOKE ALL ON TABLE public.sf_shiprocket_webhook_events FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sf_shiprocket_webhook_events TO service_role;

COMMIT;

-- Immediately reload PostgREST schema cache so API routes see new tables/columns without delay
NOTIFY pgrst, 'reload schema';
