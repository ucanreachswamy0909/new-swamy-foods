-- =============================================================================
-- SWAMY FOODS — Missing Core Shipping, Order Events, Commissions & Shiprocket
-- Reconciliation Gap-Closure Migration
--
-- File: database/migrations/20261209_missing_core_shipping_order_events_and_reconciliation.sql
--
-- PURPOSE:
--   Closes the exact remaining schema gaps on the live 8-table Supabase database
--   WITHOUT duplicating existing migrations (`20261127`, `20261208_12_missing_tables`,
--   and `20261208_seller_shipments_and_privacy_rls`) and WITHOUT touching or
--   modifying any pre-existing orders, payments, products, customers, or profiles.
--
-- PREREQUISITE EXECUTION ORDER (run on Staging FIRST, then Production):
--   1. database/migrations/20261127_repair_paid_order_shipping_rpc.sql
--   2. database/migrations/20261208_12_missing_tables_consolidated.sql
--   3. database/migrations/20261208_seller_shipments_and_privacy_rls.sql
--   4. database/migrations/20261209_missing_core_shipping_order_events_and_reconciliation.sql (THIS FILE)
--   5. Run read-only verification:
--      database/migrations/20261209_missing_core_shipping_order_events_and_reconciliation_verify.sql
--
-- WHAT THIS MIGRATION SAFELY ADDS (100% additive, idempotent, zero data loss):
--   1. Fail-fast preflight guard checking required Supabase roles, `auth.users`,
--      all 8 pre-existing live tables, and prerequisite `sf_partners`,
--      `sf_seller_suborders`, `sf_shipments`.
--   2. Idempotent guard ensuring `public.orders.shipping_details` and all 7
--      additive shipping/weight columns exist on `public.orders` (prevents
--      `DATABASE_ORDER_UPDATE_FAILED` even if `20261127` was partially applied).
--   3. Missing core operational tables required by checkout, orders, invoices,
--      shipping quotes, coupons/offers, seller commissions, and admin/seller
--      audit & notification trails:
--        - public.sf_order_events
--        - public.sf_store_settings
--        - public.sf_shipping_zones
--        - public.sf_shipping_rate_slabs
--        - public.sf_customer_addresses
--        - public.sf_offers
--        - public.sf_coupon_redemptions
--        - public.sf_coupon_events (+ additive columns on public.sf_coupons)
--        - public.sf_commission_settings
--        - public.sf_partner_activity_logs
--        - public.sf_admin_notifications
--        - public.sf_partner_notifications
--   4. Partial unique reconciliation guard index on `public.sf_shipments`:
--      `idx_sf_shipments_shiprocket_shipment_id_active` so a live Shiprocket
--      shipment ID (such as 1792303853) can NEVER be linked to two active
--      Swamy Foods orders simultaneously.
--   5. Multi-shipment-safe `public.sf_cancel_order_and_restore_stock` RPC
--      (fixes the legacy `LIMIT 1` lookup in `20261123` so a cancelled prior
--      shipment row cannot mask an active dispatched shipment).
--
-- SAFETY GUARANTEES:
--   - Wrapped in a single atomic transaction (BEGIN ... COMMIT).
--   - ZERO destructive operations (never drops tables, never truncates, never
--     deletes business data, never alters existing order/payment values).
--   - Strict Row Level Security (RLS) enabled on EVERY table with ZERO
--     `USING (true)` policies and least-privilege role grants.
-- =============================================================================

BEGIN;

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- -----------------------------------------------------------------------------
-- 0. FAIL-FAST PREFLIGHT GUARD
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  v_missing_roles TEXT[];
  v_missing_core_tables TEXT[];
  v_missing_prereq_tables TEXT[];
