-- =============================================================================
-- SWAMY FOODS — Admin Control Center, India Food Heritage (15 Categories) &
-- Multi-Vendor Business Partner Marketplace Foundation
--
-- Migration: 20261125_admin_control_center_marketplace_heritage.sql
-- Safety Rules:
--   * Strictly additive & idempotent (IF NOT EXISTS / ADD COLUMN IF NOT EXISTS)
--   * Zero destructive DDL (no DROP TABLE, no DROP COLUMN, no TRUNCATE)
--   * Strict RLS enabled on all new tables; least-privilege grants
--   * Preserves all existing Madugula Halwa products, orders, payments & users
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. CENTRALIZED ADMIN ON/OFF FEATURE CONTROLS (`sf_feature_controls`)
-- -----------------------------------------------------------------------------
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

-- Idempotently seed all centralized Admin ON/OFF switches.
-- Defaults preserve the existing live Madugula Halwa store while keeping
-- Marketplace partner sales & COD safely OFF until Admin explicitly enables them.
INSERT INTO public.sf_feature_controls (control_key, category, label, description, is_enabled)
VALUES
  -- Marketplace Controls
  ('marketplace_enabled', 'marketplace', 'Multi-Vendor Marketplace Mode', 'Master switch for the Business Partner marketplace across registration, login, submissions, and sales.', true),
  ('partner_registration_enabled', 'marketplace', 'Partner Registration', 'Allow new food makers & businesses to submit partner onboarding applications.', true),
  ('partner_login_enabled', 'marketplace', 'Partner Dashboard Login', 'Allow approved Business Partners to access the Partner Portal.', true),
  ('partner_product_submission_enabled', 'marketplace', 'Partner Product Submission', 'Allow approved partners to submit products for Admin review.', true),
  ('partner_product_sales_enabled', 'marketplace', 'Partner Product Sales', 'Allow approved partner products in LIVE categories to be purchased by customers.', false),
  ('partner_auto_approval_enabled', 'marketplace', 'Partner Auto-Approval', 'Always recommended OFF. Keep manual Admin approval required for partner accounts.', false),
  ('partner_settlements_enabled', 'marketplace', 'Partner Settlements Ledger', 'Enable Admin commission & settlement tracking for partner sales (manual Admin release only).', true),
  ('partner_notifications_enabled', 'marketplace', 'Partner Notifications', 'Send operational updates to partners on product approvals and orders.', true),

  -- Storefront & Customer Controls
  ('customer_registration_enabled', 'storefront', 'Customer Registration', 'Allow new retail customers to create accounts.', true),
  ('new_orders_enabled', 'storefront', 'Accept New Customer Orders', 'Master switch for customer checkout and new order placement.', true),
  ('gift_boxes_enabled', 'storefront', 'Gift Boxes Showcase', 'Display Madugula Halwa festive gift boxes on storefront.', true),
  ('custom_gift_boxes_enabled', 'storefront', 'Build Your Own Gift Box', 'Enable custom gift box builder and server-side verification.', true),
  ('reviews_enabled', 'storefront', 'Customer Reviews', 'Show verified customer reviews and allow review submissions.', true),
  ('video_reviews_enabled', 'storefront', 'Customer Video Reviews', 'Show Admin-approved customer video reviews on the homepage.', true),
  ('offers_enabled', 'storefront', 'Special Offers & Festival Banners', 'Apply and display active promotional offers configured by Admin.', true),
  ('coupons_enabled', 'storefront', 'Coupons & Promo Codes', 'Allow customers to validate and apply active coupon codes at checkout.', true),
  ('newsletter_enabled', 'storefront', 'Newsletter Subscription', 'Allow visitors to subscribe to fresh batch & festival offer alerts.', true),

  -- Payment & Refund Controls
  ('razorpay_enabled', 'payments_refunds', 'Razorpay Online Payments', 'Accept prepaid orders via LIVE Razorpay Checkout.', true),
  ('cod_enabled', 'payments_refunds', 'Cash on Delivery (COD)', 'Allow Cash on Delivery payment option when supported by shipping config.', false),
  ('refund_automation_enabled', 'payments_refunds', 'Automated Refund Initiation', 'Automatically initiate Razorpay refunds for eligible pre-dispatch cancellations & failed saves.', true),
  ('customer_cancellation_enabled', 'payments_refunds', 'Customer Pre-Dispatch Cancellation', 'Allow signed-in customers to cancel paid orders before dispatch.', true),
  ('partial_refunds_enabled', 'payments_refunds', 'Admin Partial Refunds', 'Allow Admin to issue verified partial refunds via Razorpay.', true),
  ('refund_auto_retry_enabled', 'payments_refunds', 'Failed Refund Retry Tool', 'Allow Admin to safely retry failed Razorpay refunds with the original idempotency key.', true),

  -- Shipping Controls
  ('shipping_module_enabled', 'shipping', 'Shipping & PIN Code Quotes', 'Enable live shipping rate calculation and PIN code serviceability checks.', true),
  ('shiprocket_enabled', 'shipping', 'Shiprocket Live Courier API', 'Fetch real-time courier rates and shipment workflows from Shiprocket.', true),
  ('gift_packaging_enabled', 'shipping', 'Gift Packaging Option', 'Allow customers to select festive gift packaging at checkout.', true),
  ('free_shipping_campaigns_enabled', 'shipping', 'Free Shipping Campaigns', 'Allow Admin-configured free shipping promotions (OFF by default for loss prevention).', false),
  ('shipping_fallback_enabled', 'shipping', 'Shipping Rate Fallback', 'Keep OFF in production so checkout uses verified live courier quotes only.', false),

  -- Notification Channel & Event Controls
  ('notifications_email_enabled', 'notifications', 'Email Notifications Channel', 'Dispatch transactional emails when RESEND_API_KEY and NOTIFICATION_FROM_EMAIL are configured.', true),
  ('notifications_sms_enabled', 'notifications', 'SMS Notifications Channel', 'Enable SMS notifications when an SMS provider is configured.', false),
  ('notifications_whatsapp_enabled', 'notifications', 'WhatsApp Notifications Channel', 'Enable WhatsApp notifications when a WhatsApp provider is configured.', false),
  ('notify_order_confirmation', 'notifications', 'Order Confirmation Alerts', 'Notify customer when a paid order is confirmed.', true),
  ('notify_payment_confirmation', 'notifications', 'Payment Confirmation Alerts', 'Notify on verified payment capture.', true),
  ('notify_payment_failure', 'notifications', 'Payment / Order Save Failure Alerts', 'Alert Admin immediately if payment succeeds but order save fails.', true),
  ('notify_cancellation', 'notifications', 'Order Cancellation Alerts', 'Notify customer and Admin when an order is cancelled.', true),
  ('notify_refund_updates', 'notifications', 'Refund Status Alerts', 'Notify customer on refund initiation, completion, or failure.', true),
  ('notify_shipment_updates', 'notifications', 'Shipment & Tracking Alerts', 'Notify customer when an order is shipped or tracking updates.', true),
  ('notify_awb_generation', 'notifications', 'AWB Generation Alerts', 'Notify customer when courier AWB is generated.', true),
  ('notify_out_for_delivery', 'notifications', 'Out for Delivery Alerts', 'Notify customer when shipment is out for delivery.', true),
  ('notify_delivery_confirmation', 'notifications', 'Delivery Confirmation Alerts', 'Notify customer when shipment is marked delivered.', true)
