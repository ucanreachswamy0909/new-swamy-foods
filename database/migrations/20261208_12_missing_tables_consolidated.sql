-- ============================================================================
-- SWAMY FOODS — 12 MISSING MARKETPLACE TABLES CONSOLIDATED MIGRATION
-- File: database/migrations/20261208_12_missing_tables_consolidated.sql
-- ============================================================================
-- PURPOSE:
--   Safely, atomically, and idempotently installs ONLY the 12 missing tables
--   reported by `/api/admin/analytics` ("Database Migration Pending"):
--     1.  public.sf_partners
--     2.  public.sf_seller_suborders
--     3.  public.sf_partner_settlements
--     4.  public.sf_refunds
--     5.  public.sf_seller_price_submissions
--     6.  public.sf_partner_documents
--     7.  public.sf_shipments
--     8.  public.sf_referrals
--     9.  public.sf_reward_ledger
--     10. public.sf_partner_order_alerts
--     11. public.sf_notification_events
--     12. public.sf_push_subscriptions
--
-- SAFETY GUARANTEES:
--   - Single atomic transaction (BEGIN ... COMMIT) — zero partial state on error.
--   - 100% additive & idempotent (safe to re-run without duplicating rows/objects).
--   - ZERO DROP TABLE, DROP COLUMN, TRUNCATE, or DELETE FROM statements.
--   - ZERO modifications, backfills, or seed inserts on pre-existing business tables
--     (orders, products, categories, addresses, profiles, sf_profiles, sf_coupons,
--      sf_audit_events, sf_product_events, sf_product_managers, sf_product_reviews).
--   - Strict Row Level Security (RLS) enabled on ALL 12 tables with ZERO `USING (true)`
--     policies and least-privilege `PUBLIC` / `anon` / `authenticated` / `service_role`
--     grants.
--   - Suspended or inactive sellers are blocked at BOTH the RLS layer and API layer.
--   - `public.sf_reward_ledger` is strictly immutable (append-only) via BEFORE UPDATE,
--     BEFORE DELETE, and BEFORE TRUNCATE triggers + SELECT/INSERT-only service_role ACLs.
--
-- PRECONDITIONS (RUN READ-ONLY CHECKS & BACKUP FIRST):
--   1. Take a full Supabase Point-in-Time snapshot / pg_dump backup before applying.
--   2. Test on an isolated Local/Staging database first and verify with:
--      database/migrations/20261208_12_missing_tables_verify.sql
--   3. Obtain explicit Production owner approval before executing on Production.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- SECTION 0 — Fail-Fast Preflight Guard
-- Verifies required Supabase roles, `auth.users`, and existing core tables
-- before any DDL executes. Aborts cleanly if run against the wrong database.
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_missing_roles text[];
  v_missing_core_tables text[];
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
END
$$;