BEGIN
  SELECT COALESCE(array_agg(r ORDER BY r), ARRAY[]::text[])
  INTO v_missing_roles
  FROM unnest(ARRAY['anon', 'authenticated', 'service_role']) AS r
  WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r);

  IF COALESCE(array_length(v_missing_roles, 1), 0) > 0 THEN
    RAISE EXCEPTION '[PREFLIGHT] Missing required Supabase roles: %. Aborting safely.',
      array_to_string(v_missing_roles, ', ');
  END IF;

  IF to_regclass('auth.users') IS NULL THEN
    RAISE EXCEPTION '[PREFLIGHT] auth.users table not found. Confirm you are targeting a Supabase PostgreSQL instance.';
  END IF;

  SELECT COALESCE(array_agg(t ORDER BY t), ARRAY[]::text[])
  INTO v_missing_core_tables
  FROM unnest(ARRAY[
    'orders',
    'products',
    'categories',
    'sf_profiles',
    'sf_coupons',
    'sf_audit_events',
    'sf_product_events',
    'sf_product_reviews'
  ]) AS t
  WHERE to_regclass(format('public.%I', t)) IS NULL;

  IF COALESCE(array_length(v_missing_core_tables, 1), 0) > 0 THEN
    RAISE EXCEPTION '[PREFLIGHT] Missing required pre-existing core tables: %. Aborting safely.',
      array_to_string(v_missing_core_tables, ', ');
  END IF;

  SELECT COALESCE(array_agg(t ORDER BY t), ARRAY[]::text[])
  INTO v_missing_prereq_tables
  FROM unnest(ARRAY[
    'sf_partners',
    'sf_seller_suborders',
    'sf_shipments'
  ]) AS t
  WHERE to_regclass(format('public.%I', t)) IS NULL;

  IF COALESCE(array_length(v_missing_prereq_tables, 1), 0) > 0 THEN
    RAISE EXCEPTION '[PREFLIGHT] Missing prerequisite tables (%). Run 20261208_12_missing_tables_consolidated.sql and 20261208_seller_shipments_and_privacy_rls.sql first.',
      array_to_string(v_missing_prereq_tables, ', ');
  END IF;
END
$$;

-- -----------------------------------------------------------------------------
-- 1. IDEMPOTENT GUARD FOR `public.orders` SHIPPING COLUMNS (INCL. `shipping_details`)
--    Preserves all historical order, customer, and Razorpay payment data untouched.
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
-- 2. SHIPROCKET RECONCILIATION UNIQUENESS GUARD ON `public.sf_shipments`
--    Prevents linking the same active Shiprocket shipment ID to multiple orders.
-- -----------------------------------------------------------------------------
CREATE UNIQUE INDEX IF NOT EXISTS idx_sf_shipments_shiprocket_shipment_id_active
  ON public.sf_shipments (shiprocket_shipment_id)
  WHERE shiprocket_shipment_id IS NOT NULL
    AND BTRIM(shiprocket_shipment_id) <> ''
    AND COALESCE(LOWER(status), '') <> 'cancelled';

-- -----------------------------------------------------------------------------
-- 3. ORDER LIFECYCLE AUDIT EVENTS (`public.sf_order_events`)
--    Service-role only; zero direct browser/seller access.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.sf_order_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  actor_id UUID NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  actor_role TEXT NOT NULL DEFAULT 'system',
  message TEXT NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS sf_order_events_order_created_idx
  ON public.sf_order_events (order_id, created_at DESC);

ALTER TABLE public.sf_order_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS sf_order_events_admin_all ON public.sf_order_events;
CREATE POLICY sf_order_events_admin_all
  ON public.sf_order_events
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

REVOKE ALL ON TABLE public.sf_order_events FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sf_order_events TO service_role;

