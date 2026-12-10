-- =============================================================================
-- SWAMY FOODS — Complete E-Commerce Upgrade Migration
-- Migration: 20261123_ecommerce_coupons_offers_refunds_fulfillment.sql
--
-- Scope (100% additive & idempotent):
--   1. Extends public.sf_coupons for Advanced Coupon Campaigns including the
--      Welcome 5 kg Coupon: display_name = 'MADUGULA HALWA', code = 'MADUGULAHALWA'
--      (10% off, newly registered customers only, minimum 5,000 g eligible weight).
--   2. Adds public.sf_coupon_redemptions & public.sf_coupon_events.
--   3. Adds public.sf_offers for Admin Offer & Banner Management.
--   4. Adds public.sf_refunds for idempotent Razorpay Refund Management
--      (Scenario A auto-refund, Scenario B pre-dispatch cancel, Scenario C retry/partial).
--   5. Adds public.sf_shipments for Shiprocket Live Fulfillment & AWB Tracking.
--   6. Adds public.sf_order_events for full 17-status order audit timeline.
--   7. Adds public.sf_notification_events for honest email/alert logging.
--   8. Adds public.sf_store_settings for verified GST / FSSAI invoice settings
--      (website_domain = 'swamyfoods.co.in'; gstin defaults to NULL — never fabricated).
--   9. Adds SECURITY DEFINER RPC public.sf_cancel_order_and_restore_stock
--      for atomic pre-dispatch cancellation, stock restoration, and coupon release.
--
-- Preservation Guarantee:
--   - Does NOT drop or modify existing data, tables, or columns.
--   - Does NOT modify existing public.sf_record_paid_order_and_decrement_stock overloads.
--   - Does NOT modify public.addresses or historical orders.
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 1. Extend public.sf_coupons (additive columns) & seed MADUGULA HALWA welcome coupon
-- -----------------------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('public.sf_coupons') IS NOT NULL THEN
    ALTER TABLE public.sf_coupons
      ADD COLUMN IF NOT EXISTS display_name text,
      ADD COLUMN IF NOT EXISTS description text,
      ADD COLUMN IF NOT EXISTS campaign_type text NOT NULL DEFAULT 'general',
      ADD COLUMN IF NOT EXISTS max_uses_per_customer integer,
      ADD COLUMN IF NOT EXISTS min_eligible_weight_grams integer NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS new_customer_only boolean NOT NULL DEFAULT false,
      ADD COLUMN IF NOT EXISTS first_order_only boolean NOT NULL DEFAULT false,
      ADD COLUMN IF NOT EXISTS eligible_product_ids text[],
      ADD COLUMN IF NOT EXISTS eligible_category_slugs text[],
      ADD COLUMN IF NOT EXISTS eligible_user_ids uuid[],
      ADD COLUMN IF NOT EXISTS auto_display boolean NOT NULL DEFAULT true,
      ADD COLUMN IF NOT EXISTS stackable_with_offers boolean NOT NULL DEFAULT false,
      ADD COLUMN IF NOT EXISTS view_count integer NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS apply_count integer NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS archived_at timestamptz;

    REVOKE ALL ON TABLE public.sf_coupons FROM PUBLIC, anon, authenticated;
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sf_coupons TO service_role;
    ALTER TABLE public.sf_coupons ENABLE ROW LEVEL SECURITY;

    -- Idempotent seed for the special welcome coupon:
    -- Customer-facing display name: MADUGULA HALWA
    -- Normalized internal code: MADUGULAHALWA
    INSERT INTO public.sf_coupons (
      code,
      display_name,
      description,
      campaign_type,
      discount_type,
      discount_value,
      min_order_amount,
      min_eligible_weight_grams,
      new_customer_only,
      first_order_only,
      max_uses_per_customer,
      auto_display,
      stackable_with_offers,
      is_active
    )
    VALUES (
      'MADUGULAHALWA',
      'MADUGULA HALWA',
      'Special 10% OFF welcome coupon for newly registered customers ordering 5 kg or more of eligible Madugula Halwa packs.',
      '5kg_special',
      'percentage',
      10,
      0,
      5000,
      true,
      true,
      1,
      true,
      false,
      true
    )
    ON CONFLICT (code) DO NOTHING;
  END IF;