-- ============================================================================
-- TABLE 1: public.sf_partners
-- Purpose: Business Partner / Seller profiles, onboarding/KYC status,
--          commission overrides, data-protection agreement tracking, and
--          explicit Admin-controlled permission flags.
-- Security: RLS enabled. Admins manage via service_role / admin policy;
--           non-suspended, active partners may read ONLY their own row.
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.sf_partners (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID UNIQUE NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  seller_code TEXT NULL,
  business_name TEXT NOT NULL,
  business_category TEXT NOT NULL DEFAULT '',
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
  status TEXT NOT NULL DEFAULT 'pending_approval',
  allow_login BOOLEAN NOT NULL DEFAULT false,
  allow_document_submission BOOLEAN NOT NULL DEFAULT true,
  allow_product_submission BOOLEAN NOT NULL DEFAULT false,
  allow_product_sales BOOLEAN NOT NULL DEFAULT false,
  allow_settlements BOOLEAN NOT NULL DEFAULT false,
  approval_method TEXT NOT NULL DEFAULT 'manual',
  kyc_consent_accepted BOOLEAN NOT NULL DEFAULT false,
  kyc_consent_at TIMESTAMPTZ NULL,
  shop_licence_number TEXT NULL,
  fssai_number TEXT NULL,
  gst_number TEXT NULL,
  pricing_model TEXT NULL,
  commission_rate_pct NUMERIC(5,2) NULL,
  commission_override_active BOOLEAN NOT NULL DEFAULT true,
  min_commission_amount NUMERIC(12,2) NULL,
  max_commission_amount NUMERIC(12,2) NULL,
  commission_agreement_notes TEXT NULL,
  payout_agreement_notes TEXT NULL,
  permitted_category_slugs TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  admin_notes TEXT NULL,
  rejection_reason TEXT NULL,
  correction_notes TEXT NULL,
  reviewed_by UUID NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ NULL,
  approved_by UUID NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  approved_at TIMESTAMPTZ NULL,
  onboarding_source TEXT NOT NULL DEFAULT 'self_registered',
  created_by_admin_id UUID NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  invite_sent_at TIMESTAMPTZ NULL,
  invite_count INTEGER NOT NULL DEFAULT 0,
  data_protection_policy_version TEXT NULL,
  data_protection_accepted_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Idempotent additive column guards if an older partial subset existed
ALTER TABLE public.sf_partners
  ADD COLUMN IF NOT EXISTS seller_code TEXT NULL,
  ADD COLUMN IF NOT EXISTS business_category TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS shop_licence_number TEXT NULL,
  ADD COLUMN IF NOT EXISTS fssai_number TEXT NULL,
  ADD COLUMN IF NOT EXISTS gst_number TEXT NULL,
  ADD COLUMN IF NOT EXISTS pricing_model TEXT NULL,
  ADD COLUMN IF NOT EXISTS commission_override_active BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS min_commission_amount NUMERIC(12,2) NULL,
  ADD COLUMN IF NOT EXISTS max_commission_amount NUMERIC(12,2) NULL,
  ADD COLUMN IF NOT EXISTS commission_agreement_notes TEXT NULL,
  ADD COLUMN IF NOT EXISTS payout_agreement_notes TEXT NULL,
  ADD COLUMN IF NOT EXISTS allow_document_submission BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS approval_method TEXT NOT NULL DEFAULT 'manual',
  ADD COLUMN IF NOT EXISTS kyc_consent_accepted BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS kyc_consent_at TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS rejection_reason TEXT NULL,
  ADD COLUMN IF NOT EXISTS correction_notes TEXT NULL,
  ADD COLUMN IF NOT EXISTS reviewed_by UUID NULL,
  ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS onboarding_source TEXT NOT NULL DEFAULT 'self_registered',
  ADD COLUMN IF NOT EXISTS created_by_admin_id UUID NULL,
  ADD COLUMN IF NOT EXISTS invite_sent_at TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS invite_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS data_protection_policy_version TEXT NULL,
  ADD COLUMN IF NOT EXISTS data_protection_accepted_at TIMESTAMPTZ NULL;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.sf_partners'::regclass
      AND conname = 'sf_partners_status_check'
  ) THEN
    ALTER TABLE public.sf_partners DROP CONSTRAINT sf_partners_status_check;
  END IF;
  ALTER TABLE public.sf_partners
    ADD CONSTRAINT sf_partners_status_check CHECK (
      status IN (
        'application_submitted',
        'documents_under_review',
        'correction_required',
        'pending_approval',
        'approved',
        'rejected',
        'suspended'
      )
    );

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.sf_partners'::regclass
      AND conname = 'sf_partners_pricing_model_check'
  ) THEN
    ALTER TABLE public.sf_partners
      ADD CONSTRAINT sf_partners_pricing_model_check CHECK (
        pricing_model IS NULL OR pricing_model IN ('commission', 'admin_final_price')
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.sf_partners'::regclass
      AND conname = 'sf_partners_approval_method_check'
  ) THEN
    ALTER TABLE public.sf_partners
      ADD CONSTRAINT sf_partners_approval_method_check CHECK (
        approval_method IN ('manual', 'auto')
      );
  END IF;
END
$$;

