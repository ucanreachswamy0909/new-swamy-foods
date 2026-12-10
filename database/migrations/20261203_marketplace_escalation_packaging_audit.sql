-- ============================================================================
-- SWAMY FOODS — Additive Marketplace Hardening Migration (2026-12-03)
-- ============================================================================
-- Strictly additive & idempotent migration for:
--   1. Seller Suborder 15-Minute Timeout Escalation, Customer Delay Idempotency
--      & Admin Attention Resolution tracking (`public.sf_seller_suborders`).
--   2. Optional Packaging Cost per unit on Seller Price Submissions
--      (`public.sf_seller_price_submissions`).
--   3. Targeted partial indexes for fast timeout escalation sweeps & Admin
--      Seller Activity Monitoring (`public.sf_partner_activity_logs`).
--
-- SAFETY GUARANTEES:
--   - Does NOT drop, rename, or alter existing columns or data.
--   - Does NOT weaken Row Level Security (RLS).
--   - Safe to re-run multiple times (IF NOT EXISTS guards everywhere).
--   - DO NOT run automatically without explicit Admin approval on production.
-- ============================================================================

BEGIN;

-- 1. Escalated Orders (`ADMIN ATTENTION REQUIRED`) & Customer Delay Idempotency
ALTER TABLE IF EXISTS public.sf_seller_suborders
  ADD COLUMN IF NOT EXISTS admin_attention_required BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS customer_delay_notified_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS admin_resolution_status TEXT,
  ADD COLUMN IF NOT EXISTS admin_resolution_notes TEXT,
  ADD COLUMN IF NOT EXISTS admin_resolved_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS admin_resolved_by UUID;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.tables
    WHERE table_schema = 'public'
      AND table_name = 'sf_seller_suborders'
  ) AND NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'sf_seller_suborders_admin_resolution_status_check'
  ) THEN
    ALTER TABLE public.sf_seller_suborders
      ADD CONSTRAINT sf_seller_suborders_admin_resolution_status_check
      CHECK (
        admin_resolution_status IS NULL
        OR admin_resolution_status IN (
          'contacted_seller',
          'reassigned',
          'manual_refund_review',
          'resolved'
        )
      );
  END IF;
END $$;

-- Partial index for fast 15-minute acceptance timeout sweeps (pending non-first-party suborders)
CREATE INDEX IF NOT EXISTS idx_sf_seller_suborders_pending_timeout_sweep
  ON public.sf_seller_suborders (acceptance_deadline_at, created_at)
  WHERE is_first_party = FALSE AND acceptance_status = 'pending_acceptance';

-- Partial index for fast Admin Escalated Orders / Admin Attention queue queries
CREATE INDEX IF NOT EXISTS idx_sf_seller_suborders_admin_attention
  ON public.sf_seller_suborders (escalated_to_admin_at DESC NULLS LAST, created_at DESC)
  WHERE admin_attention_required = TRUE OR acceptance_status IN ('escalated', 'rejected');

-- 2. Optional Packaging Cost on Seller Price Submissions
ALTER TABLE IF EXISTS public.sf_seller_price_submissions
  ADD COLUMN IF NOT EXISTS packaging_cost NUMERIC(12, 2) NOT NULL DEFAULT 0;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.tables
    WHERE table_schema = 'public'
      AND table_name = 'sf_seller_price_submissions'
  ) AND NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'sf_seller_price_submissions_packaging_cost_nonnegative'
  ) THEN
    ALTER TABLE public.sf_seller_price_submissions
      ADD CONSTRAINT sf_seller_price_submissions_packaging_cost_nonnegative
      CHECK (packaging_cost >= 0);
  END IF;
END $$;

-- 3. Helpful composite index for Seller Activity Monitoring (Admin timeline queries)
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.tables
    WHERE table_schema = 'public'
      AND table_name = 'sf_partner_activity_logs'
  ) THEN
    CREATE INDEX IF NOT EXISTS idx_sf_partner_activity_logs_partner_created
      ON public.sf_partner_activity_logs (partner_user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_sf_partner_activity_logs_event_created
      ON public.sf_partner_activity_logs (event_type, created_at DESC);
  END IF;
END $$;

COMMIT;