END
$$;

-- -----------------------------------------------------------------------------
-- 2. Coupon Redemptions & Coupon Analytics Events
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.sf_coupon_redemptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  coupon_id uuid,
  coupon_code text NOT NULL,
  user_id uuid,
  order_id text,
  discount_amount numeric(12,2) NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'redeemed' CHECK (status IN ('redeemed', 'released')),
  created_at timestamptz NOT NULL DEFAULT now(),
  released_at timestamptz
);

CREATE INDEX IF NOT EXISTS sf_coupon_redemptions_code_user_idx
  ON public.sf_coupon_redemptions (coupon_code, user_id, status);
CREATE INDEX IF NOT EXISTS sf_coupon_redemptions_order_idx
  ON public.sf_coupon_redemptions (order_id);

CREATE TABLE IF NOT EXISTS public.sf_coupon_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  coupon_id uuid,
  coupon_code text NOT NULL,
  user_id uuid,
  event_type text NOT NULL CHECK (event_type IN ('viewed', 'applied', 'redeemed')),
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS sf_coupon_events_code_type_idx
  ON public.sf_coupon_events (coupon_code, event_type, created_at DESC);

-- -----------------------------------------------------------------------------
-- 3. Offers & Promotional Banners (Admin controlled)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.sf_offers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL,
  subtitle text,
  banner_message text,
  cta_label text,
  cta_href text DEFAULT '/shop',
  scope text NOT NULL DEFAULT 'storewide'
    CHECK (scope IN ('storewide', 'category', 'product', 'banner_only')),
  discount_type text NOT NULL DEFAULT 'none'
    CHECK (discount_type IN ('percentage', 'fixed', 'none')),
  discount_value numeric(12,2) NOT NULL DEFAULT 0,
  max_discount numeric(12,2),
  min_order_amount numeric(12,2) NOT NULL DEFAULT 0,
  min_weight_grams integer NOT NULL DEFAULT 0,
  eligible_category_slugs text[],
  eligible_product_ids text[],
  priority integer NOT NULL DEFAULT 100,
  stackable_with_coupons boolean NOT NULL DEFAULT false,
  show_homepage_banner boolean NOT NULL DEFAULT false,
  show_checkout_banner boolean NOT NULL DEFAULT false,
  starts_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz,
  is_active boolean NOT NULL DEFAULT true,
  usage_limit integer,
  usage_count integer NOT NULL DEFAULT 0,
  impressions_count integer NOT NULL DEFAULT 0,
  redemptions_count integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS sf_offers_active_priority_idx
  ON public.sf_offers (is_active, priority ASC, created_at DESC);

-- -----------------------------------------------------------------------------
-- 4. Idempotent Razorpay Refunds Ledger
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.sf_refunds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key text NOT NULL UNIQUE,
  order_id text,
  user_id uuid,
  razorpay_order_id text,
  razorpay_payment_id text NOT NULL,
  razorpay_refund_id text,
  scenario text NOT NULL
    CHECK (scenario IN (
      'payment_captured_order_failed',
      'customer_pre_dispatch_cancel',
      'admin_manual_full',
      'admin_manual_partial'
    )),
  reason text NOT NULL,
  amount_rupees numeric(12,2) NOT NULL CHECK (amount_rupees > 0),
  amount_paise integer NOT NULL CHECK (amount_paise > 0),
  captured_amount_paise integer NOT NULL DEFAULT 0,
  is_partial boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'initiated', 'processed', 'failed')),
  speed_requested text DEFAULT 'normal',
  speed_processed text,
  error_message text,
  retry_count integer NOT NULL DEFAULT 0,
  initiated_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz
);

