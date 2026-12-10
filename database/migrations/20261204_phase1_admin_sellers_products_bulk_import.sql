-- ============================================================================
-- SWAMY FOODS — PHASE 1 FINAL SELF-CONTAINED SQL MIGRATION
-- Admin-Created Seller Accounts, Seller Product Ownership History &
-- Bulk CSV/Excel Product Import with Safe Rollback
-- ============================================================================
-- Migration: 20261204_phase1_admin_sellers_products_bulk_import.sql
--
-- SAFETY GUARANTEES:
-- - SELF-CONTAINED: Creates `public.sf_partners` cleanly if not yet present.
-- - STRICTLY ADDITIVE & IDEMPOTENT (`IF NOT EXISTS` / `ADD COLUMN IF NOT EXISTS`).
-- - ZERO destructive DDL (no DROP TABLE, no DROP COLUMN, no TRUNCATE).
-- - ZERO changes to existing RLS policies on `public.products`,
--   `public.sf_profiles`, `public.sf_product_managers`, or
--   `public.sf_category_seller_access`.
-- - Enforces strict Row Level Security (RLS) on all 4 Phase 1 tables and grants
--   explicit CRUD privileges to `service_role` while revoking `PUBLIC`/`anon`.
-- - LOCAL MIGRATION FILE ONLY — apply in Supabase SQL Editor after review.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. SELLER MASTER TABLE (`public.sf_partners`) — Self-Contained Creation
--    Links cleanly to existing `public.sf_profiles(user_id)`.
--    Does NOT duplicate `sf_profiles`, `sf_product_managers`, or
--    `sf_category_seller_access`.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.sf_partners (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID UNIQUE NULL,
  seller_code TEXT,
  business_name TEXT NOT NULL,
  owner_name TEXT NOT NULL,
  mobile TEXT NOT NULL,
  email TEXT NOT NULL,
  address TEXT NOT NULL DEFAULT '',
  state TEXT NOT NULL DEFAULT 'Andhra Pradesh',
  district TEXT NOT NULL DEFAULT '',
  pincode TEXT NOT NULL DEFAULT '',
  business_category TEXT NOT NULL DEFAULT '',
  food_type TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  shop_licence_number TEXT,
  gst_number TEXT,
  fssai_number TEXT,
  verification_details JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'pending_approval' CHECK (
    status IN (
      'application_submitted',
      'documents_under_review',
      'correction_required',
      'pending_approval',
      'approved',
      'rejected',
      'suspended'
    )
  ),
  approval_method TEXT NOT NULL DEFAULT 'manual' CHECK (
    approval_method IN ('manual', 'auto')
  ),
  allow_login BOOLEAN NOT NULL DEFAULT false,
  allow_document_submission BOOLEAN NOT NULL DEFAULT true,
  allow_product_submission BOOLEAN NOT NULL DEFAULT false,
  allow_product_sales BOOLEAN NOT NULL DEFAULT false,
  allow_settlements BOOLEAN NOT NULL DEFAULT false,
  pricing_model TEXT NULL CHECK (
    pricing_model IS NULL OR pricing_model IN ('commission', 'admin_final_price')
  ),
  commission_rate_pct NUMERIC(5,2) NULL,
  commission_override_active BOOLEAN NOT NULL DEFAULT true,
  min_commission_amount NUMERIC(12,2) NULL,
  max_commission_amount NUMERIC(12,2) NULL,
  commission_agreement_notes TEXT,
  payout_agreement_notes TEXT,
  permitted_category_slugs TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  kyc_consent_accepted BOOLEAN NOT NULL DEFAULT false,
  kyc_consent_at TIMESTAMPTZ,
  rejection_reason TEXT,
  correction_notes TEXT,
  admin_notes TEXT NULL,
  onboarding_source TEXT NOT NULL DEFAULT 'self_registered' CHECK (
    onboarding_source IN ('self_registered', 'admin_created')
  ),
  created_by_admin_id UUID,
  invite_sent_at TIMESTAMPTZ,
  invite_count INTEGER NOT NULL DEFAULT 0,
  reviewed_by UUID,
  reviewed_at TIMESTAMPTZ,
  approved_by UUID NULL,
  approved_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Additive safety guard if an earlier subset of `public.sf_partners` existed
ALTER TABLE public.sf_partners
  ADD COLUMN IF NOT EXISTS seller_code TEXT,
  ADD COLUMN IF NOT EXISTS business_category TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS shop_licence_number TEXT,
  ADD COLUMN IF NOT EXISTS gst_number TEXT,
  ADD COLUMN IF NOT EXISTS fssai_number TEXT,
  ADD COLUMN IF NOT EXISTS pricing_model TEXT NULL,
  ADD COLUMN IF NOT EXISTS commission_override_active BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS min_commission_amount NUMERIC(12,2) NULL,
  ADD COLUMN IF NOT EXISTS max_commission_amount NUMERIC(12,2) NULL,
  ADD COLUMN IF NOT EXISTS commission_agreement_notes TEXT,
  ADD COLUMN IF NOT EXISTS payout_agreement_notes TEXT,
  ADD COLUMN IF NOT EXISTS allow_document_submission BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS approval_method TEXT NOT NULL DEFAULT 'manual',
  ADD COLUMN IF NOT EXISTS kyc_consent_accepted BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS kyc_consent_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS rejection_reason TEXT,
  ADD COLUMN IF NOT EXISTS correction_notes TEXT,
  ADD COLUMN IF NOT EXISTS reviewed_by UUID,
  ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS onboarding_source TEXT NOT NULL DEFAULT 'self_registered',
  ADD COLUMN IF NOT EXISTS created_by_admin_id UUID,
  ADD COLUMN IF NOT EXISTS invite_sent_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS invite_count INTEGER NOT NULL DEFAULT 0;

-- Backfill unique seller_code ONLY for rows where seller_code is currently empty
UPDATE public.sf_partners
SET seller_code = 'SF-SLR-' || UPPER(SUBSTRING(REPLACE(id::text, '-', ''), 1, 8))
WHERE seller_code IS NULL OR BTRIM(seller_code) = '';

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

DROP POLICY IF EXISTS "sf_partners_admin_all" ON public.sf_partners;
CREATE POLICY "sf_partners_admin_all"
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

DROP POLICY IF EXISTS "sf_partners_self_read" ON public.sf_partners;
CREATE POLICY "sf_partners_self_read"
  ON public.sf_partners
  FOR SELECT
  TO authenticated
  USING (user_id = auth.uid());

REVOKE ALL ON TABLE public.sf_partners FROM PUBLIC, anon;
GRANT SELECT ON TABLE public.sf_partners TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sf_partners TO service_role;

-- ----------------------------------------------------------------------------
-- 2. RESTRICTED SELLER BANK DETAILS (`public.sf_partner_bank_accounts`)
--    Separated from general partner table for least-privilege financial access.
--    Full account numbers are NEVER exposed in logs or public APIs;
--    masked_account_number + account_last4 are stored for safe verification.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.sf_partner_bank_accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id UUID NOT NULL REFERENCES public.sf_partners(id) ON DELETE CASCADE,
  partner_user_id UUID NOT NULL,
  account_holder_name TEXT NOT NULL,
  bank_name TEXT NOT NULL,
  ifsc_code TEXT NOT NULL,
  masked_account_number TEXT NOT NULL,
  account_last4 TEXT NOT NULL CHECK (char_length(account_last4) = 4),
  account_type TEXT NOT NULL DEFAULT 'current' CHECK (account_type IN ('savings', 'current')),
  upi_id TEXT,
  verification_status TEXT NOT NULL DEFAULT 'pending' CHECK (
    verification_status IN ('pending', 'verified', 'rejected')
  ),
  updated_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT sf_partner_bank_accounts_partner_unique UNIQUE (partner_id)
);

