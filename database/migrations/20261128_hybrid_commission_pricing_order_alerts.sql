-- ============================================================================
-- SWAMY FOODS — Hybrid Marketplace Commission, Profit Management,
--               Seller Price Submission / Admin Final Price List &
--               Real-Time Business Partner Order Alerts
-- Migration: 20261128_hybrid_commission_pricing_order_alerts.sql
--
-- SAFETY GUARANTEES:
-- - STRICTLY ADDITIVE & IDEMPOTENT (IF NOT EXISTS / ADD COLUMN IF NOT EXISTS).
-- - ZERO destructive DDL (no DROP TABLE, no DROP COLUMN, no TRUNCATE).
-- - Reuses existing tables (`sf_commission_settings`, `sf_partners`, `categories`,
--   `products`, `sf_coupons`, `orders`, `sf_seller_suborders`, `sf_partner_settlements`,
--   `sf_audit_events`, `sf_notification_events`) without duplicating features.
-- - Enforces strict Row Level Security (RLS) and least-privilege grants (`PUBLIC`
--   and `anon` revoked on every financial/pricing/alert table; `service_role` server-only).
-- - Does NOT overwrite existing live Admin commission rates (`ON CONFLICT DO NOTHING`).
-- - LOCAL MIGRATION FILE ONLY — review verification queries before applying in Supabase.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. EXTEND `public.sf_commission_settings` (Global Commission & Pricing Policy)
-- ----------------------------------------------------------------------------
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
    SELECT 1 FROM pg_constraint WHERE conname = 'sf_commission_settings_pricing_model_check'
  ) THEN
    ALTER TABLE public.sf_commission_settings
      ADD CONSTRAINT sf_commission_settings_pricing_model_check
      CHECK (default_pricing_model IN ('commission', 'admin_final_price'));
  END IF;
END $$;

INSERT INTO public.sf_commission_settings (
  id,
  default_commission_pct,
  settlement_schedule,
  min_settlement_amount,
  deduct_refunds,
  adjust_cancellations,
  commission_on_shipping,
  default_pricing_model,
  settlement_hold_days,
  require_delivery_for_settlement,
  allow_settlement_with_pending_refund
)
VALUES (
  'default',
  10.00,
  'weekly',
  500.00,
  true,
  true,
  false,
  'commission',
  0,
  true,
  false
)
ON CONFLICT (id) DO NOTHING;

-- ----------------------------------------------------------------------------
-- 2. EXTEND `public.sf_partners` & `public.categories` (Hybrid Rules & Models)
-- ----------------------------------------------------------------------------
ALTER TABLE public.sf_partners
  ADD COLUMN IF NOT EXISTS commission_override_active BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS min_commission_amount NUMERIC(12,2) NULL,
  ADD COLUMN IF NOT EXISTS max_commission_amount NUMERIC(12,2) NULL,
  ADD COLUMN IF NOT EXISTS pricing_model TEXT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'sf_partners_pricing_model_check'
  ) THEN
    ALTER TABLE public.sf_partners
      ADD CONSTRAINT sf_partners_pricing_model_check
      CHECK (pricing_model IS NULL OR pricing_model IN ('commission', 'admin_final_price'));
  END IF;
END $$;

