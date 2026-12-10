-- =============================================================================
-- SWAMY FOODS — Direct Customer-to-Business Partner Marketplace Migration
--
-- Migration: 20261126_direct_customer_partner_marketplace.sql
--
-- IMPORTANT: PREPARE FOR REVIEW ONLY — DO NOT EXECUTE AUTOMATICALLY ON PRODUCTION.
-- PREREQUISITE: database/migrations/20261125_admin_control_center_marketplace_heritage.sql
--
-- Safety Guarantees:
--   * Strictly additive & idempotent (IF NOT EXISTS / ADD COLUMN IF NOT EXISTS / ON CONFLICT DO NOTHING)
--   * Zero destructive DDL (no DROP TABLE, no DROP COLUMN, no TRUNCATE)
--   * Zero mutations to existing live user roles, products, orders, payments, or shipments
--   * Preserves all existing Madugula Halwa sales, Razorpay LIVE, and Shiprocket LIVE flows
--   * Enforces strict Row Level Security (RLS) on every new table (Partner A cannot see Partner B)
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. PRODUCTS EXTENSION — BULK QUANTITY PRICE SLABS, MRP, SKU & SELLER LABEL
-- -----------------------------------------------------------------------------
ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS bulk_price_slabs JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS mrp NUMERIC(10,2) NULL,
  ADD COLUMN IF NOT EXISTS sku TEXT NULL,
  ADD COLUMN IF NOT EXISTS seller_business_name TEXT NULL;

-- -----------------------------------------------------------------------------
-- 2. UNIFIED 3-ROLE CONSTRAINT COMPATIBILITY ON `sf_profiles`
--    Preserves all existing 'retail' customer rows untouched while also allowing
--    'customer' in the check constraint for future unified Customer accounts.
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  existing_constraint_name TEXT;
BEGIN
  SELECT conname INTO existing_constraint_name
  FROM pg_constraint
  WHERE conrelid = 'public.sf_profiles'::regclass
    AND contype = 'c'
    AND pg_get_constraintdef(oid) ILIKE '%role%'
    AND pg_get_constraintdef(oid) NOT ILIKE '%customer%'
  LIMIT 1;

  IF existing_constraint_name IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.sf_profiles DROP CONSTRAINT %I', existing_constraint_name);
    ALTER TABLE public.sf_profiles
      ADD CONSTRAINT sf_profiles_role_check
      CHECK (role IN ('admin', 'retail', 'customer', 'business_partner'));
  END IF;
END $$;

-- -----------------------------------------------------------------------------
-- 3. ISOLATED SELLER SUBORDERS (`sf_seller_suborders`)
--    Enables direct Customer-to-Business Partner orders and Multi-Seller carts:
--      * 1 parent order in `public.orders` (single customer checkout & Razorpay payment)
--      * 1 isolated suborder per seller in `public.sf_seller_suborders`
--      * Proportional shipping allocation, independent fulfilment status & AWB tracking
--      * Separate per-seller commission & net seller payable calculation
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.sf_seller_suborders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id TEXT NOT NULL,
  seller_key TEXT NOT NULL,
  seller_user_id UUID NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  seller_name TEXT NOT NULL DEFAULT 'SWAMY FOODS',
  is_first_party BOOLEAN NOT NULL DEFAULT false,
  items JSONB NOT NULL DEFAULT '[]'::jsonb,
  item_count INTEGER NOT NULL DEFAULT 0 CHECK (item_count >= 0),
  total_weight_grams INTEGER NOT NULL DEFAULT 0 CHECK (total_weight_grams >= 0),
  subtotal_amount NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (subtotal_amount >= 0),
  allocated_shipping_amount NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (allocated_shipping_amount >= 0),
  commission_rate_pct NUMERIC(5,2) NOT NULL DEFAULT 0 CHECK (commission_rate_pct >= 0 AND commission_rate_pct <= 100),
  commission_amount NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (commission_amount >= 0),
  net_seller_payable NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (net_seller_payable >= 0),
  payment_status TEXT NOT NULL DEFAULT 'paid',
  fulfillment_status TEXT NOT NULL DEFAULT 'confirmed' CHECK (
    fulfillment_status IN (
      'confirmed',
      'processing',
      'packed',
      'ready_to_ship',
      'shipped',
      'out_for_delivery',
      'delivered',
      'cancelled'
    )
  ),
  courier_name TEXT NULL,
  awb_code TEXT NULL,
  tracking_url TEXT NULL,
  partner_notes TEXT NULL,
  dispatched_at TIMESTAMPTZ NULL,
  delivered_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT sf_seller_suborders_order_seller_unique UNIQUE (order_id, seller_key)
);