CREATE UNIQUE INDEX IF NOT EXISTS idx_sf_partners_seller_code_unique
  ON public.sf_partners (seller_code)
  WHERE seller_code IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_sf_partners_status
  ON public.sf_partners (status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_sf_partners_email
  ON public.sf_partners (LOWER(email));

CREATE INDEX IF NOT EXISTS idx_sf_partners_mobile
  ON public.sf_partners (mobile);

ALTER TABLE public.sf_partners ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS sf_partners_admin_all ON public.sf_partners;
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

-- Active, non-suspended partners may read ONLY their own record
DROP POLICY IF EXISTS sf_partners_self_read ON public.sf_partners;
CREATE POLICY sf_partners_self_read
  ON public.sf_partners
  FOR SELECT
  TO authenticated
  USING (
    user_id = auth.uid()
    AND status <> 'suspended'
    AND EXISTS (
      SELECT 1 FROM public.sf_profiles p
      WHERE p.user_id = auth.uid()
        AND p.is_active = true
    )
  );

REVOKE ALL ON TABLE public.sf_partners FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.sf_partners TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sf_partners TO service_role;

-- ============================================================================
-- TABLE 2: public.sf_seller_suborders
-- Purpose: Seller-isolated suborders split per order/seller with immutable
--          pricing/commission snapshots, acceptance SLA tracking, and
--          escalation/resolution audit fields. Zero customer PII columns.
-- Security: RLS enabled + strictly service_role-only grants so all Seller A/B
--           isolation, column allowlisting (`lib/customer-privacy.ts`), and
--           customer/admin views are enforced server-side.
-- ============================================================================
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
  pricing_model TEXT NOT NULL DEFAULT 'commission',
  agreed_seller_payout_total NUMERIC(12,2) NULL,
  platform_margin_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
  seller_funded_discount NUMERIC(12,2) NOT NULL DEFAULT 0,
  platform_funded_discount NUMERIC(12,2) NOT NULL DEFAULT 0,
  commission_rate_pct NUMERIC(5,2) NOT NULL DEFAULT 0 CHECK (commission_rate_pct >= 0 AND commission_rate_pct <= 100),
  commission_amount NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (commission_amount >= 0),
  eligible_commission_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
  commission_rule_source TEXT NOT NULL DEFAULT 'global_default',
  commission_rule_label TEXT NULL,
  gateway_fee_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
  refund_adjustment_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
  commission_refund_adjustment NUMERIC(12,2) NOT NULL DEFAULT 0,
  net_seller_payable NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (net_seller_payable >= 0),
  commission_snapshot_json JSONB NULL,
  payment_status TEXT NOT NULL DEFAULT 'paid',
  fulfillment_status TEXT NOT NULL DEFAULT 'confirmed',
  acceptance_status TEXT NOT NULL DEFAULT 'pending_acceptance',
  accepted_at TIMESTAMPTZ NULL,
  rejected_at TIMESTAMPTZ NULL,
  rejection_reason TEXT NULL,
  acceptance_deadline_at TIMESTAMPTZ NULL,
  escalated_to_admin_at TIMESTAMPTZ NULL,
  admin_attention_required BOOLEAN NOT NULL DEFAULT false,
  customer_delay_notified_at TIMESTAMPTZ NULL,
  admin_resolution_status TEXT NULL,
  admin_resolution_notes TEXT NULL,
  admin_resolved_at TIMESTAMPTZ NULL,
  admin_resolved_by UUID NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  settlement_status TEXT NOT NULL DEFAULT 'pending',
  settlement_id UUID NULL,
  settled_at TIMESTAMPTZ NULL,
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
  ADD COLUMN IF NOT EXISTS escalated_to_admin_at TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS admin_attention_required BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS customer_delay_notified_at TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS admin_resolution_status TEXT NULL,
  ADD COLUMN IF NOT EXISTS admin_resolution_notes TEXT NULL,
  ADD COLUMN IF NOT EXISTS admin_resolved_at TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS admin_resolved_by UUID NULL;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.sf_seller_suborders'::regclass
      AND conname = 'sf_seller_suborders_fulfillment_status_check'
  ) THEN
    ALTER TABLE public.sf_seller_suborders DROP CONSTRAINT sf_seller_suborders_fulfillment_status_check;
  END IF;
  ALTER TABLE public.sf_seller_suborders
    ADD CONSTRAINT sf_seller_suborders_fulfillment_status_check CHECK (
      fulfillment_status IN (
        'pending_acceptance', 'accepted', 'rejected', 'preparing',
        'confirmed', 'processing', 'packed', 'ready_to_ship',
        'shipped', 'out_for_delivery', 'delivered', 'cancelled'
      )
    );

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.sf_seller_suborders'::regclass
      AND conname = 'sf_seller_suborders_settlement_status_check'
  ) THEN
    ALTER TABLE public.sf_seller_suborders
      ADD CONSTRAINT sf_seller_suborders_settlement_status_check CHECK (
        settlement_status IN ('pending', 'eligible', 'processing', 'paid', 'failed', 'reversed')
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.sf_seller_suborders'::regclass
      AND conname = 'sf_seller_suborders_acceptance_status_check'
  ) THEN
    ALTER TABLE public.sf_seller_suborders
      ADD CONSTRAINT sf_seller_suborders_acceptance_status_check CHECK (
        acceptance_status IN ('pending_acceptance', 'accepted', 'rejected', 'expired', 'escalated', 'cancelled')
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.sf_seller_suborders'::regclass
      AND conname = 'sf_seller_suborders_admin_resolution_status_check'
  ) THEN
    ALTER TABLE public.sf_seller_suborders
      ADD CONSTRAINT sf_seller_suborders_admin_resolution_status_check CHECK (
        admin_resolution_status IS NULL
        OR admin_resolution_status IN (
          'contacted_seller', 'reassigned', 'manual_refund_review', 'resolved'
        )
      );
  END IF;
END
$$;

CREATE INDEX IF NOT EXISTS idx_sf_seller_suborders_seller_created
  ON public.sf_seller_suborders (seller_user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_sf_seller_suborders_order
  ON public.sf_seller_suborders (order_id);

CREATE INDEX IF NOT EXISTS idx_sf_seller_suborders_status_created
  ON public.sf_seller_suborders (fulfillment_status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_sf_seller_suborders_settlement
  ON public.sf_seller_suborders (seller_user_id, settlement_status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_sf_seller_suborders_acceptance
  ON public.sf_seller_suborders (seller_user_id, acceptance_status, acceptance_deadline_at);

CREATE INDEX IF NOT EXISTS idx_sf_seller_suborders_pending_escalation
  ON public.sf_seller_suborders (acceptance_deadline_at, created_at)
  WHERE acceptance_status = 'pending_acceptance';

CREATE INDEX IF NOT EXISTS idx_sf_seller_suborders_admin_attention
  ON public.sf_seller_suborders (escalated_to_admin_at DESC NULLS LAST, created_at DESC)
  WHERE admin_attention_required = true;

ALTER TABLE public.sf_seller_suborders ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS sf_seller_suborders_admin_all ON public.sf_seller_suborders;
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

-- Defense-in-depth policy: approved, active partners only (zero suspended access)
DROP POLICY IF EXISTS sf_seller_suborders_partner_select_own ON public.sf_seller_suborders;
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
      SELECT 1 FROM public.sf_partners sp
      WHERE sp.user_id = auth.uid()
        AND sp.status = 'approved'
        AND sp.allow_login = true
    )
  );

-- Strictly service_role-only grants: all API reads go through Next.js server routes
REVOKE ALL ON TABLE public.sf_seller_suborders FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sf_seller_suborders TO service_role;

-- ============================================================================
-- TABLE 3: public.sf_partner_settlements
-- Purpose: Partner payout settlement batches with idempotency keys, deductions,
--          gateway fees, commission totals, and Admin authorization records.
-- Security: RLS enabled. Admins have full access; approved active partners
--           may read ONLY their own settlements (zero write grants).
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.sf_partner_settlements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key TEXT NULL,
  partner_user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  partner_id UUID NULL REFERENCES public.sf_partners(id) ON DELETE SET NULL,
  period_start DATE NOT NULL,
  period_end DATE NOT NULL,
  eligible_orders_count INTEGER NOT NULL DEFAULT 0,
  gross_sales NUMERIC(12,2) NOT NULL DEFAULT 0,
  refund_deductions NUMERIC(12,2) NOT NULL DEFAULT 0,
  cancellation_adjustments NUMERIC(12,2) NOT NULL DEFAULT 0,
  seller_funded_discounts NUMERIC(12,2) NOT NULL DEFAULT 0,
  platform_funded_discounts NUMERIC(12,2) NOT NULL DEFAULT 0,
  gateway_fees NUMERIC(12,2) NOT NULL DEFAULT 0,
  commission_rate_pct NUMERIC(5,2) NOT NULL DEFAULT 15.00,
  commission_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
  net_payable NUMERIC(12,2) NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending_approval',
  payout_provider TEXT NULL,
  provider_evidence JSONB NULL,
  failure_reason TEXT NULL,
  suborder_ids UUID[] NULL,
  authorized_by UUID NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  authorized_at TIMESTAMPTZ NULL,
  payout_reference TEXT NULL,
  notes TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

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
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.sf_partner_settlements'::regclass
      AND conname = 'sf_partner_settlements_status_check'
  ) THEN
    ALTER TABLE public.sf_partner_settlements DROP CONSTRAINT sf_partner_settlements_status_check;
  END IF;
  ALTER TABLE public.sf_partner_settlements
    ADD CONSTRAINT sf_partner_settlements_status_check CHECK (
      status IN (
        'pending', 'eligible', 'processing', 'paid', 'failed', 'reversed',
        'draft', 'pending_approval', 'approved', 'on_hold', 'cancelled'
      )
    );