ON CONFLICT (control_key) DO NOTHING;

-- -----------------------------------------------------------------------------
-- 2. CATEGORIES EXTENSION — 15 INDIA FOOD HERITAGE CATEGORIES (LIVE / COMING SOON / HIDDEN)
-- -----------------------------------------------------------------------------
ALTER TABLE public.categories
  ADD COLUMN IF NOT EXISTS launch_status TEXT NOT NULL DEFAULT 'coming_soon',
  ADD COLUMN IF NOT EXISTS allow_partner_submissions BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS allow_customer_purchases BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS launch_date DATE NULL,
  ADD COLUMN IF NOT EXISTS commission_rate_pct NUMERIC(5,2) NULL,
  ADD COLUMN IF NOT EXISTS is_heritage_category BOOLEAN NOT NULL DEFAULT true;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'categories_launch_status_check'
  ) THEN
    ALTER TABLE public.categories
      ADD CONSTRAINT categories_launch_status_check
      CHECK (launch_status IN ('live', 'coming_soon', 'hidden'));
  END IF;
END $$;

-- Preserve all existing live published categories (such as existing Madugula Halwa subcategories)
UPDATE public.categories
SET launch_status = 'live',
    allow_customer_purchases = true
WHERE is_published = true
  AND is_active = true
  AND launch_status = 'coming_soon';

