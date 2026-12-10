-- =============================================================================
-- SWAMY FOODS — Shiprocket Live Shipping Loss Prevention & Dimensions Migration
-- File: database/migrations/20261121_shiprocket_live_shipping_loss_prevention.sql
--
-- SAFE, ADDITIVE, IDEMPOTENT MIGRATION (non-destructive; preserves all orders,
-- products, customers, payment RPCs, and existing indexes).
--
-- What this migration does:
-- 1. Adds explicit `free_shipping_enabled` (DEFAULT false) to `sf_shipping_settings`
--    so automatic free shipping NEVER overrides real Shiprocket shipping charges
--    unless an authorized admin explicitly enables it.
-- 2. Disables silent rate-table fallback by default (`courier_fallback_to_rate_table`
--    DEFAULT false) so Shiprocket outages block payment cleanly with a retry prompt.
-- 3. Adds parcel dimension & volumetric weight settings (`default_package_length_cm`,
--    `default_package_breadth_cm`, `default_package_height_cm`, `volumetric_divisor`,
--    `require_dimensions_for_checkout`) to `sf_shipping_settings`.
-- 4. Adds optional per-product parcel dimensions (`sf_length_cm`, `sf_breadth_cm`,
--    `sf_height_cm`) to `products` for accurate volumetric weight calculations.
-- 5. Updates the `'default'` shipping settings row safely to turn OFF automatic
--    free shipping and silent rate-table fallback.
-- =============================================================================

BEGIN;

-- 1. Extend public.sf_shipping_settings with loss-prevention & volumetric settings
ALTER TABLE IF EXISTS public.sf_shipping_settings
  ADD COLUMN IF NOT EXISTS free_shipping_enabled BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS default_package_length_cm NUMERIC(8, 2) CHECK (
    default_package_length_cm IS NULL OR (default_package_length_cm > 0 AND default_package_length_cm <= 300)
  ),
  ADD COLUMN IF NOT EXISTS default_package_breadth_cm NUMERIC(8, 2) CHECK (
    default_package_breadth_cm IS NULL OR (default_package_breadth_cm > 0 AND default_package_breadth_cm <= 300)
  ),
  ADD COLUMN IF NOT EXISTS default_package_height_cm NUMERIC(8, 2) CHECK (
    default_package_height_cm IS NULL OR (default_package_height_cm > 0 AND default_package_height_cm <= 300)
  ),
  ADD COLUMN IF NOT EXISTS volumetric_divisor INTEGER NOT NULL DEFAULT 5000 CHECK (
    volumetric_divisor >= 1000 AND volumetric_divisor <= 10000
  ),
  ADD COLUMN IF NOT EXISTS require_dimensions_for_checkout BOOLEAN NOT NULL DEFAULT false;

-- 2. Ensure Shiprocket Live Only defaults on sf_shipping_settings
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'sf_shipping_settings'
      AND column_name = 'courier_fallback_to_rate_table'
  ) THEN
    ALTER TABLE public.sf_shipping_settings
      ALTER COLUMN courier_fallback_to_rate_table SET DEFAULT false;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'sf_shipping_settings'
      AND column_name = 'use_verified_courier_api'
  ) THEN
    ALTER TABLE public.sf_shipping_settings
      ALTER COLUMN use_verified_courier_api SET DEFAULT true;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'sf_shipping_settings'
      AND column_name = 'courier_provider'
  ) THEN
    ALTER TABLE public.sf_shipping_settings
      ALTER COLUMN courier_provider SET DEFAULT 'shiprocket';
  END IF;
END $$;

-- 3. Safely enforce Shiprocket LIVE API ONLY & disable automatic free shipping on 'default' row
--    without erasing pickup_pincode, packaging weights, zones, or slabs.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.tables
    WHERE table_schema = 'public'
      AND table_name = 'sf_shipping_settings'
  ) THEN
    UPDATE public.sf_shipping_settings
    SET
      use_verified_courier_api = true,
      courier_provider = 'shiprocket',
      free_shipping_enabled = false,
      free_shipping_threshold = NULL,
      updated_at = NOW()
    WHERE id = 'default';

    IF EXISTS (
      SELECT 1
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'sf_shipping_settings'
        AND column_name = 'courier_fallback_to_rate_table'
    ) THEN
      UPDATE public.sf_shipping_settings
      SET
        courier_fallback_to_rate_table = false,
        updated_at = NOW()
      WHERE id = 'default';
    END IF;
  END IF;
