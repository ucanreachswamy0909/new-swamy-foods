-- =============================================================================
-- SWAMY FOODS — Complete 46 Feature Switches Installation, Grants, RLS &
-- Audit Ledger State Synchronization
--
-- Migration: 20261130_feature_controls_complete_46_sync.sql
-- Safety Rules:
--   * Strictly additive & idempotent (safe to run even if 20261125 / 20261126
--     were already partially or fully applied)
--   * Zero destructive DDL (no table removal or truncation)
--   * Replays any latest `feature_control_updated` entries from `sf_audit_events`
--     into `public.sf_feature_controls` so ZERO switch changes are lost
--   * Explicitly grants `service_role` and reloads PostgREST schema cache
-- =============================================================================

BEGIN;

-- 1. Ensure `public.sf_feature_controls` exists with all required columns
CREATE TABLE IF NOT EXISTS public.sf_feature_controls (
  control_key TEXT PRIMARY KEY,
  category TEXT NOT NULL CHECK (
    category IN ('marketplace', 'storefront', 'payments_refunds', 'shipping', 'notifications')
  ),
  label TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  is_enabled BOOLEAN NOT NULL DEFAULT true,
  config_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_by UUID NULL,
  updated_by_email TEXT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.sf_feature_controls
  ADD COLUMN IF NOT EXISTS config_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS updated_by UUID NULL,
  ADD COLUMN IF NOT EXISTS updated_by_email TEXT NULL,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

CREATE INDEX IF NOT EXISTS idx_sf_feature_controls_category
  ON public.sf_feature_controls (category, control_key);

ALTER TABLE public.sf_feature_controls ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'sf_feature_controls'
      AND policyname = 'sf_feature_controls_admin_all'
  ) THEN
    CREATE POLICY sf_feature_controls_admin_all
      ON public.sf_feature_controls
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
  END IF;
END $$;

REVOKE ALL ON TABLE public.sf_feature_controls FROM anon;
GRANT SELECT, INSERT, UPDATE ON TABLE public.sf_feature_controls TO authenticated;
GRANT ALL ON TABLE public.sf_feature_controls TO service_role;

