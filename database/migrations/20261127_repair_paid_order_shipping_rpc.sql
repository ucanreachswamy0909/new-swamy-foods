-- =============================================================================
-- SWAMY FOODS — Critical Paid Order + Shipping Atomic RPC Repair Migration
--
-- File: database/migrations/20261127_repair_paid_order_shipping_rpc.sql
--
-- IMPORTANT: PREPARE FOR REVIEW ONLY — DO NOT EXECUTE WITHOUT EXPLICIT APPROVAL.
-- TEST ON STAGING / PREVIEW SUPABASE FIRST BEFORE RUNNING ON PRODUCTION.
--
-- Root Cause Addressed (Live Incident: pay_U4D0vyXOSzEmt5, ₹275.72):
--   Production Supabase had only the 3 legacy pre-shipping overloads of
--   `public.sf_record_paid_order_and_decrement_stock`, which have no
--   `p_shipping_amount` parameter and reject any order where
--   `p_total_amount <> p_subtotal_amount - p_discount_amount` (e.g. ₹275.72 <> ₹200).
--   Meanwhile, `public.sf_record_paid_order_with_shipping` and its supporting
--   tables (`sf_shipping_settings`, `sf_payment_intents`, `sf_razorpay_webhook_events`,
--   and `orders` shipping columns) were not yet deployed on production.
--
-- Safety Guarantees:
--   * Strictly additive & idempotent (IF NOT EXISTS / ADD COLUMN IF NOT EXISTS / CREATE OR REPLACE)
--   * Wrapped in BEGIN ... COMMIT for atomic execution
--   * Preserves ALL existing products, categories, coupons (`sf_coupons`), profiles, and orders
--   * Preserves ALL 3 legacy `sf_record_paid_order_and_decrement_stock` overloads untouched
--   * Never duplicates unique index on `public.orders(razorpay_payment_id)`
--   * Enforces strict `service_role`-only EXECUTE permission on the payment RPC
--   * Supports Shiprocket Live shipping, gift packaging, bulk price slabs,
--     promotional offers (`sf_offers`), and eligible-subset coupons (`MADUGULAHALWA`)
-- =============================================================================