END
$$;

CREATE INDEX IF NOT EXISTS idx_sf_partner_settlements_partner_created
  ON public.sf_partner_settlements (partner_user_id, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS idx_sf_partner_settlements_idempotency_unique
  ON public.sf_partner_settlements (idempotency_key)
  WHERE idempotency_key IS NOT NULL;

-- Safe optional FK from sf_seller_suborders.settlement_id -> sf_partner_settlements(id)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.sf_seller_suborders'::regclass
      AND conname = 'sf_seller_suborders_settlement_id_fkey'
  ) THEN
    ALTER TABLE public.sf_seller_suborders
      ADD CONSTRAINT sf_seller_suborders_settlement_id_fkey
      FOREIGN KEY (settlement_id)
      REFERENCES public.sf_partner_settlements(id)
      ON DELETE SET NULL;
  END IF;
END
$$;

ALTER TABLE public.sf_partner_settlements ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS sf_partner_settlements_admin_all ON public.sf_partner_settlements;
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

DROP POLICY IF EXISTS sf_partner_settlements_self_read ON public.sf_partner_settlements;
CREATE POLICY sf_partner_settlements_self_read
  ON public.sf_partner_settlements
  FOR SELECT
  TO authenticated
  USING (
    partner_user_id = auth.uid()
    AND EXISTS (
      SELECT 1 FROM public.sf_profiles p
      WHERE p.user_id = auth.uid()
        AND p.is_active = true
    )
    AND EXISTS (
      SELECT 1 FROM public.sf_partners sp
      WHERE sp.user_id = auth.uid()
        AND sp.status = 'approved'
        AND sp.allow_login = true
    )
  );

REVOKE ALL ON TABLE public.sf_partner_settlements FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.sf_partner_settlements TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sf_partner_settlements TO service_role;

-- ============================================================================
-- TABLE 4: public.sf_refunds
-- Purpose: Idempotent Razorpay refund ledger tracking full/partial refunds,
--          failure retries, and payment/order references.
-- Security: RLS enabled + strictly service_role-only (zero client grants).
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.sf_refunds (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key TEXT NOT NULL UNIQUE,
  order_id TEXT NULL,
  user_id UUID NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  razorpay_order_id TEXT NULL,
  razorpay_payment_id TEXT NOT NULL,
  razorpay_refund_id TEXT NULL,
  scenario TEXT NOT NULL CHECK (
    scenario IN (
      'payment_captured_order_failed',
      'customer_pre_dispatch_cancel',
      'admin_manual_full',
      'admin_manual_partial'
    )
  ),
  reason TEXT NOT NULL,
  amount_rupees NUMERIC(12,2) NOT NULL CHECK (amount_rupees > 0),
  amount_paise INTEGER NOT NULL CHECK (amount_paise > 0),
  captured_amount_paise INTEGER NOT NULL DEFAULT 0,
  is_partial BOOLEAN NOT NULL DEFAULT false,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (
    status IN ('pending', 'initiated', 'processed', 'failed')
  ),
  speed_requested TEXT DEFAULT 'normal',
  speed_processed TEXT NULL,
  error_message TEXT NULL,
  retry_count INTEGER NOT NULL DEFAULT 0,
  initiated_by UUID NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  processed_at TIMESTAMPTZ NULL
);

CREATE INDEX IF NOT EXISTS sf_refunds_payment_id_idx
  ON public.sf_refunds (razorpay_payment_id);