CREATE INDEX IF NOT EXISTS sf_refunds_payment_id_idx
  ON public.sf_refunds (razorpay_payment_id);
CREATE INDEX IF NOT EXISTS sf_refunds_order_id_idx
  ON public.sf_refunds (order_id);
CREATE INDEX IF NOT EXISTS sf_refunds_razorpay_refund_id_idx
  ON public.sf_refunds (razorpay_refund_id);
CREATE INDEX IF NOT EXISTS sf_refunds_status_idx
  ON public.sf_refunds (status, created_at DESC);

-- -----------------------------------------------------------------------------
-- 5. Shiprocket Live Shipments & AWB Tracking
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.sf_shipments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id text NOT NULL UNIQUE,
  provider text NOT NULL DEFAULT 'shiprocket',
  shiprocket_order_id text,
  shiprocket_shipment_id text,
  awb_code text,
  courier_name text,
  courier_company_id integer,
  status text NOT NULL DEFAULT 'created',
  current_tracking_status text,
  tracking_url text,
  pickup_scheduled_at timestamptz,
  pickup_token_number text,
  last_tracked_at timestamptz,
  raw_create_response jsonb,
  tracking_payload jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS sf_shipments_awb_idx
  ON public.sf_shipments (awb_code);
CREATE INDEX IF NOT EXISTS sf_shipments_status_idx
  ON public.sf_shipments (status, updated_at DESC);

-- -----------------------------------------------------------------------------
-- 6. Order Lifecycle Audit Events
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.sf_order_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id text NOT NULL,
  event_type text NOT NULL,
  actor_id uuid,
  actor_role text NOT NULL DEFAULT 'system',
  message text NOT NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS sf_order_events_order_created_idx
  ON public.sf_order_events (order_id, created_at DESC);

-- -----------------------------------------------------------------------------
-- 7. Honest Notification Dispatch Log
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.sf_notification_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_type text NOT NULL,
  order_id text,
  user_id uuid,
  channel text NOT NULL,
  recipient text,
  subject text,
  status text NOT NULL,
  provider text,
  provider_message_id text,
  error_message text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS sf_notification_events_created_idx
  ON public.sf_notification_events (created_at DESC);
CREATE INDEX IF NOT EXISTS sf_notification_events_order_idx
  ON public.sf_notification_events (order_id);

-- -----------------------------------------------------------------------------
-- 8. Store & Verified GST Invoice Settings (never fabricates GSTIN)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.sf_store_settings (
  id text PRIMARY KEY DEFAULT 'default',
  business_name text NOT NULL DEFAULT 'SWAMY FOODS — Madugula Halwa',
  legal_entity_name text,
  gstin text,
  fssai_license text,
  support_email text NOT NULL DEFAULT 'support@swamyfoods.co.in',
  support_phone text NOT NULL DEFAULT '+91 83282 84650',
  business_address text NOT NULL DEFAULT 'Madugula, Anakapalli District',
  city text NOT NULL DEFAULT 'Madugula',
  state text NOT NULL DEFAULT 'Andhra Pradesh',
  pincode text NOT NULL DEFAULT '531027',
  website_domain text NOT NULL DEFAULT 'swamyfoods.co.in',
  invoice_footer_note text DEFAULT 'Thank you for ordering authentic Madugula Halwa from Swamy Foods.',
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.sf_store_settings (
  id,
  business_name,
  gstin,
  support_email,
  support_phone,
  business_address,
  city,
  state,
  pincode,
  website_domain
)
VALUES (
  'default',
  'SWAMY FOODS — Madugula Halwa',
  NULL,
  'support@swamyfoods.co.in',
  '+91 83282 84650',
  'Madugula, Anakapalli District',
  'Madugula',
  'Andhra Pradesh',
  '531027',
  'swamyfoods.co.in'
)
ON CONFLICT (id) DO NOTHING;

-- -----------------------------------------------------------------------------
-- 9. Strict RLS + Service-Role Isolation on ALL New Tables
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  v_table text;
BEGIN
  FOREACH v_table IN ARRAY ARRAY[
    'sf_coupon_redemptions',
    'sf_coupon_events',
    'sf_offers',
    'sf_refunds',
    'sf_shipments',
    'sf_order_events',
    'sf_notification_events',
    'sf_store_settings'
  ]
  LOOP
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon, authenticated', v_table);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO service_role', v_table);
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', v_table);
  END LOOP;