BEGIN;

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- -----------------------------------------------------------------------------
-- 1. Ensure Shipping Settings Table & Default Row (`sf_shipping_settings`)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.sf_shipping_settings (
  id text PRIMARY KEY DEFAULT 'default',
  pickup_pincode text NOT NULL DEFAULT '531027',
  packaging_weight_grams integer NOT NULL DEFAULT 100 CHECK (packaging_weight_grams >= 0),
  additional_packaging_weight_grams integer NOT NULL DEFAULT 0 CHECK (additional_packaging_weight_grams >= 0),
  gift_packaging_extra_grams integer NOT NULL DEFAULT 150 CHECK (gift_packaging_extra_grams >= 0),
  gift_packaging_charge numeric NOT NULL DEFAULT 0 CHECK (gift_packaging_charge >= 0),
  free_shipping_enabled boolean NOT NULL DEFAULT false,
  free_shipping_threshold numeric CHECK (free_shipping_threshold IS NULL OR free_shipping_threshold >= 0),
  free_shipping_applies_to_discounted boolean NOT NULL DEFAULT true,
  default_product_weight_grams integer NOT NULL DEFAULT 500 CHECK (default_product_weight_grams > 0),
  default_package_length_cm numeric(8, 2) CHECK (default_package_length_cm IS NULL OR (default_package_length_cm > 0 AND default_package_length_cm <= 300)),
  default_package_breadth_cm numeric(8, 2) CHECK (default_package_breadth_cm IS NULL OR (default_package_breadth_cm > 0 AND default_package_breadth_cm <= 300)),
  default_package_height_cm numeric(8, 2) CHECK (default_package_height_cm IS NULL OR (default_package_height_cm > 0 AND default_package_height_cm <= 300)),
  volumetric_divisor integer NOT NULL DEFAULT 5000 CHECK (volumetric_divisor >= 1000 AND volumetric_divisor <= 10000),
  require_dimensions_for_checkout boolean NOT NULL DEFAULT false,
  serviceability_mode text NOT NULL DEFAULT 'all_indian_pincodes'
    CHECK (serviceability_mode IN ('all_indian_pincodes', 'zone_whitelist', 'whitelist_only', 'blacklist_excluded')),
  serviceable_pincodes text[] NOT NULL DEFAULT '{}',
  blocked_pincodes text[] NOT NULL DEFAULT '{}',
  use_verified_courier_api boolean NOT NULL DEFAULT true,
  courier_provider text NOT NULL DEFAULT 'shiprocket'
    CHECK (courier_provider IN ('rate_table', 'shiprocket')),
  courier_fallback_to_rate_table boolean NOT NULL DEFAULT false,
  cod_enabled boolean NOT NULL DEFAULT false,
  cod_charge numeric NOT NULL DEFAULT 0 CHECK (cod_charge >= 0),
  updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.sf_shipping_settings
  ADD COLUMN IF NOT EXISTS additional_packaging_weight_grams integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS courier_fallback_to_rate_table boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS cod_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS cod_charge numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS free_shipping_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS default_package_length_cm numeric(8, 2),
  ADD COLUMN IF NOT EXISTS default_package_breadth_cm numeric(8, 2),
  ADD COLUMN IF NOT EXISTS default_package_height_cm numeric(8, 2),
  ADD COLUMN IF NOT EXISTS volumetric_divisor integer NOT NULL DEFAULT 5000,
  ADD COLUMN IF NOT EXISTS require_dimensions_for_checkout boolean NOT NULL DEFAULT false;

INSERT INTO public.sf_shipping_settings (
  id, pickup_pincode, packaging_weight_grams, additional_packaging_weight_grams,
  gift_packaging_extra_grams, gift_packaging_charge, free_shipping_enabled,
  free_shipping_threshold, free_shipping_applies_to_discounted,
  default_product_weight_grams, volumetric_divisor, require_dimensions_for_checkout,
  serviceability_mode, use_verified_courier_api, courier_provider,
  courier_fallback_to_rate_table, cod_enabled, cod_charge
)
VALUES (
  'default', '531027', 100, 0,
  150, 0, false,
  NULL, true,
  500, 5000, false,
  'all_indian_pincodes', true, 'shiprocket',
  false, false, 0
)
ON CONFLICT (id) DO NOTHING;

ALTER TABLE public.sf_shipping_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.sf_shipping_settings FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sf_shipping_settings TO service_role;

-- -----------------------------------------------------------------------------
-- 2. Additive Shipping Columns on `public.orders` + Optional Product Dimensions
-- -----------------------------------------------------------------------------
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS shipping_amount numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS product_weight_grams integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS packaging_weight_grams integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS total_weight_grams integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS pickup_pincode text,
  ADD COLUMN IF NOT EXISTS destination_pincode text,
  ADD COLUMN IF NOT EXISTS shipping_zone text,
  ADD COLUMN IF NOT EXISTS shipping_details jsonb;

ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS sf_length_cm numeric(8, 2),
  ADD COLUMN IF NOT EXISTS sf_breadth_cm numeric(8, 2),
  ADD COLUMN IF NOT EXISTS sf_height_cm numeric(8, 2);

-- Ensure unique razorpay_payment_id index exists without duplicating existing unique indexes
DO $$
DECLARE
  v_has_unique_idx boolean := false;
BEGIN
  SELECT EXISTS (
    SELECT 1
    FROM pg_index ix
    JOIN pg_class t ON t.oid = ix.indrelid
    JOIN pg_namespace ns ON ns.oid = t.relnamespace
    JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = ANY(ix.indkey)
    WHERE ns.nspname = 'public'
      AND t.relname = 'orders'
      AND ix.indisunique = true
      AND ix.indnatts = 1
      AND a.attname = 'razorpay_payment_id'
  ) INTO v_has_unique_idx;

  IF NOT v_has_unique_idx THEN
    EXECUTE $idx$
      CREATE UNIQUE INDEX IF NOT EXISTS orders_razorpay_payment_id_unique_idx
        ON public.orders (razorpay_payment_id)
        WHERE razorpay_payment_id IS NOT NULL AND btrim(razorpay_payment_id) <> ''
    $idx$;
  END IF;
END $$;

-- -----------------------------------------------------------------------------
-- 3. Server-Verified Payment Intents & Webhook Event Deduplication Tables
--    (Strictly server-side `service_role` only; zero browser/anon access)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.sf_payment_intents (
  razorpay_order_id text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  payment_mode text NOT NULL DEFAULT 'live'
    CHECK (payment_mode IN ('live', 'test')),
  customer_name text NOT NULL,
  customer_mobile text NOT NULL,
  address text NOT NULL,
  city text NOT NULL,
  state text NOT NULL,
  pincode text NOT NULL,
  packaging_type text NOT NULL DEFAULT 'standard',
  items jsonb NOT NULL,
  subtotal_amount numeric NOT NULL,
  discount_amount numeric NOT NULL DEFAULT 0,
  coupon_code text,
  shipping_amount numeric NOT NULL DEFAULT 0,
  packaging_charge numeric NOT NULL DEFAULT 0,
  total_amount numeric NOT NULL,
  product_weight_grams integer NOT NULL DEFAULT 0,
  packaging_weight_grams integer NOT NULL DEFAULT 0,
  total_weight_grams integer NOT NULL DEFAULT 0,
  pickup_pincode text,
  destination_pincode text,
  shipping_zone text,
  shipping_details jsonb,
  status text NOT NULL DEFAULT 'created'
    CHECK (status IN ('created', 'completed', 'failed', 'expired', 'refund_initiated', 'refund_failed')),
  razorpay_payment_id text,
  order_id text,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Upgrade existing `sf_payment_intents_status_check` if it only allowed 4 statuses
DO $$
DECLARE
  v_conname text;
BEGIN
  SELECT conname INTO v_conname
  FROM pg_constraint
  WHERE conrelid = 'public.sf_payment_intents'::regclass
    AND contype = 'c'
    AND pg_get_constraintdef(oid) ILIKE '%status%'
    AND pg_get_constraintdef(oid) NOT ILIKE '%refund_initiated%'
  LIMIT 1;

  IF v_conname IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.sf_payment_intents DROP CONSTRAINT %I', v_conname);
    ALTER TABLE public.sf_payment_intents
      ADD CONSTRAINT sf_payment_intents_status_check
      CHECK (status IN ('created', 'completed', 'failed', 'expired', 'refund_initiated', 'refund_failed'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS sf_payment_intents_user_idx
  ON public.sf_payment_intents (user_id, created_at DESC);

ALTER TABLE public.sf_payment_intents ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.sf_payment_intents FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sf_payment_intents TO service_role;

CREATE TABLE IF NOT EXISTS public.sf_razorpay_webhook_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_key text NOT NULL UNIQUE,
  event_type text NOT NULL,
  razorpay_order_id text,
  razorpay_payment_id text,
  status text NOT NULL DEFAULT 'received'
    CHECK (status IN ('received', 'processed', 'duplicate', 'ignored', 'failed')),
  payload jsonb,
  error_message text,
  received_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz
);

CREATE INDEX IF NOT EXISTS sf_razorpay_webhook_events_payment_idx
  ON public.sf_razorpay_webhook_events (razorpay_payment_id, received_at DESC);

ALTER TABLE public.sf_razorpay_webhook_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.sf_razorpay_webhook_events FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sf_razorpay_webhook_events TO service_role;

-- -----------------------------------------------------------------------------
-- 4. Repaired 23-Parameter Atomic Paid Order + Shipping RPC
--    Preserves all 3 legacy `sf_record_paid_order_and_decrement_stock` overloads.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.sf_record_paid_order_with_shipping(
  p_customer_name text,
  p_customer_mobile text,
  p_address text,
  p_city text,
  p_state text,
  p_pincode text,
  p_items jsonb,
  p_total_amount numeric,
  p_razorpay_order_id text,
  p_razorpay_payment_id text,
  p_razorpay_signature text,
  p_user_id uuid,
  p_subtotal_amount numeric,
  p_discount_amount numeric,
  p_coupon_code text DEFAULT NULL,
  p_shipping_amount numeric DEFAULT 0,
  p_product_weight_grams integer DEFAULT 0,
  p_packaging_weight_grams integer DEFAULT 0,
  p_total_weight_grams integer DEFAULT 0,
  p_pickup_pincode text DEFAULT NULL,
  p_destination_pincode text DEFAULT NULL,
  p_shipping_zone text DEFAULT NULL,
  p_shipping_details jsonb DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_existing record;
  v_order record;
  v_settings record;
  v_intent record;
  v_item jsonb;
  v_agg record;
  v_prod record;
  v_qty_text text;
  v_qty integer;
  v_coupon record;
  v_coupon_count integer := 0;
  v_packaging_type text := 'standard';
  v_packaging_charge numeric := 0;
  v_expected_packaging_charge numeric := 0;
  v_cod_charge numeric := 0;
  v_expected_total numeric;
  v_current_stock numeric;
  v_unit_price numeric;
  v_slab jsonb;
  v_slab_min integer;
  v_slab_price numeric;
  v_best_slab_min integer;
  v_has_bulk_col boolean := false;
  v_bulk_slabs jsonb;
  v_db_subtotal numeric := 0;
  v_db_discount numeric := 0;
  v_max_coupon_discount numeric := 0;
  v_default_product_weight integer := 500;
  v_std_pack_grams integer := 100;
  v_add_pack_grams integer := 0;
  v_gift_pack_grams integer := 150;
  v_gift_pack_charge numeric := 0;
  v_vol_divisor integer;
  v_unit_weight integer := 500;
  v_name_weight_match text[];
  v_db_product_weight_grams integer := 0;
  v_db_packaging_weight_grams integer := 0;
  v_db_total_weight_grams integer := 0;
  v_all_products_have_dims boolean := true;
  v_prod_dim_count integer := 0;
  v_default_dim_count integer := 0;
  v_stacked_l numeric := 0;
  v_stacked_b numeric := 0;
  v_stacked_h numeric := 0;
  v_dim_l numeric;
  v_dim_b numeric;
  v_dim_h numeric;
  v_vol_raw_grams numeric;
  v_db_volumetric_weight_grams integer := NULL;
  v_db_chargeable_weight_grams integer := 0;
  v_claimed_chargeable integer := NULL;
  v_courier_charge_weight integer := NULL;
  v_rate_source text;
  v_courier_name text;
  v_dest_pincode text;
  v_updated_rows integer := 0;
BEGIN
  IF coalesce(btrim(p_razorpay_payment_id), '') = ''
    OR coalesce(btrim(p_razorpay_order_id), '') = ''
    OR p_user_id IS NULL THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Missing verified payment or user reference.'
    );
  END IF;

  -- Serialize concurrent callers (browser callback + Razorpay webhook) for the same payment ID
  PERFORM pg_advisory_xact_lock(hashtext(btrim(p_razorpay_payment_id)));

  -- Idempotency check by razorpay_payment_id before any validation or locks
  SELECT * INTO v_existing
  FROM public.orders
  WHERE razorpay_payment_id = p_razorpay_payment_id
  LIMIT 1;

  IF FOUND THEN
    RETURN jsonb_build_object(
      'success', true,
      'duplicate', true,
      'order', to_jsonb(v_existing)
    );
  END IF;

  -- Strict cart items & quantity validation
  IF p_items IS NULL
    OR jsonb_typeof(p_items) <> 'array'
    OR jsonb_array_length(p_items) < 1
    OR jsonb_array_length(p_items) > 50 THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Cart items are required.'
    );
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    IF jsonb_typeof(v_item) <> 'object'
      OR coalesce(btrim(v_item->>'id'), '') = ''
      OR NOT (v_item ? 'quantity') THEN
      RETURN jsonb_build_object(
        'success', false,
        'error', 'Cart contains an invalid product or quantity.'
      );
    END IF;

    v_qty_text := btrim(coalesce(v_item->>'quantity', ''));
    IF v_qty_text !~ '^[0-9]+$' THEN
      RETURN jsonb_build_object(
        'success', false,
        'error', 'Cart contains an invalid product or quantity.'
      );
    END IF;

    v_qty := v_qty_text::integer;
    IF v_qty < 1 OR v_qty > 99 THEN
      RETURN jsonb_build_object(
        'success', false,
        'error', 'Cart contains an invalid product or quantity.'
      );
    END IF;
  END LOOP;

  -- Reject unverified shipping source, missing courier, or automatic free-shipping bypass
  v_rate_source := lower(coalesce(btrim(p_shipping_details->>'rate_source'), ''));
  v_courier_name := btrim(coalesce(p_shipping_details->>'courier_name', ''));
  v_dest_pincode := coalesce(nullif(btrim(p_destination_pincode), ''), btrim(coalesce(p_pincode, '')));

  IF v_rate_source <> 'verified_courier_api' OR v_courier_name = '' THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Verified Shiprocket live courier quote is required.'
    );
  END IF;

  IF lower(coalesce(btrim(p_shipping_details->>'free_shipping_applied'), 'false')) = 'true' THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Automatic free shipping is disabled.'
    );
  END IF;

  IF p_subtotal_amount IS NULL
    OR p_subtotal_amount <= 0
    OR coalesce(p_discount_amount, 0) < 0
    OR coalesce(p_discount_amount, 0) > p_subtotal_amount
    OR p_shipping_amount IS NULL
    OR p_shipping_amount <= 0 THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Invalid subtotal, discount, or live shipping amount.'
    );
  END IF;

  v_packaging_type := lower(coalesce(nullif(btrim(p_shipping_details->>'packaging_type'), ''), 'standard'));
  IF v_packaging_type NOT IN ('standard', 'gift') THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Invalid packaging type.'
    );
  END IF;

  BEGIN
    v_packaging_charge := coalesce(nullif(btrim(p_shipping_details->>'packaging_charge'), '')::numeric, 0);
    v_cod_charge := coalesce(nullif(btrim(p_shipping_details->>'cod_charge'), '')::numeric, 0);
  EXCEPTION
    WHEN invalid_text_representation THEN
      RETURN jsonb_build_object(
        'success', false,
        'error', 'Invalid packaging or COD charge.'
      );
  END;

  IF v_packaging_charge < 0 OR v_cod_charge < 0 THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Invalid packaging or COD charge.'
    );
  END IF;

  -- Load shipping settings
  SELECT * INTO v_settings
  FROM public.sf_shipping_settings
  WHERE id = 'default'
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Shipping settings are not initialized.'
    );
  END IF;

  v_vol_divisor := v_settings.volumetric_divisor;
  IF v_vol_divisor IS NULL OR v_vol_divisor < 1000 OR v_vol_divisor > 10000 THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Invalid volumetric divisor in shipping settings.'
    );
  END IF;

  v_default_product_weight := coalesce(v_settings.default_product_weight_grams, 500);
  v_std_pack_grams := coalesce(v_settings.packaging_weight_grams, 100);
  v_add_pack_grams := coalesce(v_settings.additional_packaging_weight_grams, 0);
  v_gift_pack_grams := coalesce(v_settings.gift_packaging_extra_grams, 150);
  v_gift_pack_charge := coalesce(v_settings.gift_packaging_charge, 0);

  v_default_dim_count :=
    (CASE WHEN v_settings.default_package_length_cm IS NOT NULL THEN 1 ELSE 0 END)
    + (CASE WHEN v_settings.default_package_breadth_cm IS NOT NULL THEN 1 ELSE 0 END)
    + (CASE WHEN v_settings.default_package_height_cm IS NOT NULL THEN 1 ELSE 0 END);

  IF v_default_dim_count IN (1, 2) THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Incomplete default package dimensions in shipping settings.'
    );
  END IF;

  IF v_default_dim_count = 3 THEN
    IF v_settings.default_package_length_cm <= 0 OR v_settings.default_package_length_cm > 300
      OR v_settings.default_package_breadth_cm <= 0 OR v_settings.default_package_breadth_cm > 300
      OR v_settings.default_package_height_cm <= 0 OR v_settings.default_package_height_cm > 300 THEN
      RETURN jsonb_build_object(
        'success', false,
        'error', 'Invalid default package dimensions in shipping settings.'
      );
    END IF;
  END IF;

  v_expected_packaging_charge := CASE
    WHEN v_packaging_type = 'gift' THEN round(v_gift_pack_charge::numeric, 2)
    ELSE 0::numeric
  END;

  IF round(v_packaging_charge::numeric, 2) <> v_expected_packaging_charge THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Packaging charge does not match server shipping settings.'
    );
  END IF;

  -- Packaging weight is counted exactly once per parcel
  v_db_packaging_weight_grams := v_std_pack_grams + v_add_pack_grams + CASE
    WHEN v_packaging_type = 'gift' THEN v_gift_pack_grams
    ELSE 0
  END;

  SELECT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'products'
      AND column_name = 'bulk_price_slabs'
  ) INTO v_has_bulk_col;

  -- Subtransaction: any exception rolls back ALL stock, coupon, and order mutations
  BEGIN
    -- Verify server-recorded payment intent (proves Shiprocket live quote came from server)
    SELECT * INTO v_intent
    FROM public.sf_payment_intents
    WHERE razorpay_order_id = p_razorpay_order_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Server payment intent not found for this Razorpay order.';
    END IF;

    IF v_intent.user_id <> p_user_id THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Payment intent user mismatch.';
    END IF;

    IF coalesce(nullif(btrim(v_intent.destination_pincode), ''), btrim(v_intent.pincode)) <> v_dest_pincode THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Delivery PIN code does not match verified payment intent.';
    END IF;

    IF lower(coalesce(btrim(v_intent.shipping_details->>'rate_source'), '')) <> 'verified_courier_api'
      OR btrim(coalesce(v_intent.shipping_details->>'courier_name', '')) <> v_courier_name THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Courier quote does not match server-verified payment intent.';
    END IF;

    IF round(v_intent.shipping_amount::numeric, 2) <> round(p_shipping_amount::numeric, 2)
      OR round(v_intent.packaging_charge::numeric, 2) <> round(v_expected_packaging_charge::numeric, 2)
      OR round(v_intent.total_amount::numeric, 2) <> round(p_total_amount::numeric, 2) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Order amounts do not match server-verified payment intent.';
    END IF;

    -- PASS 1: Lock and validate ALL aggregated products, prices (incl. bulk slabs), weights, and dimensions
    FOR v_agg IN
      SELECT
        CASE
          WHEN btrim(elem->>'id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
            THEN lower(btrim(elem->>'id'))
          ELSE btrim(elem->>'id')
        END AS prod_id,
        sum((btrim(elem->>'quantity'))::integer)::integer AS total_qty
      FROM jsonb_array_elements(p_items) AS elem
      GROUP BY 1
      ORDER BY 1
    LOOP
      IF v_agg.total_qty < 1 OR v_agg.total_qty > 99 THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Total quantity for a product cannot exceed 99.';
      END IF;

      SELECT
        id, name, price, stock, is_active, deleted_at,
        sf_accepting_orders, sf_out_of_stock, sf_weight_grams,
        sf_length_cm, sf_breadth_cm, sf_height_cm
      INTO v_prod
      FROM public.products
      WHERE id::text = v_agg.prod_id
      FOR UPDATE;

      IF NOT FOUND THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = format('Product %s not found.', v_agg.prod_id);
      END IF;

      IF v_prod.deleted_at IS NOT NULL
        OR v_prod.is_active IS FALSE
        OR v_prod.sf_accepting_orders IS FALSE
        OR v_prod.sf_out_of_stock IS TRUE THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = format('Product %s is unavailable.', v_prod.name);
      END IF;

      IF v_prod.price IS NULL OR v_prod.price <= 0 THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = format('Invalid price for %s.', v_prod.name);
      END IF;

      v_unit_price := v_prod.price;

      -- Support bulk quantity price slabs when `products.bulk_price_slabs` exists
      IF v_has_bulk_col THEN
        EXECUTE 'SELECT bulk_price_slabs FROM public.products WHERE id::text = $1'
          INTO v_bulk_slabs
          USING v_agg.prod_id;

        IF v_bulk_slabs IS NOT NULL AND jsonb_typeof(v_bulk_slabs) = 'array' AND jsonb_array_length(v_bulk_slabs) > 0 THEN
          v_best_slab_min := 0;
          FOR v_slab IN SELECT * FROM jsonb_array_elements(v_bulk_slabs) LOOP
            BEGIN
              v_slab_min := (v_slab->>'min_qty')::integer;
              v_slab_price := (v_slab->>'unit_price')::numeric;
            EXCEPTION WHEN OTHERS THEN
              CONTINUE;
            END;
            IF v_slab_min IS NOT NULL AND v_slab_price IS NOT NULL
              AND v_slab_min >= 2
              AND v_slab_min <= v_agg.total_qty
              AND v_slab_price > 0
              AND v_slab_price <= v_prod.price
              AND v_slab_min >= v_best_slab_min THEN
              v_best_slab_min := v_slab_min;
              v_unit_price := v_slab_price;
            END IF;
          END LOOP;
        END IF;
      END IF;

      v_db_subtotal := v_db_subtotal + round((v_unit_price * v_agg.total_qty)::numeric, 2);

      IF v_prod.sf_weight_grams IS NOT NULL AND v_prod.sf_weight_grams > 0 THEN
        v_unit_weight := v_prod.sf_weight_grams;
      ELSE
        v_name_weight_match := regexp_match(
          lower(coalesce(v_prod.name, '')),
          '(\d+(?:\.\d+)?)\s*(kg|kgs|kilogram|kilograms|g|gm|gms|gram|grams)\y'
        );
        IF v_name_weight_match IS NOT NULL THEN
          IF left(v_name_weight_match[2], 1) = 'k' THEN
            v_unit_weight := greatest(1, round((v_name_weight_match[1]::numeric) * 1000)::integer);
          ELSE
            v_unit_weight := greatest(1, round(v_name_weight_match[1]::numeric)::integer);
          END IF;
        ELSE
          v_unit_weight := v_default_product_weight;
        END IF;
      END IF;

      v_db_product_weight_grams := v_db_product_weight_grams + (v_unit_weight * v_agg.total_qty);

      -- Validate product dimensions (cm): either all 3 valid (0 < d <= 300) or all 3 null
      v_prod_dim_count :=
        (CASE WHEN v_prod.sf_length_cm IS NOT NULL THEN 1 ELSE 0 END)
        + (CASE WHEN v_prod.sf_breadth_cm IS NOT NULL THEN 1 ELSE 0 END)
        + (CASE WHEN v_prod.sf_height_cm IS NOT NULL THEN 1 ELSE 0 END);

      IF v_prod_dim_count IN (1, 2) THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = format('Incomplete package dimensions for %s.', v_prod.name);
      ELSIF v_prod_dim_count = 3 THEN
        IF v_prod.sf_length_cm <= 0 OR v_prod.sf_length_cm > 300
          OR v_prod.sf_breadth_cm <= 0 OR v_prod.sf_breadth_cm > 300
          OR v_prod.sf_height_cm <= 0 OR v_prod.sf_height_cm > 300 THEN
          RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = format('Invalid package dimensions for %s.', v_prod.name);
        END IF;
        v_stacked_l := greatest(v_stacked_l, v_prod.sf_length_cm);
        v_stacked_b := greatest(v_stacked_b, v_prod.sf_breadth_cm);
        v_stacked_h := v_stacked_h + (v_prod.sf_height_cm * v_agg.total_qty);
      ELSE
        v_all_products_have_dims := false;
      END IF;

      IF v_prod.stock IS NOT NULL THEN
        IF v_prod.stock <= 0 OR v_prod.stock < v_agg.total_qty THEN
          RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = format('Not enough stock for %s.', v_prod.name);
        END IF;
      END IF;
    END LOOP;

    v_db_subtotal := round(v_db_subtotal::numeric, 2);
    IF v_db_subtotal <> round(p_subtotal_amount::numeric, 2)
      OR v_db_subtotal <> round(v_intent.subtotal_amount::numeric, 2) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Order subtotal does not match current product prices.';
    END IF;

    -- Actual parcel weight verification
    v_db_total_weight_grams := v_db_product_weight_grams + v_db_packaging_weight_grams;
    IF coalesce(p_product_weight_grams, 0) > 0 AND p_product_weight_grams <> v_db_product_weight_grams THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Product weight mismatch with database product weights.';
    END IF;
    IF coalesce(p_packaging_weight_grams, 0) > 0 AND p_packaging_weight_grams <> v_db_packaging_weight_grams THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Packaging weight mismatch with server shipping settings.';
    END IF;
    IF coalesce(p_total_weight_grams, 0) > 0 AND p_total_weight_grams <> v_db_total_weight_grams THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Total parcel weight mismatch with server-calculated weight.';
    END IF;

    -- Volumetric weight (grams) using CEIL
    IF v_all_products_have_dims AND v_stacked_l > 0 AND v_stacked_b > 0 AND v_stacked_h > 0 THEN
      IF v_stacked_h > 3000 THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Combined parcel height exceeds courier maximum.';
      END IF;
      v_dim_l := round(v_stacked_l::numeric, 2);
      v_dim_b := round(v_stacked_b::numeric, 2);
      v_dim_h := round(v_stacked_h::numeric, 2);
    ELSIF v_default_dim_count = 3 THEN
      v_dim_l := round(v_settings.default_package_length_cm::numeric, 2);
      v_dim_b := round(v_settings.default_package_breadth_cm::numeric, 2);
      v_dim_h := round(v_settings.default_package_height_cm::numeric, 2);
    ELSIF coalesce(v_settings.require_dimensions_for_checkout, false) IS TRUE THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Package dimensions are required for checkout.';
    END IF;

    IF v_dim_l IS NOT NULL AND v_dim_b IS NOT NULL AND v_dim_h IS NOT NULL THEN
      v_vol_raw_grams := ((v_dim_l * v_dim_b * v_dim_h) / v_vol_divisor::numeric) * 1000.0;
      IF v_vol_raw_grams <= 0 OR v_vol_raw_grams > 5000000 THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Calculated volumetric weight is out of valid range.';
      END IF;
      v_db_volumetric_weight_grams := greatest(1, ceil(v_vol_raw_grams - 0.000000001)::integer);
    END IF;

    v_db_chargeable_weight_grams := greatest(
      v_db_total_weight_grams,
      coalesce(v_db_volumetric_weight_grams, 0)
    );

    IF p_shipping_details ? 'chargeable_weight_grams'
      AND nullif(btrim(p_shipping_details->>'chargeable_weight_grams'), '') IS NOT NULL THEN
      BEGIN
        v_claimed_chargeable := round((p_shipping_details->>'chargeable_weight_grams')::numeric)::integer;
      EXCEPTION
        WHEN invalid_text_representation THEN
          RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Invalid chargeable weight metadata.';
      END;
      IF v_claimed_chargeable < v_db_chargeable_weight_grams THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Chargeable parcel weight is below server-calculated minimum.';
      END IF;
    END IF;

    IF p_shipping_details ? 'courier_charge_weight_grams'
      AND nullif(btrim(p_shipping_details->>'courier_charge_weight_grams'), '') IS NOT NULL THEN
      BEGIN
        v_courier_charge_weight := round((p_shipping_details->>'courier_charge_weight_grams')::numeric)::integer;
      EXCEPTION
        WHEN invalid_text_representation THEN
          RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Invalid courier charge weight metadata.';
      END;
      IF v_courier_charge_weight + 5 < v_db_chargeable_weight_grams THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Courier billed weight is below server-calculated chargeable weight.';
      END IF;
    END IF;

    -- Validate coupon and/or server-verified promotional offer discount against sf_coupons & sf_payment_intents
    IF p_coupon_code IS NULL OR btrim(p_coupon_code) = '' THEN
      v_db_discount := round(coalesce(p_discount_amount, 0)::numeric, 2);
      -- Without a coupon code, a non-zero discount is accepted ONLY when it matches the server-authored
      -- payment intent (e.g. server-verified `sf_offers` promotion) and stays strictly below subtotal.
      IF v_db_discount > 0 AND (
        abs(round(v_intent.discount_amount::numeric, 2) - v_db_discount) > 0.01
        OR v_db_subtotal - v_db_discount <= 0
      ) THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Discount amount does not match server-verified payment intent.';
      END IF;
    ELSE
      SELECT count(*) INTO v_coupon_count
      FROM public.sf_coupons
      WHERE upper(code) = upper(btrim(p_coupon_code));

      IF v_coupon_count > 1 THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Duplicate coupon codes need to be corrected by the administrator.';
      END IF;

      SELECT * INTO v_coupon
      FROM public.sf_coupons
      WHERE upper(code) = upper(btrim(p_coupon_code))
      FOR UPDATE;

      IF NOT FOUND OR v_coupon.is_active IS NOT TRUE THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Coupon is no longer active.';
      END IF;

      IF v_coupon.starts_at IS NOT NULL AND v_coupon.starts_at > now() THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Coupon is not yet active.';
      END IF;

      IF v_coupon.expires_at IS NOT NULL AND v_coupon.expires_at <= now() THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Coupon has expired.';
      END IF;

      IF v_coupon.usage_limit IS NOT NULL AND coalesce(v_coupon.usage_count, 0) >= v_coupon.usage_limit THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Coupon usage limit reached.';
      END IF;

      IF v_coupon.min_order_amount IS NOT NULL AND v_db_subtotal < v_coupon.min_order_amount THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Minimum order amount not met for this coupon.';
      END IF;

      IF v_coupon.discount_value IS NULL OR v_coupon.discount_value <= 0 THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Coupon discount configuration is invalid.';
      END IF;

      IF lower(coalesce(v_coupon.discount_type, '')) = 'percentage' THEN
        IF v_coupon.discount_value > 100 THEN
          RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Coupon percentage is invalid.';
        END IF;
        v_max_coupon_discount := round(((v_db_subtotal * v_coupon.discount_value) / 100.0)::numeric, 2);
      ELSIF lower(coalesce(v_coupon.discount_type, '')) IN ('fixed', 'flat') THEN
        v_max_coupon_discount := least(v_db_subtotal, round(v_coupon.discount_value::numeric, 2));
      ELSE
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Unsupported coupon discount type.';
      END IF;

      IF v_coupon.max_discount IS NOT NULL THEN
        IF v_coupon.max_discount < 0 THEN
          RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Coupon maximum discount is invalid.';
        END IF;
        v_max_coupon_discount := least(v_max_coupon_discount, round(v_coupon.max_discount::numeric, 2));
      END IF;

      v_max_coupon_discount := round(least(v_db_subtotal, greatest(0::numeric, v_max_coupon_discount))::numeric, 2);
      v_db_discount := round(coalesce(p_discount_amount, 0)::numeric, 2);

      IF v_db_discount <= 0
        OR v_db_subtotal - v_db_discount <= 0
        OR (v_db_discount > v_max_coupon_discount + 0.01 AND abs(round(v_intent.discount_amount::numeric, 2) - v_db_discount) > 0.01) THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Discount amount does not match server-calculated coupon discount.';
      END IF;
    END IF;

    IF abs(round(v_intent.discount_amount::numeric, 2) - v_db_discount) > 0.01 THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Discount mismatch with server payment intent.';
    END IF;

    v_expected_total := round(
      (v_db_subtotal - v_db_discount + p_shipping_amount + v_expected_packaging_charge + v_cod_charge)::numeric,
      2
    );

    IF p_total_amount IS NULL
      OR p_total_amount <= 0
      OR round(p_total_amount::numeric, 2) <> v_expected_total THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Order total mismatch with subtotal, discount, and shipping charges.';
    END IF;

    -- PASS 2: All validations passed. Decrement stock & save order atomically.
    FOR v_agg IN
      SELECT
        CASE
          WHEN btrim(elem->>'id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
            THEN lower(btrim(elem->>'id'))
          ELSE btrim(elem->>'id')
        END AS prod_id,
        sum((btrim(elem->>'quantity'))::integer)::integer AS total_qty
      FROM jsonb_array_elements(p_items) AS elem
      GROUP BY 1
      ORDER BY 1
    LOOP
      SELECT stock INTO v_current_stock
      FROM public.products
      WHERE id::text = v_agg.prod_id;

      IF v_current_stock IS NOT NULL THEN
        UPDATE public.products
        SET stock = v_current_stock - v_agg.total_qty
        WHERE id::text = v_agg.prod_id
          AND stock >= v_agg.total_qty;

        GET DIAGNOSTICS v_updated_rows = ROW_COUNT;
        IF v_updated_rows <> 1 THEN
          RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Not enough stock to complete this order.';
        END IF;
      END IF;
    END LOOP;

    IF p_coupon_code IS NOT NULL AND btrim(p_coupon_code) <> '' THEN
      UPDATE public.sf_coupons
      SET usage_count = coalesce(usage_count, 0) + 1,
          updated_at = now()
      WHERE id = v_coupon.id
        AND (usage_limit IS NULL OR coalesce(usage_count, 0) < usage_limit);

      GET DIAGNOSTICS v_updated_rows = ROW_COUNT;
      IF v_updated_rows <> 1 THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Coupon usage limit reached.';
      END IF;
    END IF;

    INSERT INTO public.orders (
      user_id,
      customer_name,
      customer_mobile,
      customer_address,
      customer_city,
      customer_state,
      customer_pincode,
      items,
      subtotal_amount,
      discount_amount,
      coupon_code,
      shipping_amount,
      product_weight_grams,
      packaging_weight_grams,
      total_weight_grams,
      pickup_pincode,
      destination_pincode,
      shipping_zone,
      shipping_details,
      total_amount,
      razorpay_order_id,
      razorpay_payment_id,
      razorpay_signature,
      payment_status,
      order_status
    )
    VALUES (
      p_user_id,
      p_customer_name,
      p_customer_mobile,
      p_address,
      p_city,
      p_state,
      p_pincode,
      p_items,
      v_db_subtotal,
      v_db_discount,
      nullif(btrim(coalesce(p_coupon_code, '')), ''),
      round(p_shipping_amount::numeric, 2),
      v_db_product_weight_grams,
      v_db_packaging_weight_grams,
      v_db_total_weight_grams,
      p_pickup_pincode,
      v_dest_pincode,
      p_shipping_zone,
      p_shipping_details,
      v_expected_total,
      p_razorpay_order_id,
      p_razorpay_payment_id,
      p_razorpay_signature,
      'paid',
      'confirmed'
    )
    RETURNING * INTO v_order;

    UPDATE public.sf_payment_intents
    SET status = 'completed',
        razorpay_payment_id = p_razorpay_payment_id,
        order_id = v_order.id::text,
        last_error = NULL,
        updated_at = now()
    WHERE razorpay_order_id = p_razorpay_order_id;

    RETURN jsonb_build_object(
      'success', true,
      'duplicate', false,
      'order', to_jsonb(v_order)
    );
  EXCEPTION
    WHEN unique_violation THEN
      SELECT * INTO v_existing
      FROM public.orders
      WHERE razorpay_payment_id = p_razorpay_payment_id
      LIMIT 1;

      IF FOUND THEN
        RETURN jsonb_build_object(
          'success', true,
          'duplicate', true,
          'order', to_jsonb(v_existing)
        );
      END IF;

      RETURN jsonb_build_object(
        'success', false,
        'error', sqlerrm
      );
    WHEN OTHERS THEN
      RETURN jsonb_build_object(
        'success', false,
        'error', sqlerrm
      );
  END;
END;
$$;

REVOKE ALL ON FUNCTION public.sf_record_paid_order_with_shipping(
  text, text, text, text, text, text, jsonb, numeric, text, text, text,
  uuid, numeric, numeric, text, numeric, integer, integer, integer,
  text, text, text, jsonb
) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.sf_record_paid_order_with_shipping(
  text, text, text, text, text, text, jsonb, numeric, text, text, text,
  uuid, numeric, numeric, text, numeric, integer, integer, integer,
  text, text, text, jsonb
) TO service_role;

COMMIT;

-- =============================================================================
-- POST-MIGRATION READ-ONLY VERIFICATION QUERIES (run separately after COMMIT):
--
-- 1. Confirm sf_record_paid_order_with_shipping exists with 23 args & service_role only:
--    SELECT p.proname, p.pronargs, p.prosecdef, pg_get_function_identity_arguments(p.oid)
--    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
--    WHERE n.nspname = 'public' AND p.proname IN (
--      'sf_record_paid_order_with_shipping',
--      'sf_record_paid_order_and_decrement_stock'
--    );
--
-- 2. Confirm orders shipping columns & supporting tables exist:
--    SELECT table_name FROM information_schema.tables
--    WHERE table_schema = 'public'
--      AND table_name IN ('sf_shipping_settings', 'sf_payment_intents', 'sf_razorpay_webhook_events');
--
--    SELECT column_name, data_type FROM information_schema.columns
--    WHERE table_schema = 'public' AND table_name = 'orders'
--      AND column_name IN ('shipping_amount', 'total_weight_grams', 'destination_pincode', 'shipping_details');
-- =============================================================================