-- Idempotently seed all 15 India Food Heritage categories
-- Madugula Halwa = LIVE; remaining 14 = COMING SOON (visible, non-purchasable until Admin launches them)
INSERT INTO public.categories (
  name,
  slug,
  description,
  image_url,
  is_published,
  is_active,
  show_on_homepage,
  is_featured,
  display_order,
  seller_access_mode,
  launch_status,
  allow_partner_submissions,
  allow_customer_purchases,
  is_heritage_category
)
VALUES
  ('Madugula Halwa', 'madugula-halwa', 'Authentic slow-simmered wheat-milk halwa from Madugula, Andhra Pradesh, crafted in pure desi ghee and roasted dry fruits.', '/madugula-halwa-original.png', true, true, true, true, 1, 'selected', 'live', false, true, true),
  ('Indian Traditional Sweets', 'indian-traditional-sweets', 'Regional heirloom mithai prepared using authentic temple-town and family recipes across India.', '/images/heritage/indian-traditional-sweets.webp', false, true, true, false, 2, 'selected', 'coming_soon', false, false, true),
  ('Snacks & Savouries', 'snacks-and-savouries', 'Crisp traditional Andhra and South Indian festive savouries crafted in small batches.', '/images/heritage/snacks-and-savouries.webp', false, true, true, false, 3, 'selected', 'coming_soon', false, false, true),
  ('Premium Dry Fruits', 'premium-dry-fruits', 'Hand-selected whole cashews, almonds, pistachios, and farm-graded dry fruits.', '/images/heritage/premium-dry-fruits.webp', false, true, true, false, 4, 'selected', 'coming_soon', false, false, true),
  ('Rare Village Pulses', 'rare-village-pulses', 'Unpolished heirloom lentils and native village pulses sourced directly from rural farmers.', '/images/heritage/rare-village-pulses.webp', false, true, true, false, 5, 'selected', 'coming_soon', false, false, true),
  ('Andhra Pickles', 'andhra-pickles', 'Sun-cured Avakaya, Gongura, and traditional coastal Andhra pachadis prepared with cold-pressed oil.', '/images/heritage/andhra-pickles.webp', false, true, true, false, 6, 'selected', 'coming_soon', false, false, true),
  ('Indian Regional Pickles', 'indian-regional-pickles', 'Authentic regional pickles celebrating time-honoured preservation craft across Indian states.', '/images/heritage/indian-regional-pickles.webp', false, true, true, false, 7, 'selected', 'coming_soon', false, false, true),
  ('Spices & Masalas', 'spices-and-masalas', 'Single-origin whole spices and stone-ground traditional masala blends with rich aroma.', '/images/heritage/spices-and-masalas.webp', false, true, true, false, 8, 'selected', 'coming_soon', false, false, true),
  ('Millets & Traditional Grains', 'millets-and-traditional-grains', 'Nutritious native Indian millets and ancient heritage grains cleaned and packed naturally.', '/images/heritage/millets-and-traditional-grains.webp', false, true, true, false, 9, 'selected', 'coming_soon', false, false, true),
  ('Forest & Tribal Foods', 'forest-and-tribal-foods', 'Wild forest honey, Araku and Eastern Ghats tribal produce harvested sustainably.', '/images/heritage/forest-and-tribal-foods.webp', false, true, true, false, 10, 'selected', 'coming_soon', false, false, true),
  ('Traditional Rice', 'traditional-rice', 'Heritage aromatic and unpolished traditional Indian rice varieties grown by smallholder farms.', '/images/heritage/traditional-rice.webp', false, true, true, false, 11, 'selected', 'coming_soon', false, false, true),
  ('Papad & Vadiyalu', 'papad-and-vadiyalu', 'Sun-dried homemade appadams, minapa vadiyalu, and traditional Andhra fryums.', '/images/heritage/papad-and-vadiyalu.webp', false, true, true, false, 12, 'selected', 'coming_soon', false, false, true),
  ('Traditional Podi', 'traditional-podi', 'Roasted karivepaku, kandhi, and kobbari spice podis meant to pair with hot steamed rice and ghee.', '/images/heritage/traditional-podi.webp', false, true, true, false, 13, 'selected', 'coming_soon', false, false, true),
  ('Organic & Natural Foods', 'organic-and-natural-foods', 'Pure palm jaggery, organic bellam, cold-pressed oils, and chemical-free pantry staples.', '/images/heritage/organic-and-natural-foods.webp', false, true, true, false, 14, 'selected', 'coming_soon', false, false, true),
  ('Festival Gift Hampers', 'festival-gift-hampers', 'Curated heritage gift boxes for Diwali, Sankranti, weddings, and corporate gifting.', '/images/heritage/festival-gift-hampers.webp', false, true, true, false, 15, 'selected', 'coming_soon', false, false, true)