END
$$;

-- -----------------------------------------------------------------------------
-- 10. Atomic Pre-Dispatch Order Cancellation + Stock Restore + Coupon Release RPC
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.sf_cancel_order_and_restore_stock(
  p_order_id text,
  p_user_id uuid,
  p_reason text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_order record;
  v_status text;
  v_shipment_status text;
  v_item jsonb;
  v_prod_id text;
  v_qty integer;
  v_restored_items integer := 0;
  v_released_coupons integer := 0;
  v_redemption record;
BEGIN
  IF p_order_id IS NULL OR btrim(p_order_id) = '' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Order ID is required.');
  END IF;

  -- Lock order row to prevent race conditions with concurrent admin dispatch or duplicate cancel clicks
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

  v_status := lower(replace(btrim(coalesce(v_order.order_status, '')), ' ', '_'));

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
      'error', format('Order in "%s" state can no longer be cancelled by customer.', coalesce(v_order.order_status, 'unknown'))
    );
  END IF;

  -- Ensure shipment has not been dispatched
  IF to_regclass('public.sf_shipments') IS NOT NULL THEN
    SELECT lower(coalesce(status, ''))
    INTO v_shipment_status
    FROM public.sf_shipments
    WHERE order_id = p_order_id
    LIMIT 1;

    IF v_shipment_status IN ('shipped', 'in_transit', 'out_for_delivery', 'delivered', 'picked_up') THEN
      RETURN jsonb_build_object(
        'success', false,
        'error', 'This shipment has already been handed over to the courier and cannot be cancelled.'
      );
    END IF;
  END IF;

  -- Mark order cancelled
  UPDATE public.orders
  SET order_status = 'cancelled'
  WHERE id::text = p_order_id;

  -- Atomically restore product stock for each ordered line item
  IF v_order.items IS NOT NULL AND jsonb_typeof(v_order.items::jsonb) = 'array' THEN
    FOR v_item IN SELECT * FROM jsonb_array_elements(v_order.items::jsonb)
    LOOP
      v_prod_id := btrim(coalesce(v_item->>'id', ''));
      v_qty := greatest(0, floor(coalesce((v_item->>'quantity')::numeric, 0))::integer);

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

  -- Release coupon redemptions tied to this cancelled order so usage counts stay accurate
  IF to_regclass('public.sf_coupon_redemptions') IS NOT NULL THEN
    FOR v_redemption IN
      UPDATE public.sf_coupon_redemptions
      SET status = 'released',
          released_at = now()
      WHERE order_id = p_order_id
        AND status = 'redeemed'
      RETURNING coupon_id, coupon_code
    LOOP
      v_released_coupons := v_released_coupons + 1;
      IF to_regclass('public.sf_coupons') IS NOT NULL THEN
        UPDATE public.sf_coupons
        SET usage_count = greatest(0, coalesce(usage_count, 0) - 1)
        WHERE (v_redemption.coupon_id IS NOT NULL AND id = v_redemption.coupon_id)
           OR (v_redemption.coupon_id IS NULL AND upper(code) = upper(v_redemption.coupon_code));
      END IF;
    END LOOP;
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'order_id', p_order_id,
    'restored_items', v_restored_items,
    'released_coupons', v_released_coupons,
    'reason', coalesce(p_reason, 'Cancelled before dispatch')
  );
END;
$$;

REVOKE ALL ON FUNCTION public.sf_cancel_order_and_restore_stock(text, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sf_cancel_order_and_restore_stock(text, uuid, text) TO service_role;

COMMIT;