CREATE INDEX IF NOT EXISTS sf_refunds_order_id_idx
  ON public.sf_refunds (order_id);

CREATE INDEX IF NOT EXISTS sf_refunds_razorpay_refund_id_idx
  ON public.sf_refunds (razorpay_refund_id);

CREATE INDEX IF NOT EXISTS sf_refunds_status_idx
  ON public.sf_refunds (status, created_at DESC);

ALTER TABLE public.sf_refunds ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS sf_refunds_admin_all ON public.sf_refunds;
CREATE POLICY sf_refunds_admin_all
  ON public.sf_refunds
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

REVOKE ALL ON TABLE public.sf_refunds FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sf_refunds TO service_role;

-- ============================================================================
-- TABLE 5: public.sf_seller_price_submissions
-- Purpose: Seller product cost/payout/price negotiation submissions reviewed
--          by Admin under commission or admin_final_price models.
-- Security: RLS enabled. Admins manage all; approved active sellers read ONLY
--           their own submissions (zero client write grants).
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.sf_seller_price_submissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  seller_user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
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
  packaging_cost NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (packaging_cost >= 0),
  min_acceptable_payout NUMERIC(12,2) NOT NULL CHECK (min_acceptable_payout > 0),
  seller_suggested_price NUMERIC(12,2) NOT NULL CHECK (seller_suggested_price > 0),
  available_stock INTEGER NOT NULL DEFAULT 0 CHECK (available_stock >= 0),
  prep_dispatch_hours INTEGER NOT NULL DEFAULT 24 CHECK (prep_dispatch_hours > 0),
  pricing_model TEXT NOT NULL DEFAULT 'admin_final_price' CHECK (
    pricing_model IN ('commission', 'admin_final_price')
  ),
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
  reviewed_by UUID NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ NULL,
  seller_responded_at TIMESTAMPTZ NULL,
  approved_terms_snapshot JSONB NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.sf_seller_price_submissions
  ADD COLUMN IF NOT EXISTS packaging_cost NUMERIC(12,2) NOT NULL DEFAULT 0;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.sf_seller_price_submissions'::regclass
      AND conname = 'sf_seller_price_submissions_packaging_cost_nonnegative'
  ) THEN
    ALTER TABLE public.sf_seller_price_submissions
      ADD CONSTRAINT sf_seller_price_submissions_packaging_cost_nonnegative
      CHECK (packaging_cost >= 0);
  END IF;
END
$$;

CREATE INDEX IF NOT EXISTS idx_sf_seller_price_submissions_seller
  ON public.sf_seller_price_submissions (seller_user_id, status, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_sf_seller_price_submissions_status
  ON public.sf_seller_price_submissions (status, updated_at DESC);

ALTER TABLE public.sf_seller_price_submissions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS sf_seller_price_submissions_admin_all ON public.sf_seller_price_submissions;
CREATE POLICY sf_seller_price_submissions_admin_all
  ON public.sf_seller_price_submissions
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

DROP POLICY IF EXISTS sf_seller_price_submissions_seller_select_own ON public.sf_seller_price_submissions;
CREATE POLICY sf_seller_price_submissions_seller_select_own
  ON public.sf_seller_price_submissions
  FOR SELECT
  TO authenticated
  USING (
    seller_user_id = auth.uid()
    AND EXISTS (
      SELECT 1 FROM public.sf_profiles p
      WHERE p.user_id = auth.uid()
        AND p.is_active = true
    )
    AND EXISTS (
      SELECT 1 FROM public.sf_partners sp
      WHERE sp.user_id = auth.uid()
        AND sp.status = 'approved'
        AND sp.allow_login = true
    )
  );

REVOKE ALL ON TABLE public.sf_seller_price_submissions FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.sf_seller_price_submissions TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sf_seller_price_submissions TO service_role;

-- ============================================================================
-- TABLE 6: public.sf_partner_documents
-- Purpose: Private KYC document metadata (Aadhaar, PAN, Shop/FSSAI/GST)
--          referencing private Storage objects (`sf-partner-kyc-private`).
-- Security: RLS enabled. Admins review all; non-suspended partners with
--           `allow_document_submission = true` may read ONLY their own rows.
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.sf_partner_documents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id UUID NULL REFERENCES public.sf_partners(id) ON DELETE SET NULL,
  partner_user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  document_type TEXT NOT NULL CHECK (
    document_type IN (
      'aadhaar_card',
      'pan_card',
      'shop_licence',
      'fssai_licence',
      'gst_certificate'
    )
  ),
  is_mandatory BOOLEAN NOT NULL DEFAULT false,
  storage_bucket TEXT NOT NULL DEFAULT 'sf-partner-kyc-private',
  storage_path TEXT NOT NULL,
  original_filename TEXT NOT NULL,
  mime_type TEXT NOT NULL CHECK (
    mime_type IN ('application/pdf', 'image/jpeg', 'image/png')
  ),
  file_size_bytes INTEGER NOT NULL CHECK (file_size_bytes > 0 AND file_size_bytes <= 5242880),
  masked_reference TEXT NULL,
  verification_status TEXT NOT NULL DEFAULT 'uploaded' CHECK (
    verification_status IN (
      'not_uploaded',
      'uploaded',
      'under_review',
      'verified',
      'rejected'
    )
  ),
  admin_notes TEXT NULL,
  rejection_reason TEXT NULL,
  reviewed_by UUID NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ NULL,
  retention_delete_after TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT sf_partner_documents_user_doc_unique UNIQUE (partner_user_id, document_type)
);