ON CONFLICT (slug) DO NOTHING;

-- -----------------------------------------------------------------------------
-- 3. PRODUCTS EXTENSION — PARTNER APPROVAL WORKFLOW & COMMISSION METADATA
-- -----------------------------------------------------------------------------
ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS approval_status TEXT NOT NULL DEFAULT 'approved',
  ADD COLUMN IF NOT EXISTS approval_notes TEXT NULL,
  ADD COLUMN IF NOT EXISTS approved_by UUID NULL,
  ADD COLUMN IF NOT EXISTS approved_at TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS commission_rate_pct NUMERIC(5,2) NULL,
  ADD COLUMN IF NOT EXISTS min_order_qty INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS max_order_qty INTEGER NULL,
  ADD COLUMN IF NOT EXISTS is_featured BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS package_weight_grams INTEGER NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'products_approval_status_check'
  ) THEN
    ALTER TABLE public.products
      ADD CONSTRAINT products_approval_status_check
      CHECK (approval_status IN ('approved', 'pending_approval', 'rejected', 'suspended'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_products_approval_status
  ON public.products (approval_status, is_active);

-- -----------------------------------------------------------------------------
-- 4. BUSINESS PARTNERS (`sf_partners`) — ONBOARDING, APPROVAL & INDEPENDENT CONTROLS
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.sf_partners (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID UNIQUE NULL,
  business_name TEXT NOT NULL,
  owner_name TEXT NOT NULL,
  mobile TEXT NOT NULL,
  email TEXT NOT NULL,
  address TEXT NOT NULL DEFAULT '',
  state TEXT NOT NULL DEFAULT 'Andhra Pradesh',
  district TEXT NOT NULL DEFAULT '',
  pincode TEXT NOT NULL DEFAULT '',
  food_type TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  verification_details JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'pending_approval' CHECK (
    status IN ('pending_approval', 'approved', 'rejected', 'suspended')
  ),
  allow_login BOOLEAN NOT NULL DEFAULT false,
  allow_product_submission BOOLEAN NOT NULL DEFAULT false,
  allow_product_sales BOOLEAN NOT NULL DEFAULT false,
  allow_settlements BOOLEAN NOT NULL DEFAULT false,
  commission_rate_pct NUMERIC(5,2) NULL,
  permitted_category_slugs TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  admin_notes TEXT NULL,
  approved_by UUID NULL,
  approved_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sf_partners_status ON public.sf_partners (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_sf_partners_email ON public.sf_partners (LOWER(email));

ALTER TABLE public.sf_partners ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'sf_partners'
      AND policyname = 'sf_partners_admin_all'
  ) THEN
    CREATE POLICY sf_partners_admin_all
      ON public.sf_partners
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

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'sf_partners'
      AND policyname = 'sf_partners_self_read'
  ) THEN
    CREATE POLICY sf_partners_self_read
      ON public.sf_partners
      FOR SELECT
      TO authenticated
      USING (user_id = auth.uid());
  END IF;
END $$;

REVOKE ALL ON TABLE public.sf_partners FROM anon;
GRANT SELECT ON TABLE public.sf_partners TO authenticated;

-- -----------------------------------------------------------------------------
-- 5. COMMISSION SETTINGS (`sf_commission_settings`) & PARTNER SETTLEMENTS (`sf_partner_settlements`)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.sf_commission_settings (
  id TEXT PRIMARY KEY DEFAULT 'default',
  default_commission_pct NUMERIC(5,2) NOT NULL DEFAULT 15.00 CHECK (
    default_commission_pct >= 0 AND default_commission_pct <= 100
  ),
  settlement_schedule TEXT NOT NULL DEFAULT 'weekly' CHECK (
    settlement_schedule IN ('weekly', 'biweekly', 'monthly', 'manual')
  ),
  min_settlement_amount NUMERIC(10,2) NOT NULL DEFAULT 500.00 CHECK (
    min_settlement_amount >= 0
  ),
  deduct_refunds BOOLEAN NOT NULL DEFAULT true,
  adjust_cancellations BOOLEAN NOT NULL DEFAULT true,
  updated_by UUID NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public.sf_commission_settings (
  id, default_commission_pct, settlement_schedule, min_settlement_amount, deduct_refunds, adjust_cancellations
)
VALUES ('default', 15.00, 'weekly', 500.00, true, true)
ON CONFLICT (id) DO NOTHING;

ALTER TABLE public.sf_commission_settings ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'sf_commission_settings'
      AND policyname = 'sf_commission_settings_admin_all'
  ) THEN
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
  END IF;
END $$;

REVOKE ALL ON TABLE public.sf_commission_settings FROM anon;
GRANT SELECT, UPDATE ON TABLE public.sf_commission_settings TO authenticated;

CREATE TABLE IF NOT EXISTS public.sf_partner_settlements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_user_id UUID NOT NULL,
  partner_id UUID NULL REFERENCES public.sf_partners(id) ON DELETE SET NULL,
  period_start DATE NOT NULL,
  period_end DATE NOT NULL,
  eligible_orders_count INTEGER NOT NULL DEFAULT 0,
  gross_sales NUMERIC(12,2) NOT NULL DEFAULT 0,
  refund_deductions NUMERIC(12,2) NOT NULL DEFAULT 0,
  cancellation_adjustments NUMERIC(12,2) NOT NULL DEFAULT 0,
  commission_rate_pct NUMERIC(5,2) NOT NULL DEFAULT 15.00,
  commission_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
  net_payable NUMERIC(12,2) NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending_approval' CHECK (
    status IN ('draft', 'pending_approval', 'approved', 'paid', 'on_hold', 'cancelled')
  ),
  authorized_by UUID NULL,
  authorized_at TIMESTAMPTZ NULL,
  payout_reference TEXT NULL,
  notes TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sf_partner_settlements_partner
  ON public.sf_partner_settlements (partner_user_id, created_at DESC);

ALTER TABLE public.sf_partner_settlements ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'sf_partner_settlements'
      AND policyname = 'sf_partner_settlements_admin_all'
  ) THEN
    CREATE POLICY sf_partner_settlements_admin_all
      ON public.sf_partner_settlements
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

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'sf_partner_settlements'
      AND policyname = 'sf_partner_settlements_self_read'
  ) THEN
    CREATE POLICY sf_partner_settlements_self_read
      ON public.sf_partner_settlements
      FOR SELECT
      TO authenticated
      USING (partner_user_id = auth.uid());
  END IF;
END $$;

REVOKE ALL ON TABLE public.sf_partner_settlements FROM anon;
GRANT SELECT ON TABLE public.sf_partner_settlements TO authenticated;

-- -----------------------------------------------------------------------------
-- 6. HOMEPAGE SECTION REGISTRATION FOR INDIA FOOD HERITAGE SHOWCASE
-- -----------------------------------------------------------------------------
INSERT INTO public.sf_homepage_sections (
  section_key, label, is_enabled, display_order, eyebrow, heading, description, cta_label, cta_url, image_url, config_json
)
VALUES (
  'india_heritage',
  'Discover India''s Food Heritage (15 Categories)',
  true,
  25,
  'Discover India''s Food Heritage',
  'Authentic Regional Foods — Starting With Madugula Halwa',
  'Madugula Halwa is LIVE today. Fourteen more traditional Indian food heritage categories are preparing for launch under strict quality standards.',
  'Explore Madugula Halwa',
  '/shop',
  '/madugula-halwa-original.png',
  '{}'::jsonb
)
ON CONFLICT (section_key) DO NOTHING;