CREATE INDEX IF NOT EXISTS idx_sf_seller_suborders_seller_created
  ON public.sf_seller_suborders (seller_user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_sf_seller_suborders_order
  ON public.sf_seller_suborders (order_id);

CREATE INDEX IF NOT EXISTS idx_sf_seller_suborders_status_created
  ON public.sf_seller_suborders (fulfillment_status, created_at DESC);

ALTER TABLE public.sf_seller_suborders ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  -- Admin: full access
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'sf_seller_suborders'
      AND policyname = 'sf_seller_suborders_admin_all'
  ) THEN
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
  END IF;

  -- Business Partner: strictly read own suborders (Partner A never sees Partner B)
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'sf_seller_suborders'
      AND policyname = 'sf_seller_suborders_partner_select_own'
  ) THEN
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
      );
  END IF;

  -- Direct client UPDATE is intentionally NOT granted to `authenticated` so partners
  -- cannot alter financial/commission fields via PostgREST. All fulfilment writes go
  -- exclusively through server-side PATCH /api/partner/orders using service_role.

  -- Customer: strictly read suborders belonging to their own parent orders
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'sf_seller_suborders'
      AND policyname = 'sf_seller_suborders_customer_select_own'
  ) THEN
    CREATE POLICY sf_seller_suborders_customer_select_own
      ON public.sf_seller_suborders
      FOR SELECT
      TO authenticated
      USING (
        EXISTS (
          SELECT 1 FROM public.orders o
          WHERE o.id::text = sf_seller_suborders.order_id
            AND o.user_id = auth.uid()
        )
      );
  END IF;
END $$;

REVOKE ALL ON TABLE public.sf_seller_suborders FROM PUBLIC;
REVOKE ALL ON TABLE public.sf_seller_suborders FROM anon;
REVOKE ALL ON TABLE public.sf_seller_suborders FROM authenticated;
GRANT SELECT ON TABLE public.sf_seller_suborders TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sf_seller_suborders TO service_role;

-- -----------------------------------------------------------------------------
-- 4. INVENTORY AUDIT HISTORY (`sf_inventory_history`)
--    Tracks stock deductions, cancellations/restorations, and manual adjustments.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.sf_inventory_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id TEXT NOT NULL,
  owner_user_id UUID NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  actor_user_id UUID NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  change_type TEXT NOT NULL CHECK (
    change_type IN (
      'order_deduction',
      'order_cancellation_restore',
      'partner_adjustment',
      'admin_adjustment',
      'initial_stock'
    )
  ),
  previous_stock INTEGER NOT NULL,
  delta_stock INTEGER NOT NULL,
  new_stock INTEGER NOT NULL CHECK (new_stock >= 0),
  order_id TEXT NULL,
  notes TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sf_inventory_history_product_created
  ON public.sf_inventory_history (product_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_sf_inventory_history_owner_created
  ON public.sf_inventory_history (owner_user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_sf_inventory_history_order_id
  ON public.sf_inventory_history (order_id)
  WHERE order_id IS NOT NULL;

ALTER TABLE public.sf_inventory_history ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'sf_inventory_history'
      AND policyname = 'sf_inventory_history_admin_all'
  ) THEN
    CREATE POLICY sf_inventory_history_admin_all
      ON public.sf_inventory_history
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
      AND tablename = 'sf_inventory_history'
      AND policyname = 'sf_inventory_history_owner_select'
  ) THEN
    CREATE POLICY sf_inventory_history_owner_select
      ON public.sf_inventory_history
      FOR SELECT
      TO authenticated
      USING (owner_user_id = auth.uid());
  END IF;
END $$;

REVOKE ALL ON TABLE public.sf_inventory_history FROM PUBLIC;
REVOKE ALL ON TABLE public.sf_inventory_history FROM anon;
REVOKE ALL ON TABLE public.sf_inventory_history FROM authenticated;
GRANT SELECT ON TABLE public.sf_inventory_history TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sf_inventory_history TO service_role;

-- -----------------------------------------------------------------------------
-- 5. SEED NEW INDEPENDENT ADMIN ON/OFF MARKETPLACE FEATURE CONTROLS
-- -----------------------------------------------------------------------------
INSERT INTO public.sf_feature_controls (control_key, category, label, description, is_enabled)
VALUES
  (
    'partner_product_approval_required',
    'marketplace',
    'Partner Product Approval Required',
    'Require Admin approval before newly submitted Business Partner products go live on the storefront.',
    true
  ),
  (
    'multi_seller_cart_enabled',
    'marketplace',
    'Multi-Seller Cart & Split Orders',
    'Allow a Customer to buy products from multiple Business Partners in a single checkout with isolated seller suborders.',
    true
  ),
  (
    'bulk_quantity_buying_enabled',
    'marketplace',
    'Bulk Quantity Buying',
    'Allow Customers to order larger / bulk quantities directly from approved Business Partners within stock & max limits.',
    true
  ),
  (
    'bulk_price_slabs_enabled',
    'marketplace',
    'Bulk Quantity Price Slabs',
    'Apply server-verified tiered unit price slabs when Customers order qualifying bulk quantities.',
    true
  ),
  (
    'platform_commission_enabled',
    'marketplace',
    'Platform Commission Calculation',
    'Calculate and record SWAMY FOODS marketplace commission on approved Business Partner sales.',
    true
  ),
  (
    'referral_program_enabled',
    'storefront',
    'Referral Program',
    'Enable Customer referral rewards and referral tracking when configured by Admin.',
    false
  )
ON CONFLICT (control_key) DO NOTHING;

-- Update Customer Registration description wording cleanly without changing its is_enabled state
UPDATE public.sf_feature_controls
SET description = 'Allow new Customers (single or bulk buyers) to create accounts.'
WHERE control_key = 'customer_registration_enabled';