END $$;

-- 4. Remove public/anon read policies on internal shipping configuration tables (idempotent)
DROP POLICY IF EXISTS sf_shipping_settings_public_read ON public.sf_shipping_settings;
DROP POLICY IF EXISTS sf_shipping_zones_public_read ON public.sf_shipping_zones;
DROP POLICY IF EXISTS sf_shipping_slabs_public_read ON public.sf_shipping_rate_slabs;

-- 5. Add optional per-product parcel dimensions (cm) for volumetric weight support
ALTER TABLE IF EXISTS public.products
  ADD COLUMN IF NOT EXISTS sf_length_cm NUMERIC(8, 2) CHECK (
    sf_length_cm IS NULL OR (sf_length_cm > 0 AND sf_length_cm <= 300)
  ),
  ADD COLUMN IF NOT EXISTS sf_breadth_cm NUMERIC(8, 2) CHECK (
    sf_breadth_cm IS NULL OR (sf_breadth_cm > 0 AND sf_breadth_cm <= 300)
  ),
  ADD COLUMN IF NOT EXISTS sf_height_cm NUMERIC(8, 2) CHECK (
    sf_height_cm IS NULL OR (sf_height_cm > 0 AND sf_height_cm <= 300)
  );

-- 6. Finalize sf_record_paid_order_with_shipping with strict volumetric (ceil) & dimension validation
--    Preserves exact 23-parameter signature, service_role-only permissions, and all 3 legacy RPC overloads.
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
  p_coupon_code text default null,
  p_shipping_amount numeric default 0,
  p_product_weight_grams integer default 0,
  p_packaging_weight_grams integer default 0,
  p_total_weight_grams integer default 0,
  p_pickup_pincode text default null,
  p_destination_pincode text default null,
  p_shipping_zone text default null,
  p_shipping_details jsonb default null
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
  v_db_subtotal numeric := 0;
  v_db_discount numeric := 0;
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

  -- Load shipping settings and validate volumetric divisor strictly (no silent default on NULL/invalid)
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

    -- PASS 1: Lock and validate ALL aggregated products, weights, and dimensions BEFORE mutating stock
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

      v_db_subtotal := v_db_subtotal + (v_prod.price * v_agg.total_qty);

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

    -- Resolve dimensions (cm) and calculate volumetric weight (grams) using CEIL (no integer overflow)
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

    -- Reject under-reported chargeable weight or underpriced courier charge weight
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

    -- Independently recalculate and validate coupon discount from sf_coupons
    IF p_coupon_code IS NULL OR btrim(p_coupon_code) = '' THEN
      IF round(coalesce(p_discount_amount, 0)::numeric, 2) <> 0 THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Discount amount requires a valid coupon code.';
      END IF;
      v_db_discount := 0;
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
        v_db_discount := round(((v_db_subtotal * v_coupon.discount_value) / 100.0)::numeric, 2);
      ELSIF lower(coalesce(v_coupon.discount_type, '')) IN ('fixed', 'flat') THEN
        v_db_discount := least(v_db_subtotal, round(v_coupon.discount_value::numeric, 2));
      ELSE
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Unsupported coupon discount type.';
      END IF;

      IF v_coupon.max_discount IS NOT NULL THEN
        IF v_coupon.max_discount < 0 THEN
          RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Coupon maximum discount is invalid.';
        END IF;
        v_db_discount := least(v_db_discount, round(v_coupon.max_discount::numeric, 2));
      END IF;

      v_db_discount := round(least(v_db_subtotal, greatest(0::numeric, v_db_discount))::numeric, 2);

      IF v_db_subtotal - v_db_discount <= 0 THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Discounted order subtotal must be greater than zero.';
      END IF;

      IF abs(round(coalesce(p_discount_amount, 0)::numeric, 2) - v_db_discount) > 0.01 THEN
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

    -- PASS 2: All validations passed. Perform mutations atomically.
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
) FROM public, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.sf_record_paid_order_with_shipping(
  text, text, text, text, text, text, jsonb, numeric, text, text, text,
  uuid, numeric, numeric, text, numeric, integer, integer, integer,
  text, text, text, jsonb
) TO service_role;

COMMIT;