CREATE INDEX IF NOT EXISTS idx_sf_partner_documents_user
  ON public.sf_partner_documents (partner_user_id, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_sf_partner_documents_status
  ON public.sf_partner_documents (verification_status, updated_at DESC);

ALTER TABLE public.sf_partner_documents ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS sf_partner_documents_partner_read_own ON public.sf_partner_documents;
CREATE POLICY sf_partner_documents_partner_read_own
  ON public.sf_partner_documents
  FOR SELECT
  TO authenticated
  USING (
    auth.uid() = partner_user_id
    AND EXISTS (
      SELECT 1 FROM public.sf_profiles p
      WHERE p.user_id = auth.uid()
        AND p.is_active = true
    )
    AND EXISTS (
      SELECT 1 FROM public.sf_partners sp
      WHERE sp.user_id = auth.uid()
        AND sp.status <> 'suspended'
        AND sp.allow_document_submission = true
    )
  );

DROP POLICY IF EXISTS sf_partner_documents_admin_all ON public.sf_partner_documents;
CREATE POLICY sf_partner_documents_admin_all
  ON public.sf_partner_documents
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

REVOKE ALL ON TABLE public.sf_partner_documents FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.sf_partner_documents TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sf_partner_documents TO service_role;

-- ============================================================================
-- TABLE 7: public.sf_shipments
-- Purpose: Shiprocket live shipment records, AWB assignments, pickup tokens,
--          tracking snapshots, and label/cancellation JSONB metadata.
-- Security: RLS enabled + strictly service_role-only (zero client grants).
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.sf_shipments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id TEXT NOT NULL UNIQUE,
  provider TEXT NOT NULL DEFAULT 'shiprocket',
  shiprocket_order_id TEXT NULL,
  shiprocket_shipment_id TEXT NULL,
  awb_code TEXT NULL,
  courier_name TEXT NULL,
  courier_company_id INTEGER NULL,
  status TEXT NOT NULL DEFAULT 'created',
  current_tracking_status TEXT NULL,
  tracking_url TEXT NULL,
  pickup_scheduled_at TIMESTAMPTZ NULL,
  pickup_token_number TEXT NULL,
  last_tracked_at TIMESTAMPTZ NULL,
  raw_create_response JSONB NULL,
  tracking_payload JSONB NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS sf_shipments_awb_idx
  ON public.sf_shipments (awb_code);

CREATE INDEX IF NOT EXISTS sf_shipments_status_idx
  ON public.sf_shipments (status, updated_at DESC);

ALTER TABLE public.sf_shipments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS sf_shipments_admin_all ON public.sf_shipments;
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

-- ============================================================================
-- TABLE 8: public.sf_referrals
-- Purpose: Referral attribution records linking referrer -> referred user,
--          first qualifying order, eligibility window, and fraud risk flags.
-- Security: RLS enabled + strictly service_role-only grants (defense-in-depth
--           participant & admin policies retained).
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.sf_referrals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  referrer_user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  referred_user_id UUID NOT NULL UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE,
  referral_code TEXT NOT NULL,
  referrer_type TEXT NOT NULL CHECK (
    referrer_type IN ('customer', 'business_partner', 'retailer')
  ),
  status TEXT NOT NULL DEFAULT 'REGISTERED' CHECK (
    status IN (
      'REGISTERED',
      'PENDING',
      'AVAILABLE',
      'REDEEMED',
      'REVERSED',
      'EXPIRED',
      'CANCELLED'
    )
  ),
  first_order_id TEXT NULL UNIQUE,
  first_order_amount_paise BIGINT NULL CHECK (first_order_amount_paise IS NULL OR first_order_amount_paise >= 0),
  first_order_eligible_paise BIGINT NULL CHECK (first_order_eligible_paise IS NULL OR first_order_eligible_paise >= 0),
  first_order_paid_at TIMESTAMPTZ NULL,
  delivered_at TIMESTAMPTZ NULL,
  eligibility_ends_at TIMESTAMPTZ NULL,
  reward_amount_paise BIGINT NOT NULL DEFAULT 0 CHECK (reward_amount_paise >= 0),
  welcome_reward_paise BIGINT NOT NULL DEFAULT 0 CHECK (welcome_reward_paise >= 0),
  reversal_reason TEXT NULL,
  risk_flags JSONB NOT NULL DEFAULT '[]'::jsonb,
  attribution_source TEXT NOT NULL DEFAULT 'register_link',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT sf_referrals_no_self_referral CHECK (referrer_user_id <> referred_user_id)
);