-- -----------------------------------------------------------------------------
-- 4. STORE & INVOICE SETTINGS (`public.sf_store_settings`)
--    Never fabricates GSTIN (`gstin` defaults to NULL).
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.sf_store_settings (
  id TEXT PRIMARY KEY DEFAULT 'default',
  business_name TEXT NOT NULL DEFAULT 'SWAMY FOODS — Madugula Halwa',
  legal_entity_name TEXT NULL,
  gstin TEXT NULL,
  fssai_license TEXT NULL,
  support_email TEXT NOT NULL DEFAULT 'support@swamyfoods.co.in',
  support_phone TEXT NOT NULL DEFAULT '+91 83282 84650',
  business_address TEXT NOT NULL DEFAULT 'Madugula, Anakapalli District',
  city TEXT NOT NULL DEFAULT 'Madugula',
  state TEXT NOT NULL DEFAULT 'Andhra Pradesh',
  pincode TEXT NOT NULL DEFAULT '531027',
  website_domain TEXT NOT NULL DEFAULT 'swamyfoods.co.in',
  invoice_footer_note TEXT DEFAULT 'Thank you for ordering authentic Madugula Halwa from Swamy Foods.',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public.sf_store_settings (
  id, business_name, gstin, support_email, support_phone,
  business_address, city, state, pincode, website_domain
)
VALUES (
  'default', 'SWAMY FOODS — Madugula Halwa', NULL,
  'support@swamyfoods.co.in', '+91 83282 84650',
  'Madugula, Anakapalli District', 'Madugula', 'Andhra Pradesh',
  '531027', 'swamyfoods.co.in'
)
ON CONFLICT (id) DO NOTHING;

ALTER TABLE public.sf_store_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS sf_store_settings_admin_all ON public.sf_store_settings;
CREATE POLICY sf_store_settings_admin_all
  ON public.sf_store_settings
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

REVOKE ALL ON TABLE public.sf_store_settings FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sf_store_settings TO service_role;

-- -----------------------------------------------------------------------------
-- 5. SHIPPING ZONES & WEIGHT RATE SLABS (`sf_shipping_zones`, `sf_shipping_rate_slabs`)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.sf_shipping_zones (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  description TEXT NULL,
  pincode_prefixes TEXT[] NOT NULL DEFAULT '{}',
  exact_pincodes TEXT[] NOT NULL DEFAULT '{}',
  is_serviceable BOOLEAN NOT NULL DEFAULT true,
  estimated_days TEXT NULL,
  priority INTEGER NOT NULL DEFAULT 100,
  is_default BOOLEAN NOT NULL DEFAULT false,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS sf_shipping_zones_active_idx
  ON public.sf_shipping_zones (is_active, priority);

INSERT INTO public.sf_shipping_zones (
  code, name, description, pincode_prefixes, exact_pincodes,
  is_serviceable, estimated_days, priority, is_default, is_active
)
VALUES
  ('local', 'Local (Madugula & Visakhapatnam)', 'Pickup origin Madugula (531027) and Visakhapatnam region', ARRAY['531', '530'], ARRAY['531027'], true, '1-2 business days', 10, false, true),
  ('ap_ts', 'Andhra Pradesh & Telangana', 'Regional delivery across AP and Telangana PIN codes', ARRAY['50', '51', '52', '53'], ARRAY[]::text[], true, '2-4 business days', 20, false, true),
  ('metro', 'South & Metro Hubs', 'Bengaluru, Chennai, Mumbai, Delhi, Kolkata, Pune & major hubs', ARRAY['11', '40', '41', '56', '60', '70'], ARRAY[]::text[], true, '3-5 business days', 30, false, true),
  ('remote', 'Remote, Hills & Islands', 'North-East states, Jammu & Kashmir, Ladakh, and Island territories', ARRAY['19', '744', '79'], ARRAY[]::text[], true, '5-8 business days', 40, false, true),
  ('national', 'Rest of India', 'Standard pan-India delivery zone', ARRAY[]::text[], ARRAY[]::text[], true, '4-6 business days', 100, true, true)
ON CONFLICT (code) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.sf_shipping_rate_slabs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  zone_id UUID NOT NULL REFERENCES public.sf_shipping_zones(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  min_weight_grams INTEGER NOT NULL DEFAULT 1 CHECK (min_weight_grams >= 0),
  max_weight_grams INTEGER NULL CHECK (max_weight_grams IS NULL OR max_weight_grams >= min_weight_grams),
  rate NUMERIC NOT NULL CHECK (rate >= 0),
  additional_per_kg_rate NUMERIC NOT NULL DEFAULT 0 CHECK (additional_per_kg_rate >= 0),
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (zone_id, min_weight_grams, max_weight_grams)
);

CREATE INDEX IF NOT EXISTS sf_shipping_slabs_zone_idx
  ON public.sf_shipping_rate_slabs (zone_id, is_active, min_weight_grams);

DO $$
DECLARE
  z RECORD;
  base_500 NUMERIC;
  base_1000 NUMERIC;
  base_2000 NUMERIC;
  base_5000 NUMERIC;
  extra_kg NUMERIC;
BEGIN
  FOR z IN SELECT id, code FROM public.sf_shipping_zones LOOP
    IF NOT EXISTS (SELECT 1 FROM public.sf_shipping_rate_slabs s WHERE s.zone_id = z.id) THEN
      IF z.code = 'local' THEN
        base_500 := 40; base_1000 := 60; base_2000 := 90; base_5000 := 150; extra_kg := 30;
      ELSIF z.code = 'ap_ts' THEN
        base_500 := 60; base_1000 := 90; base_2000 := 140; base_5000 := 220; extra_kg := 45;
      ELSIF z.code = 'metro' THEN
        base_500 := 80; base_1000 := 120; base_2000 := 180; base_5000 := 290; extra_kg := 60;
      ELSIF z.code = 'remote' THEN
        base_500 := 130; base_1000 := 190; base_2000 := 280; base_5000 := 450; extra_kg := 95;
      ELSE
        base_500 := 90; base_1000 := 135; base_2000 := 210; base_5000 := 340; extra_kg := 70;
      END IF;

      INSERT INTO public.sf_shipping_rate_slabs (zone_id, label, min_weight_grams, max_weight_grams, rate, additional_per_kg_rate, is_active)
      VALUES
        (z.id, 'Up to 500 g', 1, 500, base_500, 0, true),
        (z.id, '501 g – 1 kg', 501, 1000, base_1000, 0, true),
        (z.id, '1.01 kg – 2 kg', 1001, 2000, base_2000, 0, true),
        (z.id, '2.01 kg – 5 kg', 2001, 5000, base_5000, 0, true),
        (z.id, 'Above 5 kg', 5001, NULL, base_5000, extra_kg, true)
      ON CONFLICT DO NOTHING;
    END IF;
  END LOOP;
END
$$;

ALTER TABLE public.sf_shipping_zones ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sf_shipping_rate_slabs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS sf_shipping_zones_public_read ON public.sf_shipping_zones;
DROP POLICY IF EXISTS sf_shipping_zones_admin_write ON public.sf_shipping_zones;
CREATE POLICY sf_shipping_zones_admin_write
  ON public.sf_shipping_zones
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

DROP POLICY IF EXISTS sf_shipping_slabs_public_read ON public.sf_shipping_rate_slabs;
DROP POLICY IF EXISTS sf_shipping_slabs_admin_write ON public.sf_shipping_rate_slabs;
CREATE POLICY sf_shipping_slabs_admin_write
  ON public.sf_shipping_rate_slabs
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

REVOKE ALL ON TABLE public.sf_shipping_zones FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sf_shipping_zones TO service_role;

REVOKE ALL ON TABLE public.sf_shipping_rate_slabs FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sf_shipping_rate_slabs TO service_role;

-- -----------------------------------------------------------------------------
-- 6. SAVED CUSTOMER ADDRESSES (`public.sf_customer_addresses`)
--    Strict owner-only RLS + zero seller/anon access (API accesses via service_role).
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.sf_customer_addresses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  label TEXT NOT NULL DEFAULT 'Home',
  customer_name TEXT NOT NULL,
  customer_mobile TEXT NOT NULL,
  address TEXT NOT NULL,
  city TEXT NOT NULL,
  state TEXT NOT NULL,
  pincode TEXT NOT NULL,
  is_default BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS sf_customer_addresses_user_idx
  ON public.sf_customer_addresses (user_id, is_default DESC, updated_at DESC);

ALTER TABLE public.sf_customer_addresses ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS sf_customer_addresses_own_all ON public.sf_customer_addresses;
CREATE POLICY sf_customer_addresses_own_all
  ON public.sf_customer_addresses
  FOR ALL
  TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

REVOKE ALL ON TABLE public.sf_customer_addresses FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sf_customer_addresses TO service_role;

-- -----------------------------------------------------------------------------
-- 7. COUPON CAMPAIGN COLUMNS, REDEMPTIONS, EVENTS & OFFERS
--    (`sf_coupons` additive columns, `sf_coupon_redemptions`, `sf_coupon_events`, `sf_offers`)
-- -----------------------------------------------------------------------------
ALTER TABLE public.sf_coupons
  ADD COLUMN IF NOT EXISTS display_name TEXT,
  ADD COLUMN IF NOT EXISTS description TEXT,
  ADD COLUMN IF NOT EXISTS campaign_type TEXT NOT NULL DEFAULT 'general',
  ADD COLUMN IF NOT EXISTS max_uses_per_customer INTEGER,
  ADD COLUMN IF NOT EXISTS min_eligible_weight_grams INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS new_customer_only BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS first_order_only BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS eligible_product_ids TEXT[],
  ADD COLUMN IF NOT EXISTS eligible_category_slugs TEXT[],
  ADD COLUMN IF NOT EXISTS eligible_user_ids UUID[],
  ADD COLUMN IF NOT EXISTS auto_display BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS stackable_with_offers BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS view_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS apply_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS public.sf_coupon_redemptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  coupon_id UUID NULL,
  coupon_code TEXT NOT NULL,
  user_id UUID NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  order_id TEXT NULL,
  discount_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'redeemed' CHECK (status IN ('redeemed', 'released')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  released_at TIMESTAMPTZ NULL
);

CREATE INDEX IF NOT EXISTS sf_coupon_redemptions_code_user_idx
  ON public.sf_coupon_redemptions (coupon_code, user_id, status);
CREATE INDEX IF NOT EXISTS sf_coupon_redemptions_order_idx
  ON public.sf_coupon_redemptions (order_id);

CREATE TABLE IF NOT EXISTS public.sf_coupon_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  coupon_id UUID NULL,
  coupon_code TEXT NOT NULL,
  user_id UUID NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  event_type TEXT NOT NULL CHECK (event_type IN ('viewed', 'applied', 'redeemed')),
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS sf_coupon_events_code_type_idx
  ON public.sf_coupon_events (coupon_code, event_type, created_at DESC);

CREATE TABLE IF NOT EXISTS public.sf_offers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL,
  subtitle TEXT NULL,
  banner_message TEXT NULL,
  cta_label TEXT NULL,
  cta_href TEXT DEFAULT '/shop',
  scope TEXT NOT NULL DEFAULT 'storewide'
    CHECK (scope IN ('storewide', 'category', 'product', 'banner_only')),
  discount_type TEXT NOT NULL DEFAULT 'none'
    CHECK (discount_type IN ('percentage', 'fixed', 'none')),
  discount_value NUMERIC(12,2) NOT NULL DEFAULT 0,
  max_discount NUMERIC(12,2) NULL,
  min_order_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
  min_weight_grams INTEGER NOT NULL DEFAULT 0,
  eligible_category_slugs TEXT[] NULL,
  eligible_product_ids TEXT[] NULL,
  priority INTEGER NOT NULL DEFAULT 100,
  stackable_with_coupons BOOLEAN NOT NULL DEFAULT false,
  show_homepage_banner BOOLEAN NOT NULL DEFAULT false,
  show_checkout_banner BOOLEAN NOT NULL DEFAULT false,
  starts_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NULL,
  is_active BOOLEAN NOT NULL DEFAULT true,
  usage_limit INTEGER NULL,
  usage_count INTEGER NOT NULL DEFAULT 0,
  impressions_count INTEGER NOT NULL DEFAULT 0,
  redemptions_count INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS sf_offers_active_priority_idx
  ON public.sf_offers (is_active, priority ASC, created_at DESC);

DO $$
DECLARE
  v_tbl TEXT;
BEGIN
  FOREACH v_tbl IN ARRAY ARRAY['sf_coupon_redemptions', 'sf_coupon_events', 'sf_offers'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', v_tbl);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon, authenticated', v_tbl);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO service_role', v_tbl);
  END LOOP;
END
$$;

-- -----------------------------------------------------------------------------
-- 8. SELLER COMMISSION SETTINGS (`public.sf_commission_settings`)
--    Canonical hybrid commission schema used by `/api/orders` suborder splits.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.sf_commission_settings (
  id TEXT PRIMARY KEY DEFAULT 'default',
  default_commission_pct NUMERIC(5,2) NOT NULL DEFAULT 15.00
    CHECK (default_commission_pct >= 0 AND default_commission_pct <= 100),
  settlement_schedule TEXT NOT NULL DEFAULT 'weekly'
    CHECK (settlement_schedule IN ('weekly', 'biweekly', 'monthly', 'manual')),
  min_settlement_amount NUMERIC(10,2) NOT NULL DEFAULT 500.00
    CHECK (min_settlement_amount >= 0),
  deduct_refunds BOOLEAN NOT NULL DEFAULT true,
  adjust_cancellations BOOLEAN NOT NULL DEFAULT true,
  min_commission_amount NUMERIC(12,2) NULL,
  max_commission_amount NUMERIC(12,2) NULL,
  commission_on_shipping BOOLEAN NOT NULL DEFAULT false,
  default_pricing_model TEXT NOT NULL DEFAULT 'commission',
  settlement_hold_days INTEGER NOT NULL DEFAULT 0,
  require_delivery_for_settlement BOOLEAN NOT NULL DEFAULT true,
  allow_settlement_with_pending_refund BOOLEAN NOT NULL DEFAULT false,
  updated_by UUID NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.sf_commission_settings
  ADD COLUMN IF NOT EXISTS min_commission_amount NUMERIC(12,2) NULL,
  ADD COLUMN IF NOT EXISTS max_commission_amount NUMERIC(12,2) NULL,
  ADD COLUMN IF NOT EXISTS commission_on_shipping BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS default_pricing_model TEXT NOT NULL DEFAULT 'commission',
  ADD COLUMN IF NOT EXISTS settlement_hold_days INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS require_delivery_for_settlement BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS allow_settlement_with_pending_refund BOOLEAN NOT NULL DEFAULT false;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.sf_commission_settings'::regclass
      AND conname = 'sf_commission_settings_pricing_model_check'
  ) THEN
    ALTER TABLE public.sf_commission_settings
      ADD CONSTRAINT sf_commission_settings_pricing_model_check
      CHECK (default_pricing_model IN ('commission', 'admin_final_price'));
  END IF;
END
$$;

INSERT INTO public.sf_commission_settings (
  id, default_commission_pct, settlement_schedule, min_settlement_amount,
  deduct_refunds, adjust_cancellations
)
VALUES ('default', 15.00, 'weekly', 500.00, true, true)
ON CONFLICT (id) DO NOTHING;

ALTER TABLE public.sf_commission_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS sf_commission_settings_admin_all ON public.sf_commission_settings;
CREATE POLICY sf_commission_settings_admin_all
  ON public.sf_commission_settings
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

REVOKE ALL ON TABLE public.sf_commission_settings FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sf_commission_settings TO service_role;

-- 8b. Duplicate-Settlement Lock Table (`public.sf_settlement_suborder_links`)
--     UNIQUE(suborder_id) guarantees a seller suborder can NEVER be paid out twice.
CREATE TABLE IF NOT EXISTS public.sf_settlement_suborder_links (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  settlement_id UUID NOT NULL REFERENCES public.sf_partner_settlements(id) ON DELETE CASCADE,
  suborder_id UUID NOT NULL REFERENCES public.sf_seller_suborders(id) ON DELETE RESTRICT,
  partner_user_id UUID NOT NULL,
  locked_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (suborder_id)
);

CREATE INDEX IF NOT EXISTS idx_sf_settlement_suborder_links_settlement
  ON public.sf_settlement_suborder_links (settlement_id);

ALTER TABLE public.sf_settlement_suborder_links ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS sf_settlement_suborder_links_admin_all ON public.sf_settlement_suborder_links;
CREATE POLICY sf_settlement_suborder_links_admin_all
  ON public.sf_settlement_suborder_links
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

REVOKE ALL ON TABLE public.sf_settlement_suborder_links FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sf_settlement_suborder_links TO service_role;

-- -----------------------------------------------------------------------------
-- 9. PARTNER ACTIVITY AUDIT LOGS & ADMIN/PARTNER NOTIFICATIONS
--    Required by `lib/partner-kyc.ts` during seller order, shipment, and privacy events.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.sf_partner_activity_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_user_id UUID NOT NULL,
  partner_id UUID NULL,
  actor_user_id UUID NULL,
  actor_role TEXT NOT NULL DEFAULT 'business_partner',
  actor_email TEXT NULL,
  event_type TEXT NOT NULL,
  entity_type TEXT NULL,
  entity_id TEXT NULL,
  summary TEXT NOT NULL,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  ip_address TEXT NULL,
  user_agent TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sf_partner_activity_logs_partner
  ON public.sf_partner_activity_logs (partner_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_sf_partner_activity_logs_event
  ON public.sf_partner_activity_logs (event_type, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_sf_partner_activity_logs_created
  ON public.sf_partner_activity_logs (created_at DESC);

ALTER TABLE public.sf_partner_activity_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS sf_partner_activity_logs_admin_select ON public.sf_partner_activity_logs;
CREATE POLICY sf_partner_activity_logs_admin_select
  ON public.sf_partner_activity_logs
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

REVOKE ALL ON TABLE public.sf_partner_activity_logs FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON TABLE public.sf_partner_activity_logs TO service_role;

CREATE TABLE IF NOT EXISTS public.sf_admin_notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  category TEXT NOT NULL CHECK (
    category IN (
      'partner_application',
      'document_verification',
      'product_approval',
      'new_order',
      'seller_acceptance',
      'payment_failure',
      'refund_update',
      'shipping_exception',
      'settlement_request',
      'security_event',
      'system'
    )
  ),
  severity TEXT NOT NULL DEFAULT 'info' CHECK (
    severity IN ('info', 'warning', 'critical', 'success')
  ),
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  action_url TEXT NULL,
  entity_type TEXT NULL,
  entity_id TEXT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  is_read BOOLEAN NOT NULL DEFAULT false,
  read_by UUID NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  read_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sf_admin_notifications_unread
  ON public.sf_admin_notifications (is_read, created_at DESC);

ALTER TABLE public.sf_admin_notifications ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS sf_admin_notifications_admin_all ON public.sf_admin_notifications;
CREATE POLICY sf_admin_notifications_admin_all
  ON public.sf_admin_notifications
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

REVOKE ALL ON TABLE public.sf_admin_notifications FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sf_admin_notifications TO service_role;

CREATE TABLE IF NOT EXISTS public.sf_partner_notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_user_id UUID NOT NULL,
  category TEXT NOT NULL DEFAULT 'kyc_status',
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  action_url TEXT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  is_read BOOLEAN NOT NULL DEFAULT false,
  read_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sf_partner_notifications_user
  ON public.sf_partner_notifications (partner_user_id, is_read, created_at DESC);

ALTER TABLE public.sf_partner_notifications ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS sf_partner_notifications_owner_read ON public.sf_partner_notifications;
CREATE POLICY sf_partner_notifications_owner_read
  ON public.sf_partner_notifications
  FOR SELECT
  TO authenticated
  USING (auth.uid() = partner_user_id);

DROP POLICY IF EXISTS sf_partner_notifications_admin_all ON public.sf_partner_notifications;
CREATE POLICY sf_partner_notifications_admin_all
  ON public.sf_partner_notifications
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

REVOKE ALL ON TABLE public.sf_partner_notifications FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sf_partner_notifications TO service_role;

-- -----------------------------------------------------------------------------
-- 10. MULTI-SHIPMENT-SAFE ORDER CANCELLATION & STOCK RESTORE RPC
--     Fixes legacy `LIMIT 1` lookup so cancelled historical shipment rows never
--     mask an active dispatched shipment on multi-shipment or recreated orders.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.sf_cancel_order_and_restore_stock(
  p_order_id TEXT,
  p_user_id UUID,
  p_reason TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_order RECORD;
  v_status TEXT;
  v_has_dispatched_shipment BOOLEAN := false;
  v_item JSONB;
  v_prod_id TEXT;
  v_qty INTEGER;
  v_restored_items INTEGER := 0;
  v_released_coupons INTEGER := 0;
  v_redemption RECORD;
BEGIN
  IF p_order_id IS NULL OR BTRIM(p_order_id) = '' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Order ID is required.');
  END IF;

  SELECT *
  INTO v_order
  FROM public.orders
  WHERE id::text = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Order not found.');
  END IF;

  IF p_user_id IS NOT NULL AND v_order.user_id IS DISTINCT FROM p_user_id THEN
    RETURN jsonb_build_object('success', false, 'error', 'Access denied for this order.');
  END IF;

  v_status := LOWER(REPLACE(BTRIM(COALESCE(v_order.order_status, '')), ' ', '_'));

  IF v_status NOT IN (
    'pending',
    'new',
    'payment_pending',
    'payment_authorized',
    'paid',
    'confirmed',
    'order_confirmed',
    'processing',
    'preparing',
    'in_progress',
    'packed',
    'ready_to_ship',
    'cancellation_requested'
  ) THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', format('Order in "%s" state can no longer be cancelled by customer.', COALESCE(v_order.order_status, 'unknown'))
    );
  END IF;

  -- Multi-shipment safe dispatch check (ignores cancelled historical rows)
  IF to_regclass('public.sf_shipments') IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1
      FROM public.sf_shipments
      WHERE order_id = p_order_id
        AND COALESCE(LOWER(status), '') IN (
          'shipped', 'in_transit', 'out_for_delivery', 'delivered', 'picked_up'
        )
    )
    INTO v_has_dispatched_shipment;

    IF v_has_dispatched_shipment THEN
      RETURN jsonb_build_object(
        'success', false,
        'error', 'This shipment has already been handed over to the courier and cannot be cancelled.'
      );
    END IF;
  END IF;

  UPDATE public.orders
  SET order_status = 'cancelled'
  WHERE id::text = p_order_id;

  IF v_order.items IS NOT NULL AND jsonb_typeof(v_order.items::jsonb) = 'array' THEN
    FOR v_item IN SELECT * FROM jsonb_array_elements(v_order.items::jsonb)
    LOOP
      v_prod_id := BTRIM(COALESCE(v_item->>'id', ''));
      v_qty := GREATEST(0, FLOOR(COALESCE((v_item->>'quantity')::numeric, 0))::integer);

      IF v_prod_id <> '' AND v_qty > 0 THEN
        UPDATE public.products
        SET stock = stock + v_qty
        WHERE id::text = v_prod_id
          AND stock IS NOT NULL;

        IF FOUND THEN
          v_restored_items := v_restored_items + 1;
        END IF;
      END IF;
    END LOOP;
  END IF;

  IF to_regclass('public.sf_coupon_redemptions') IS NOT NULL THEN
    FOR v_redemption IN
      UPDATE public.sf_coupon_redemptions
      SET status = 'released',
          released_at = NOW()
      WHERE order_id = p_order_id
        AND status = 'redeemed'
      RETURNING coupon_id, coupon_code
    LOOP
      v_released_coupons := v_released_coupons + 1;
      IF to_regclass('public.sf_coupons') IS NOT NULL THEN
        UPDATE public.sf_coupons
        SET usage_count = GREATEST(0, COALESCE(usage_count, 0) - 1)
        WHERE (v_redemption.coupon_id IS NOT NULL AND id = v_redemption.coupon_id)
           OR (v_redemption.coupon_id IS NULL AND UPPER(code) = UPPER(v_redemption.coupon_code));
      END IF;
    END LOOP;
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'order_id', p_order_id,
    'restored_items', v_restored_items,
    'released_coupons', v_released_coupons,
    'reason', COALESCE(p_reason, 'Cancelled before dispatch')
  );
END;
$$;

REVOKE ALL ON FUNCTION public.sf_cancel_order_and_restore_stock(TEXT, UUID, TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sf_cancel_order_and_restore_stock(TEXT, UUID, TEXT)
  TO service_role;

COMMIT;