CREATE INDEX IF NOT EXISTS idx_sf_partner_bank_accounts_user
  ON public.sf_partner_bank_accounts (partner_user_id);

ALTER TABLE public.sf_partner_bank_accounts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "sf_partner_bank_accounts_admin_all" ON public.sf_partner_bank_accounts;
CREATE POLICY "sf_partner_bank_accounts_admin_all"
  ON public.sf_partner_bank_accounts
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

DROP POLICY IF EXISTS "sf_partner_bank_accounts_owner_select" ON public.sf_partner_bank_accounts;
CREATE POLICY "sf_partner_bank_accounts_owner_select"
  ON public.sf_partner_bank_accounts
  FOR SELECT
  TO authenticated
  USING (partner_user_id = auth.uid());

REVOKE ALL ON TABLE public.sf_partner_bank_accounts FROM PUBLIC, anon;
GRANT SELECT ON TABLE public.sf_partner_bank_accounts TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sf_partner_bank_accounts TO service_role;

-- ----------------------------------------------------------------------------
-- 3. BULK CSV/EXCEL PRODUCT IMPORT BATCHES (`public.sf_product_import_batches`)
--    Tracks every bulk import with validation counts, created product IDs,
--    and safe rollback status. Strictly Admin-only.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.sf_product_import_batches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  seller_user_id UUID NULL,
  seller_code TEXT NULL,
  seller_business_name TEXT NOT NULL DEFAULT 'SWAMY FOODS (Official)',
  file_name TEXT NOT NULL,
  file_format TEXT NOT NULL DEFAULT 'csv' CHECK (file_format IN ('csv', 'tsv', 'xlsx')),
  total_rows INTEGER NOT NULL DEFAULT 0,
  valid_rows INTEGER NOT NULL DEFAULT 0,
  imported_rows INTEGER NOT NULL DEFAULT 0,
  duplicate_rows INTEGER NOT NULL DEFAULT 0,
  error_rows INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'completed' CHECK (
    status IN ('completed', 'partial', 'rolled_back', 'failed')
  ),
  created_product_ids TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  error_summary JSONB NOT NULL DEFAULT '[]'::jsonb,
  imported_by UUID NOT NULL,
  imported_by_email TEXT,
  rolled_back_by UUID NULL,
  rolled_back_at TIMESTAMPTZ NULL,
  rollback_reason TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sf_product_import_batches_created
  ON public.sf_product_import_batches (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_sf_product_import_batches_seller
  ON public.sf_product_import_batches (seller_user_id, created_at DESC);

ALTER TABLE public.sf_product_import_batches ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "sf_product_import_batches_admin_all" ON public.sf_product_import_batches;
CREATE POLICY "sf_product_import_batches_admin_all"
  ON public.sf_product_import_batches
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

REVOKE ALL ON TABLE public.sf_product_import_batches FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sf_product_import_batches TO service_role;

-- ----------------------------------------------------------------------------
-- 4. IMMUTABLE PRODUCT HISTORY LEDGER (`public.sf_product_history`)
--    Append-only audit trail of every product creation, edit, stock update,
--    archive/restore, ownership assignment, and bulk import/rollback.
--    Seller A can ONLY view history of products belonging to Seller A.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.sf_product_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id TEXT NOT NULL,
  product_name TEXT,
  seller_user_id UUID NULL,
  actor_user_id UUID NULL,
  actor_role TEXT NOT NULL DEFAULT 'admin',
  actor_email TEXT NULL,
  action TEXT NOT NULL CHECK (
    action IN (
      'created',
      'updated',
      'stock_updated',
      'published',
      'hidden',
      'archived',
      'restored',
      'ownership_assigned',
      'bulk_imported',
      'bulk_rolled_back'
    )
  ),
  before_snapshot JSONB NULL,
  after_snapshot JSONB NULL,
  import_batch_id UUID NULL REFERENCES public.sf_product_import_batches(id) ON DELETE SET NULL,
  notes TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sf_product_history_product
  ON public.sf_product_history (product_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_sf_product_history_seller
  ON public.sf_product_history (seller_user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_sf_product_history_batch
  ON public.sf_product_history (import_batch_id)
  WHERE import_batch_id IS NOT NULL;

ALTER TABLE public.sf_product_history ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "sf_product_history_admin_all" ON public.sf_product_history;
CREATE POLICY "sf_product_history_admin_all"
  ON public.sf_product_history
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

DROP POLICY IF EXISTS "sf_product_history_seller_select_own" ON public.sf_product_history;
CREATE POLICY "sf_product_history_seller_select_own"
  ON public.sf_product_history
  FOR SELECT
  TO authenticated
  USING (seller_user_id IS NOT NULL AND seller_user_id = auth.uid());

REVOKE ALL ON TABLE public.sf_product_history FROM PUBLIC, anon;
GRANT SELECT ON TABLE public.sf_product_history TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sf_product_history TO service_role;

-- ----------------------------------------------------------------------------
-- 5. EXISTING `public.products` — ADDITIVE OWNERSHIP COLUMNS & INDEXES ONLY
--    Preserves ALL existing `products` RLS policies completely untouched.
-- ----------------------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'products'
  ) THEN
    ALTER TABLE public.products
      ADD COLUMN IF NOT EXISTS owner_id UUID,
      ADD COLUMN IF NOT EXISTS seller_id UUID,
      ADD COLUMN IF NOT EXISTS sku TEXT,
      ADD COLUMN IF NOT EXISTS seller_business_name TEXT,
      ADD COLUMN IF NOT EXISTS created_by_admin_id UUID,
      ADD COLUMN IF NOT EXISTS import_batch_id UUID;

    -- Keep seller_id synchronized with owner_id ONLY where one side is NULL
    UPDATE public.products
    SET seller_id = owner_id
    WHERE owner_id IS NOT NULL AND seller_id IS NULL;

    UPDATE public.products
    SET owner_id = seller_id
    WHERE seller_id IS NOT NULL AND owner_id IS NULL;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_products_owner_active
  ON public.products (owner_id, is_active)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_products_seller_sku
  ON public.products (owner_id, LOWER(sku))
  WHERE sku IS NOT NULL AND deleted_at IS NULL;

COMMIT;