CREATE INDEX IF NOT EXISTS idx_sf_referrals_referrer_created
  ON public.sf_referrals (referrer_user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_sf_referrals_status_eligibility
  ON public.sf_referrals (status, eligibility_ends_at);

CREATE INDEX IF NOT EXISTS idx_sf_referrals_type_status
  ON public.sf_referrals (referrer_type, status, created_at DESC);

ALTER TABLE public.sf_referrals ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS sf_referrals_participant_select ON public.sf_referrals;
CREATE POLICY sf_referrals_participant_select
  ON public.sf_referrals
  FOR SELECT
  TO authenticated
  USING (auth.uid() = referrer_user_id OR auth.uid() = referred_user_id);

DROP POLICY IF EXISTS sf_referrals_admin_all ON public.sf_referrals;
CREATE POLICY sf_referrals_admin_all
  ON public.sf_referrals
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

REVOKE ALL ON TABLE public.sf_referrals FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sf_referrals TO service_role;

-- ============================================================================
-- TABLE 9: public.sf_reward_ledger
-- Purpose: Strictly immutable append-only financial rewards ledger (credits,
--          redemptions, restorations, reversals, expiries, admin adjustments).
-- Security: RLS enabled + BEFORE UPDATE/DELETE/TRUNCATE immutability triggers
--           + SELECT-only for authenticated (owner/admin) + strictly SELECT,
--           INSERT ONLY for service_role (no UPDATE/DELETE/TRUNCATE grants).
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.sf_reward_ledger (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  transaction_code TEXT NOT NULL UNIQUE,
  idempotency_key TEXT NOT NULL UNIQUE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  referral_id UUID NULL REFERENCES public.sf_referrals(id) ON DELETE SET NULL,
  referrer_user_id UUID NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  referred_user_id UUID NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  order_id TEXT NULL,
  razorpay_order_id TEXT NULL,
  entry_type TEXT NOT NULL CHECK (
    entry_type IN (
      'REFERRAL_BONUS',
      'WELCOME_REWARD',
      'CHECKOUT_REDEMPTION',
      'REDEMPTION_RESTORE',
      'PARTIAL_REFUND_ADJUSTMENT',
      'REVERSAL',
      'EXPIRY',
      'ADMIN_CREDIT',
      'ADMIN_DEBIT'
    )
  ),
  direction TEXT NOT NULL CHECK (direction IN ('CREDIT', 'DEBIT')),
  amount_paise BIGINT NOT NULL CHECK (amount_paise > 0),
  amount_rupees NUMERIC(12,2) GENERATED ALWAYS AS (ROUND((amount_paise::numeric / 100.0), 2)) STORED,
  status TEXT NOT NULL CHECK (
    status IN (
      'PENDING',
      'AVAILABLE',
      'REDEEMED',
      'REVERSED',
      'EXPIRED',
      'CANCELLED'
    )
  ),
  available_at TIMESTAMPTZ NULL,
  redeemed_at TIMESTAMPTZ NULL,
  reversed_at TIMESTAMPTZ NULL,
  expires_at TIMESTAMPTZ NULL,
  reversal_reason TEXT NULL,
  notes TEXT NULL,
  actor_user_id UUID NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sf_reward_ledger_user_status
  ON public.sf_reward_ledger (user_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_sf_reward_ledger_order
  ON public.sf_reward_ledger (order_id)
  WHERE order_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_sf_reward_ledger_referral
  ON public.sf_reward_ledger (referral_id)
  WHERE referral_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_sf_reward_ledger_pending_release
  ON public.sf_reward_ledger (status, available_at)
  WHERE status = 'PENDING';

CREATE INDEX IF NOT EXISTS idx_sf_reward_ledger_expiry
  ON public.sf_reward_ledger (status, expires_at)
  WHERE status = 'AVAILABLE' AND expires_at IS NOT NULL;

CREATE OR REPLACE FUNCTION public.sf_block_reward_ledger_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'public.sf_reward_ledger is an immutable append-only financial ledger; % operations are forbidden. Insert a new reversal or adjustment entry instead.', TG_OP;
END;
$$;

REVOKE ALL ON FUNCTION public.sf_block_reward_ledger_mutation() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sf_block_reward_ledger_mutation() TO service_role;

DROP TRIGGER IF EXISTS trg_sf_reward_ledger_no_delete ON public.sf_reward_ledger;
DROP TRIGGER IF EXISTS trg_sf_reward_ledger_immutable ON public.sf_reward_ledger;
CREATE TRIGGER trg_sf_reward_ledger_immutable
  BEFORE UPDATE OR DELETE ON public.sf_reward_ledger
  FOR EACH ROW EXECUTE FUNCTION public.sf_block_reward_ledger_mutation();

DROP TRIGGER IF EXISTS trg_sf_reward_ledger_no_truncate ON public.sf_reward_ledger;
CREATE TRIGGER trg_sf_reward_ledger_no_truncate
  BEFORE TRUNCATE ON public.sf_reward_ledger
  FOR EACH STATEMENT EXECUTE FUNCTION public.sf_block_reward_ledger_mutation();

ALTER TABLE public.sf_reward_ledger ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS sf_reward_ledger_owner_select ON public.sf_reward_ledger;
CREATE POLICY sf_reward_ledger_owner_select
  ON public.sf_reward_ledger
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS sf_reward_ledger_admin_all ON public.sf_reward_ledger;
CREATE POLICY sf_reward_ledger_admin_all
  ON public.sf_reward_ledger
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

REVOKE ALL ON TABLE public.sf_reward_ledger FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.sf_reward_ledger TO authenticated;
GRANT SELECT, INSERT ON TABLE public.sf_reward_ledger TO service_role;

-- ============================================================================
-- TABLE 10: public.sf_partner_order_alerts
-- Purpose: Real-time new-order alerts, acceptance timeout escalations, and
--          rejection alerts for Partners and Admins (zero customer PII).
-- Security: RLS enabled. Admins access all; ONLY approved, active partners
--           receive Realtime SELECT events for their own `recipient_user_id`
--           (required by `components/partner/PartnerOrderAlertBar.tsx`).
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.sf_partner_order_alerts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key TEXT NOT NULL UNIQUE,
  order_id TEXT NOT NULL,
  suborder_id UUID NULL REFERENCES public.sf_seller_suborders(id) ON DELETE SET NULL,
  recipient_user_id UUID NULL REFERENCES auth.users(id) ON DELETE SET NULL,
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
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sf_partner_order_alerts_recipient
  ON public.sf_partner_order_alerts (recipient_user_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_sf_partner_order_alerts_order
  ON public.sf_partner_order_alerts (order_id, recipient_role);

ALTER TABLE public.sf_partner_order_alerts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS sf_partner_order_alerts_admin_all ON public.sf_partner_order_alerts;
CREATE POLICY sf_partner_order_alerts_admin_all
  ON public.sf_partner_order_alerts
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

DROP POLICY IF EXISTS sf_partner_order_alerts_partner_select_own ON public.sf_partner_order_alerts;
CREATE POLICY sf_partner_order_alerts_partner_select_own
  ON public.sf_partner_order_alerts
  FOR SELECT
  TO authenticated
  USING (
    recipient_role = 'partner'
    AND recipient_user_id = auth.uid()
    AND EXISTS (
      SELECT 1 FROM public.sf_profiles p
      WHERE p.user_id = auth.uid()
        AND p.is_active = true
    )
    AND EXISTS (
      SELECT 1 FROM public.sf_partners sp
      WHERE sp.user_id = auth.uid()
        AND sp.status = 'approved'
        AND sp.allow_login = true
    )
  );

REVOKE ALL ON TABLE public.sf_partner_order_alerts FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.sf_partner_order_alerts TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sf_partner_order_alerts TO service_role;

-- Privilege-safe Supabase Realtime publication registration for PartnerOrderAlertBar
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = 'sf_partner_order_alerts'
    ) THEN
      BEGIN
        ALTER PUBLICATION supabase_realtime ADD TABLE public.sf_partner_order_alerts;
      EXCEPTION
        WHEN insufficient_privilege THEN
          RAISE NOTICE '[REALTIME] Insufficient privileges to alter publication supabase_realtime; enable Realtime for public.sf_partner_order_alerts in Supabase Dashboard -> Database -> Replication.';
      END;
    END IF;
  END IF;
END
$$;

-- ============================================================================
-- TABLE 11: public.sf_notification_events
-- Purpose: Outbound email/notification delivery audit & idempotency log used
--          by `lib/notifications.ts` (Resend dispatch & duplicate prevention).
-- Security: RLS enabled + strictly service_role-only (zero client grants).
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.sf_notification_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_type TEXT NOT NULL,
  order_id TEXT NULL,
  user_id UUID NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  channel TEXT NOT NULL,
  recipient TEXT NULL,
  subject TEXT NULL,
  status TEXT NOT NULL,
  provider TEXT NULL,
  provider_message_id TEXT NULL,
  error_message TEXT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS sf_notification_events_created_idx
  ON public.sf_notification_events (created_at DESC);

CREATE INDEX IF NOT EXISTS sf_notification_events_order_idx
  ON public.sf_notification_events (order_id);

CREATE INDEX IF NOT EXISTS sf_notification_events_idempotency_idx
  ON public.sf_notification_events ((metadata->>'idempotency_key'))
  WHERE metadata ? 'idempotency_key';

ALTER TABLE public.sf_notification_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS sf_notification_events_admin_all ON public.sf_notification_events;
CREATE POLICY sf_notification_events_admin_all
  ON public.sf_notification_events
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

REVOKE ALL ON TABLE public.sf_notification_events FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sf_notification_events TO service_role;

-- ============================================================================
-- TABLE 12: public.sf_push_subscriptions
-- Purpose: Web Push endpoint & encryption keys (p256dh, auth_secret) bound to
--          an authenticated partner/admin user for background order alerts.
-- Security: RLS enabled + FK to auth.users(id) + strictly service_role-only
--           grants (all register/unregister requests verified via API route).
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.sf_push_subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('business_partner', 'admin')),
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth_secret TEXT NOT NULL,
  user_agent TEXT NULL,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sf_push_subscriptions_user_active
  ON public.sf_push_subscriptions (user_id, is_active);

ALTER TABLE public.sf_push_subscriptions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS sf_push_subscriptions_owner_select ON public.sf_push_subscriptions;
CREATE POLICY sf_push_subscriptions_owner_select
  ON public.sf_push_subscriptions
  FOR SELECT
  TO authenticated
  USING (
    auth.uid() = user_id
    AND EXISTS (
      SELECT 1 FROM public.sf_profiles p
      WHERE p.user_id = auth.uid()
        AND p.is_active = true
    )
  );

DROP POLICY IF EXISTS sf_push_subscriptions_admin_all ON public.sf_push_subscriptions;
CREATE POLICY sf_push_subscriptions_admin_all
  ON public.sf_push_subscriptions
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

REVOKE ALL ON TABLE public.sf_push_subscriptions FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sf_push_subscriptions TO service_role;

COMMIT;

-- Refresh PostgREST schema cache so all 12 tables are immediately visible to APIs
NOTIFY pgrst, 'reload schema';