ALTER TABLE public.categories
  ADD COLUMN IF NOT EXISTS commission_rate_pct NUMERIC(5,2) NULL,
  ADD COLUMN IF NOT EXISTS commission_rule_active BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS min_commission_amount NUMERIC(12,2) NULL,
  ADD COLUMN IF NOT EXISTS max_commission_amount NUMERIC(12,2) NULL,
  ADD COLUMN IF NOT EXISTS pricing_model TEXT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'categories_pricing_model_check'
  ) THEN
    ALTER TABLE public.categories
      ADD CONSTRAINT categories_pricing_model_check
      CHECK (pricing_model IS NULL OR pricing_model IN ('commission', 'admin_final_price'));
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 3. EXTEND `public.sf_coupons` (Seller-Funded vs Platform-Funded Discounts)
-- ----------------------------------------------------------------------------
ALTER TABLE public.sf_coupons
  ADD COLUMN IF NOT EXISTS funding_source TEXT NOT NULL DEFAULT 'platform';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'sf_coupons_funding_source_check'
  ) THEN
    ALTER TABLE public.sf_coupons
      ADD CONSTRAINT sf_coupons_funding_source_check
      CHECK (funding_source IN ('platform', 'seller'));
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 4. EXTEND `public.products` (Agreed Seller Payout & Approved Pricing Terms)
-- ----------------------------------------------------------------------------
ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS pricing_model TEXT NOT NULL DEFAULT 'commission',
  ADD COLUMN IF NOT EXISTS agreed_seller_payout NUMERIC(12,2) NULL,
  ADD COLUMN IF NOT EXISTS min_acceptable_payout NUMERIC(12,2) NULL,
  ADD COLUMN IF NOT EXISTS manufacturing_cost NUMERIC(12,2) NULL,
  ADD COLUMN IF NOT EXISTS seller_suggested_price NUMERIC(12,2) NULL,
  ADD COLUMN IF NOT EXISTS packaging_type TEXT NULL,
  ADD COLUMN IF NOT EXISTS prep_dispatch_hours INTEGER NULL,
  ADD COLUMN IF NOT EXISTS active_price_submission_id UUID NULL,
  ADD COLUMN IF NOT EXISTS price_approved_by_seller_at TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS price_approved_by_admin_at TIMESTAMPTZ NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'products_pricing_model_check'
  ) THEN
    ALTER TABLE public.products
      ADD CONSTRAINT products_pricing_model_check
      CHECK (pricing_model IN ('commission', 'admin_final_price'));
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 5. EXTEND `public.orders` & `public.sf_seller_suborders` (Immutable Snapshots
--    & Order Acceptance Workflow)
-- ----------------------------------------------------------------------------
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS seller_funded_discount NUMERIC(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS platform_funded_discount NUMERIC(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS gateway_fee_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS commission_snapshot JSONB NULL;

ALTER TABLE public.sf_seller_suborders
  ADD COLUMN IF NOT EXISTS pricing_model TEXT NOT NULL DEFAULT 'commission',
  ADD COLUMN IF NOT EXISTS agreed_seller_payout_total NUMERIC(12,2) NULL,
  ADD COLUMN IF NOT EXISTS platform_margin_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS seller_funded_discount NUMERIC(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS platform_funded_discount NUMERIC(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS eligible_commission_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS commission_rule_source TEXT NOT NULL DEFAULT 'global_default',
  ADD COLUMN IF NOT EXISTS commission_rule_label TEXT NULL,
  ADD COLUMN IF NOT EXISTS gateway_fee_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS refund_adjustment_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS commission_refund_adjustment NUMERIC(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS settlement_status TEXT NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS settlement_id UUID NULL,
  ADD COLUMN IF NOT EXISTS settled_at TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS commission_snapshot_json JSONB NULL,
  ADD COLUMN IF NOT EXISTS acceptance_status TEXT NOT NULL DEFAULT 'pending_acceptance',
  ADD COLUMN IF NOT EXISTS accepted_at TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS rejected_at TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS rejection_reason TEXT NULL,
  ADD COLUMN IF NOT EXISTS acceptance_deadline_at TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS escalated_to_admin_at TIMESTAMPTZ NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'sf_seller_suborders_settlement_status_check'
  ) THEN
    ALTER TABLE public.sf_seller_suborders
      ADD CONSTRAINT sf_seller_suborders_settlement_status_check
      CHECK (settlement_status IN ('pending', 'eligible', 'processing', 'paid', 'failed', 'reversed'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'sf_seller_suborders_acceptance_status_check'
  ) THEN
    ALTER TABLE public.sf_seller_suborders
      ADD CONSTRAINT sf_seller_suborders_acceptance_status_check
      CHECK (acceptance_status IN ('pending_acceptance', 'accepted', 'rejected', 'expired', 'escalated', 'cancelled'));
  END IF;

  -- Expand fulfillment_status check if the legacy constraint exists
  IF EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'sf_seller_suborders_fulfillment_status_check'
  ) THEN
    ALTER TABLE public.sf_seller_suborders
      DROP CONSTRAINT sf_seller_suborders_fulfillment_status_check;
  END IF;

  ALTER TABLE public.sf_seller_suborders
    ADD CONSTRAINT sf_seller_suborders_fulfillment_status_check
    CHECK (
      fulfillment_status IN (
        'pending_acceptance', 'accepted', 'rejected', 'preparing',
        'confirmed', 'processing', 'packed', 'ready_to_ship',
        'shipped', 'out_for_delivery', 'delivered', 'cancelled'
      )
    );
END $$;

CREATE INDEX IF NOT EXISTS idx_sf_seller_suborders_seller_settlement
  ON public.sf_seller_suborders (seller_user_id, settlement_status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_sf_seller_suborders_acceptance
  ON public.sf_seller_suborders (seller_user_id, acceptance_status, acceptance_deadline_at);

-- ----------------------------------------------------------------------------
-- 6. EXTEND `public.sf_partner_settlements` + DUPLICATE SETTLEMENT LOCK TABLE
-- ----------------------------------------------------------------------------
ALTER TABLE public.sf_partner_settlements
  ADD COLUMN IF NOT EXISTS idempotency_key TEXT NULL,
  ADD COLUMN IF NOT EXISTS payout_provider TEXT NULL,
  ADD COLUMN IF NOT EXISTS provider_evidence JSONB NULL,
  ADD COLUMN IF NOT EXISTS failure_reason TEXT NULL,
  ADD COLUMN IF NOT EXISTS suborder_ids UUID[] NULL,
  ADD COLUMN IF NOT EXISTS seller_funded_discounts NUMERIC(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS platform_funded_discounts NUMERIC(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS gateway_fees NUMERIC(12,2) NOT NULL DEFAULT 0;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'sf_partner_settlements_status_check'
  ) THEN
    ALTER TABLE public.sf_partner_settlements
      DROP CONSTRAINT sf_partner_settlements_status_check;
  END IF;

  ALTER TABLE public.sf_partner_settlements
    ADD CONSTRAINT sf_partner_settlements_status_check
    CHECK (
      status IN (
        'pending', 'eligible', 'processing', 'paid', 'failed', 'reversed',
        'draft', 'pending_approval', 'approved', 'on_hold', 'cancelled'
      )
    );
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS idx_sf_partner_settlements_idempotency_key
  ON public.sf_partner_settlements (idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.sf_settlement_suborder_links (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  settlement_id UUID NOT NULL REFERENCES public.sf_partner_settlements(id) ON DELETE CASCADE,
  suborder_id UUID NOT NULL REFERENCES public.sf_seller_suborders(id) ON DELETE RESTRICT,
  partner_user_id UUID NOT NULL,
  locked_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (suborder_id)
);

ALTER TABLE public.sf_settlement_suborder_links ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.sf_settlement_suborder_links FROM PUBLIC;
REVOKE ALL ON TABLE public.sf_settlement_suborder_links FROM anon;
REVOKE ALL ON TABLE public.sf_settlement_suborder_links FROM authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sf_settlement_suborder_links TO service_role;

-- ----------------------------------------------------------------------------
-- 7. IMMUTABLE COMMISSION AUDIT HISTORY (`public.sf_commission_history`)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.sf_commission_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  scope_type TEXT NOT NULL CHECK (scope_type IN ('global', 'category', 'seller')),
  scope_id TEXT NOT NULL,
  scope_label TEXT NOT NULL,
  actor_id UUID NOT NULL,
  actor_email TEXT NULL,
  old_value JSONB NOT NULL DEFAULT '{}'::jsonb,
  new_value JSONB NOT NULL DEFAULT '{}'::jsonb,
  reason TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_sf_commission_history_created_at
  ON public.sf_commission_history (created_at DESC);

ALTER TABLE public.sf_commission_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.sf_commission_history FROM PUBLIC;
REVOKE ALL ON TABLE public.sf_commission_history FROM anon;
REVOKE ALL ON TABLE public.sf_commission_history FROM authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sf_commission_history TO service_role;

-- ----------------------------------------------------------------------------
-- 8. DATABASE-BACKED ADMIN PRICING & ALERT CONTROLS (`sf_marketplace_policy_controls`)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.sf_marketplace_policy_controls (
  policy_key TEXT PRIMARY KEY,
  category TEXT NOT NULL CHECK (category IN ('pricing_modes', 'commercial_models', 'order_alerts')),
  label TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  is_enabled BOOLEAN NOT NULL DEFAULT true,
  numeric_value NUMERIC(12,2) NULL,
  config_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_by UUID NULL,
  updated_by_email TEXT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.sf_marketplace_policy_controls ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.sf_marketplace_policy_controls FROM PUBLIC;
REVOKE ALL ON TABLE public.sf_marketplace_policy_controls FROM anon;
REVOKE ALL ON TABLE public.sf_marketplace_policy_controls FROM authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sf_marketplace_policy_controls TO service_role;

INSERT INTO public.sf_marketplace_policy_controls (policy_key, category, label, description, is_enabled, numeric_value)
VALUES
  ('seller_suggested_price_mode', 'pricing_modes', 'Seller Suggested Price Mode', 'Allow Sellers to submit suggested customer selling prices.', true, NULL),
  ('admin_final_price_list_mode', 'pricing_modes', 'Admin Final Price List Mode', 'Allow Admin to prepare final customer-facing price list.', true, NULL),
  ('seller_approval_required', 'pricing_modes', 'Seller Approval Required', 'Require explicit Seller approval before publishing revised prices.', true, NULL),
  ('automatic_price_updates', 'pricing_modes', 'Automatic Price Updates', 'Keep OFF by default; never violates Seller-approved payouts.', false, NULL),
  ('minimum_seller_payout_protection', 'pricing_modes', 'Minimum Seller Payout Protection', 'Permanently protects Seller minimum payout agreements.', true, NULL),
  ('platform_margin_validation', 'pricing_modes', 'Platform Margin Validation', 'Blocks negative platform margins without explicit Admin authorization.', true, NULL),
  ('seller_price_submission_enabled', 'commercial_models', 'Seller Price Submission', 'Allow Sellers to submit and update product price lists.', true, NULL),
  ('admin_price_review_enabled', 'commercial_models', 'Admin Price Review', 'Allow Admin to review price submissions and propose prices.', true, NULL),
  ('seller_price_approval_enabled', 'commercial_models', 'Seller Price Approval', 'Allow Sellers to approve or reject Admin price proposals.', true, NULL),
  ('commission_model_enabled', 'commercial_models', 'Commission Model', 'Enable Hybrid Commission Model (Model 1).', true, NULL),
  ('admin_final_price_model_enabled', 'commercial_models', 'Admin Final Price Model', 'Enable Agreed Seller Payout / Admin Final Price Model (Model 2).', true, NULL),
  ('new_order_sound_enabled', 'order_alerts', 'New Order Sound', 'Play audible alert sound in Partner Dashboard on pending orders.', true, NULL),
  ('reminder_frequency_seconds', 'order_alerts', 'Reminder Frequency', 'Seconds between repeating sound reminders.', true, 30),
  ('web_push_notifications_enabled', 'order_alerts', 'Web Push Notifications', 'Enable background Web Push notifications where supported.', true, NULL),
  ('order_acceptance_timeout_minutes', 'order_alerts', 'Order Acceptance Timeout', 'Minutes before unaccepted partner orders escalate to Admin.', true, 15),
  ('admin_escalation_alerts_enabled', 'order_alerts', 'Admin Escalation Alerts', 'Alert Admin on acceptance timeouts or Seller rejections.', true, NULL)
ON CONFLICT (policy_key) DO NOTHING;

-- ----------------------------------------------------------------------------
-- 9. SELLER PRICE SUBMISSIONS & REVISION HISTORY (Modules A1–A6)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.sf_seller_price_submissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  seller_user_id UUID NOT NULL,
  seller_business_name TEXT NOT NULL DEFAULT '',
  product_id UUID NULL,
  product_name TEXT NOT NULL,
  category TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  variant_label TEXT NOT NULL DEFAULT '',
  weight_grams INTEGER NOT NULL CHECK (weight_grams > 0),
  packaging_type TEXT NOT NULL DEFAULT 'regular',
  image_url TEXT NULL,
  manufacturing_cost NUMERIC(12,2) NOT NULL CHECK (manufacturing_cost >= 0),
  min_acceptable_payout NUMERIC(12,2) NOT NULL CHECK (min_acceptable_payout > 0),
  seller_suggested_price NUMERIC(12,2) NOT NULL CHECK (seller_suggested_price > 0),
  available_stock INTEGER NOT NULL DEFAULT 0 CHECK (available_stock >= 0),
  prep_dispatch_hours INTEGER NOT NULL DEFAULT 24 CHECK (prep_dispatch_hours > 0),
  pricing_model TEXT NOT NULL DEFAULT 'admin_final_price' CHECK (pricing_model IN ('commission', 'admin_final_price')),
  admin_proposed_price NUMERIC(12,2) NULL,
  admin_proposed_seller_payout NUMERIC(12,2) NULL,
  applied_commission_pct NUMERIC(5,2) NULL,
  estimated_platform_margin NUMERIC(12,2) NULL,
  estimated_shipping_cost NUMERIC(12,2) NOT NULL DEFAULT 0,
  other_cost_assumptions NUMERIC(12,2) NOT NULL DEFAULT 0,
  estimated_gateway_fee NUMERIC(12,2) NOT NULL DEFAULT 0,
  estimated_platform_contribution NUMERIC(12,2) NULL,
  deductions_summary JSONB NOT NULL DEFAULT '[]'::jsonb,
  negative_margin_authorized BOOLEAN NOT NULL DEFAULT false,
  negative_margin_reason TEXT NULL,
  status TEXT NOT NULL DEFAULT 'submitted' CHECK (
    status IN (
      'draft', 'submitted', 'under_review', 'proposal_sent',
      'seller_approved', 'seller_rejected', 'admin_rejected', 'published'
    )
  ),
  admin_notes TEXT NULL,
  seller_notes TEXT NULL,
  reviewed_by UUID NULL,
  reviewed_at TIMESTAMPTZ NULL,
  seller_responded_at TIMESTAMPTZ NULL,
  approved_terms_snapshot JSONB NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_sf_seller_price_submissions_seller
  ON public.sf_seller_price_submissions (seller_user_id, status, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_sf_seller_price_submissions_status
  ON public.sf_seller_price_submissions (status, updated_at DESC);

ALTER TABLE public.sf_seller_price_submissions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.sf_seller_price_submissions FROM PUBLIC;
REVOKE ALL ON TABLE public.sf_seller_price_submissions FROM anon;
GRANT SELECT ON TABLE public.sf_seller_price_submissions TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sf_seller_price_submissions TO service_role;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'sf_seller_price_submissions'
      AND policyname = 'sf_seller_price_submissions_seller_select_own'
  ) THEN
    CREATE POLICY sf_seller_price_submissions_seller_select_own
      ON public.sf_seller_price_submissions
      FOR SELECT TO authenticated
      USING (seller_user_id = auth.uid());
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.sf_price_revision_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  submission_id UUID NOT NULL REFERENCES public.sf_seller_price_submissions(id) ON DELETE CASCADE,
  actor_id UUID NOT NULL,
  actor_role TEXT NOT NULL CHECK (actor_role IN ('business_partner', 'admin')),
  action TEXT NOT NULL,
  previous_status TEXT NULL,
  new_status TEXT NOT NULL,
  snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
  notes TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_sf_price_revision_history_submission
  ON public.sf_price_revision_history (submission_id, created_at DESC);

ALTER TABLE public.sf_price_revision_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.sf_price_revision_history FROM PUBLIC;
REVOKE ALL ON TABLE public.sf_price_revision_history FROM anon;
REVOKE ALL ON TABLE public.sf_price_revision_history FROM authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sf_price_revision_history TO service_role;

-- ----------------------------------------------------------------------------
-- 10. REAL-TIME PARTNER & ADMIN ORDER ALERTS + WEB PUSH SUBSCRIPTIONS (Module B)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.sf_partner_order_alerts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key TEXT NOT NULL UNIQUE,
  order_id TEXT NOT NULL,
  suborder_id UUID NULL REFERENCES public.sf_seller_suborders(id) ON DELETE SET NULL,
  recipient_user_id UUID NULL,
  recipient_role TEXT NOT NULL CHECK (recipient_role IN ('partner', 'admin')),
  alert_type TEXT NOT NULL CHECK (
    alert_type IN ('new_order', 'acceptance_timeout_escalation', 'order_rejected')
  ),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (
    status IN ('pending', 'viewed', 'acknowledged', 'stopped', 'escalated')
  ),
  title TEXT NOT NULL,
  safe_summary TEXT NOT NULL,
  target_url TEXT NOT NULL DEFAULT '/partner',
  item_count INTEGER NOT NULL DEFAULT 0,
  subtotal_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
  acceptance_deadline_at TIMESTAMPTZ NULL,
  delivered_at TIMESTAMPTZ NULL,
  viewed_at TIMESTAMPTZ NULL,
  accepted_at TIMESTAMPTZ NULL,
  rejected_at TIMESTAMPTZ NULL,
  stopped_at TIMESTAMPTZ NULL,
  reminder_count INTEGER NOT NULL DEFAULT 0,
  last_reminder_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_sf_partner_order_alerts_recipient
  ON public.sf_partner_order_alerts (recipient_user_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_sf_partner_order_alerts_order
  ON public.sf_partner_order_alerts (order_id, recipient_role);

ALTER TABLE public.sf_partner_order_alerts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.sf_partner_order_alerts FROM PUBLIC;
REVOKE ALL ON TABLE public.sf_partner_order_alerts FROM anon;
GRANT SELECT ON TABLE public.sf_partner_order_alerts TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sf_partner_order_alerts TO service_role;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'sf_partner_order_alerts'
      AND policyname = 'sf_partner_order_alerts_partner_select_own'
  ) THEN
    CREATE POLICY sf_partner_order_alerts_partner_select_own
      ON public.sf_partner_order_alerts
      FOR SELECT TO authenticated
      USING (recipient_role = 'partner' AND recipient_user_id = auth.uid());
  END IF;
END $$;

-- Enable Supabase Realtime replication safely if publication exists
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = 'sf_partner_order_alerts'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.sf_partner_order_alerts;
    END IF;
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.sf_push_subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('business_partner', 'admin')),
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth_secret TEXT NOT NULL,
  user_agent TEXT NULL,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_sf_push_subscriptions_user
  ON public.sf_push_subscriptions (user_id, is_active);

ALTER TABLE public.sf_push_subscriptions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.sf_push_subscriptions FROM PUBLIC;
REVOKE ALL ON TABLE public.sf_push_subscriptions FROM anon;
REVOKE ALL ON TABLE public.sf_push_subscriptions FROM authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sf_push_subscriptions TO service_role;

COMMIT;

-- ============================================================================
-- READ-ONLY VERIFICATION QUERIES (Run AFTER applying migration in Supabase)
-- ============================================================================
-- SELECT table_name, rowsecurity FROM pg_tables
--   WHERE schemaname = 'public'
--     AND table_name IN (
--       'sf_commission_history',
--       'sf_settlement_suborder_links',
--       'sf_marketplace_policy_controls',
--       'sf_seller_price_submissions',
--       'sf_price_revision_history',
--       'sf_partner_order_alerts',
--       'sf_push_subscriptions'
--     );
--
-- SELECT policy_key, category, is_enabled, numeric_value
--   FROM public.sf_marketplace_policy_controls
--   ORDER BY category, policy_key;
--
-- SELECT column_name, data_type FROM information_schema.columns
--   WHERE table_schema = 'public' AND table_name = 'sf_seller_suborders'
--   ORDER BY ordinal_position;
--
-- ============================================================================
-- SAFE ROLLBACK NOTES (NON-DESTRUCTIVE):
-- - All columns added to existing tables have safe defaults and can remain unused
--   without affecting live Madugula Halwa orders or Razorpay checkout.
-- - To pause new workflows immediately without dropping tables, toggle switches OFF
--   in `/admin/control-center` (persisted in `sf_marketplace_policy_controls`).
-- ============================================================================