-- 2. Idempotently seed ALL 46 centralized Admin ON/OFF feature switches
INSERT INTO public.sf_feature_controls (control_key, category, label, description, is_enabled)
VALUES
  -- Marketplace (13)
  ('marketplace_enabled', 'marketplace', 'Multi-Vendor Marketplace Mode', 'Master switch for the Business Partner marketplace across registration, login, submissions, and sales.', true),
  ('partner_registration_enabled', 'marketplace', 'Partner Registration', 'Allow new food makers & businesses to submit partner onboarding applications with KYC documents.', true),
  ('partner_login_enabled', 'marketplace', 'Partner Dashboard Login', 'Allow approved Business Partners to access the Partner Portal.', true),
  ('partner_product_submission_enabled', 'marketplace', 'Partner Product Submission', 'Allow approved partners to submit products for Admin review.', true),
  ('partner_product_approval_required', 'marketplace', 'Partner Product Approval Gate', 'Require explicit Admin approval before newly submitted partner products become publicly visible.', true),
  ('partner_product_sales_enabled', 'marketplace', 'Partner Product Sales', 'Allow approved partner products in LIVE categories to be purchased by customers.', false),
  ('multi_seller_cart_enabled', 'marketplace', 'Multiple Seller Cart Checkout', 'Allow customers to checkout items from multiple Business Partners in one order with isolated seller suborders.', true),
  ('bulk_quantity_buying_enabled', 'marketplace', 'Bulk Quantity Buying', 'Allow customers to order bulk quantities directly from SWAMY FOODS and approved Business Partners.', true),
  ('bulk_price_slabs_enabled', 'marketplace', 'Bulk Price Slabs & Quantity Discounts', 'Apply server-verified bulk quantity slab pricing when configured on products.', true),
  ('platform_commission_enabled', 'marketplace', 'Platform Commission Calculation', 'Compute and record platform commission on Business Partner orders according to configured rates.', true),
  ('partner_auto_approval_enabled', 'marketplace', 'Partner Auto-Approval', 'Recommended OFF. Keep manual Admin review required for new partner applications.', false),
  ('partner_settlements_enabled', 'marketplace', 'Partner Settlements Ledger', 'Enable Admin commission & settlement ledger tracking (manual Admin release only).', true),
  ('partner_notifications_enabled', 'marketplace', 'Partner Notifications', 'Send operational notifications to partners on KYC status, product approvals, and orders.', true),

  -- Storefront & Customer (10)
  ('customer_registration_enabled', 'storefront', 'Customer Registration', 'Allow new customers (household and bulk buyers) to create accounts.', true),
  ('new_orders_enabled', 'storefront', 'Accept New Customer Orders', 'Master switch for customer checkout and new order placement.', true),
  ('gift_boxes_enabled', 'storefront', 'Gift Boxes Showcase', 'Display Madugula Halwa festive gift boxes on storefront.', true),
  ('custom_gift_boxes_enabled', 'storefront', 'Build Your Own Gift Box', 'Enable custom gift box builder and authoritative server-side verification.', true),
  ('reviews_enabled', 'storefront', 'Customer Reviews', 'Display verified reviews and allow new customer reviews.', true),
  ('video_reviews_enabled', 'storefront', 'Customer Video Reviews', 'Display Admin-approved customer video reviews on the homepage.', true),
  ('offers_enabled', 'storefront', 'Special Offers & Festival Banners', 'Apply and display active promotional offers configured by Admin.', true),
  ('coupons_enabled', 'storefront', 'Coupons & Promo Codes', 'Allow customers to validate and apply active coupons (e.g. MADUGULAHALWA) at checkout.', true),
  ('referral_program_enabled', 'storefront', 'Referral Programmes', 'Enable customer referral codes and reward tracking when configured by Admin.', false),
  ('newsletter_enabled', 'storefront', 'Newsletter Subscription', 'Allow visitors to subscribe for fresh Madugula Halwa batch updates & festival offers.', true),

  -- Payments & Refunds (6)
  ('razorpay_enabled', 'payments_refunds', 'Razorpay Online Payments', 'Accept prepaid customer payments via LIVE Razorpay Checkout.', true),
  ('cod_enabled', 'payments_refunds', 'Cash on Delivery (COD)', 'Allow Cash on Delivery payment option when also enabled in shipping settings.', false),
  ('refund_automation_enabled', 'payments_refunds', 'Automated Refund Initiation', 'Automatically initiate Razorpay refunds for eligible pre-dispatch cancellations & failed saves.', true),
  ('customer_cancellation_enabled', 'payments_refunds', 'Customer Pre-Dispatch Cancellation', 'Allow signed-in customers to cancel paid orders before dispatch.', true),
  ('partial_refunds_enabled', 'payments_refunds', 'Admin Partial Refunds', 'Allow Admin to issue verified partial refunds via Razorpay.', true),
  ('refund_auto_retry_enabled', 'payments_refunds', 'Failed Refund Retry Tool', 'Allow Admin to retry failed Razorpay refunds safely using the original idempotency key.', true),

  -- Shipping (5)
  ('shipping_module_enabled', 'shipping', 'Shipping & PIN Code Quotes', 'Enable live shipping calculation and PIN code serviceability verification.', true),
  ('shiprocket_enabled', 'shipping', 'Shiprocket Live Courier API', 'Fetch real-time courier rates and shipment dispatch workflows from Shiprocket.', true),
  ('gift_packaging_enabled', 'shipping', 'Gift Packaging Option', 'Allow customers to choose festive gift box packaging at checkout.', true),
  ('free_shipping_campaigns_enabled', 'shipping', 'Free Shipping Campaigns', 'Keep OFF by default for production loss prevention unless an explicit campaign is active.', false),
  ('shipping_fallback_enabled', 'shipping', 'Shipping Rate Fallback', 'Keep OFF in production so checkout uses verified live courier pricing only.', false),

  -- Notifications (12)
  ('notifications_email_enabled', 'notifications', 'Email Notifications Channel', 'Dispatch transactional emails when RESEND_API_KEY and NOTIFICATION_FROM_EMAIL are configured.', true),
  ('notifications_sms_enabled', 'notifications', 'SMS Notifications Channel', 'Enable SMS channel when an SMS provider is configured.', false),
  ('notifications_whatsapp_enabled', 'notifications', 'WhatsApp Notifications Channel', 'Enable WhatsApp channel when a WhatsApp provider is configured.', false),
  ('notify_order_confirmation', 'notifications', 'Order Confirmation Alerts', 'Send notification when a paid order is confirmed.', true),
  ('notify_payment_confirmation', 'notifications', 'Payment Confirmation Alerts', 'Send notification on verified payment capture.', true),
  ('notify_payment_failure', 'notifications', 'Payment / Order Save Failure Alerts', 'Alert Admin immediately when a payment succeeds but order save fails.', true),
  ('notify_cancellation', 'notifications', 'Order Cancellation Alerts', 'Send notification when an order is cancelled.', true),
  ('notify_refund_updates', 'notifications', 'Refund Status Alerts', 'Send notification on refund initiation, processing, or failure.', true),
  ('notify_shipment_updates', 'notifications', 'Shipment & Tracking Alerts', 'Send notification when an order is shipped or updated.', true),
  ('notify_awb_generation', 'notifications', 'AWB Generation Alerts', 'Send notification when a courier AWB is assigned.', true),
  ('notify_out_for_delivery', 'notifications', 'Out for Delivery Alerts', 'Send notification when shipment is out for delivery.', true),
  ('notify_delivery_confirmation', 'notifications', 'Delivery Confirmation Alerts', 'Send notification when an order is delivered.', true)
ON CONFLICT (control_key) DO NOTHING;

-- 3. Synchronize any switch changes previously recorded in `sf_audit_events` (audit_ledger fallback)
--    so ZERO Admin toggle decisions are lost when promoting to the dedicated table.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'sf_audit_events'
  ) THEN
    UPDATE public.sf_feature_controls fc
    SET
      is_enabled = (latest.details->>'new_value')::boolean,
      updated_by = latest.user_id,
      updated_by_email = COALESCE(latest.details->>'actor_email', fc.updated_by_email),
      updated_at = COALESCE(latest.created_at, NOW())
    FROM (
      SELECT DISTINCT ON (COALESCE(details->>'control_key', details->>'entity_id'))
        COALESCE(details->>'control_key', details->>'entity_id') AS k,
        user_id,
        details,
        created_at
      FROM public.sf_audit_events
      WHERE event_type = 'feature_control_updated'
        AND jsonb_typeof(details->'new_value') = 'boolean'
      ORDER BY COALESCE(details->>'control_key', details->>'entity_id'), created_at DESC
    ) AS latest
    WHERE fc.control_key = latest.k
      AND latest.created_at > fc.updated_at;
  END IF;
END $$;

COMMIT;

-- 4. Force PostgREST schema cache reload so `/rest/v1/sf_feature_controls` is immediately visible
NOTIFY pgrst, 'reload schema';
