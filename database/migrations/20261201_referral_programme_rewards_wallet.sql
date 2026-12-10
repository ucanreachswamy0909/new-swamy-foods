-- =============================================================================
-- SWAMY FOODS — COMPLETE REFERRAL PROGRAMME & STORE CREDIT REWARDS WALLET
--
-- Migration: 20261201_referral_programme_rewards_wallet.sql
--
-- IMPORTANT: PREPARE FOR REVIEW ONLY — DO NOT EXECUTE AUTOMATICALLY ON PRODUCTION.
--
-- Safety & Architecture Guarantees:
--   * Strictly additive & idempotent (IF NOT EXISTS / ON CONFLICT DO NOTHING)
--   * Zero destructive DDL (no DROP TABLE, no DROP COLUMN, no TRUNCATE)
--   * Preserves all existing tables, profiles, partners, orders, Razorpay LIVE,
--     Shiprocket LIVE, coupons, and Seller commission / settlement accounting
--   * Uses integer paise (BIGINT) for exact financial math alongside rupees
--   * Immutable append-only transaction ledger (public.sf_reward_ledger)
--   * Atomic row-locked checkout reservations (sf_reserve_reward_balance RPC)
--   * Strict Row Level Security (RLS): users can ONLY read their own records;
--     direct client writes to balances, ledger rows, or referral ownership are
--     strictly prohibited; all mutations run server-side via service_role.
--
-- Rollback Considerations:
--   * Because this migration is strictly additive, rolling back before production
--     traffic only requires disabling the programme in sf_referral_settings
--     (setting customer_referral_enabled / partner_referral_enabled /
--     retailer_referral_enabled = false). Do NOT drop ledger tables once real
--     customer store credit liability exists; archive or pause instead.
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 1. ADMIN-CONFIGURED REFERRAL PROGRAMME SETTINGS (public.sf_referral_settings)
--    Singleton row (id = 'default'). All rules are database-backed.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.sf_referral_settings (
  id TEXT PRIMARY KEY DEFAULT 'default' CHECK (id = 'default'),
  customer_referral_enabled BOOLEAN NOT NULL DEFAULT true,
  partner_referral_enabled BOOLEAN NOT NULL DEFAULT true,
  retailer_referral_enabled BOOLEAN NOT NULL DEFAULT true,
  referrer_bonus_paise BIGINT NOT NULL DEFAULT 10000 CHECK (referrer_bonus_paise >= 0),
  partner_referrer_bonus_paise BIGINT NULL CHECK (partner_referrer_bonus_paise IS NULL OR partner_referrer_bonus_paise >= 0),
  retailer_referrer_bonus_paise BIGINT NULL CHECK (retailer_referrer_bonus_paise IS NULL OR retailer_referrer_bonus_paise >= 0),
  welcome_discount_paise BIGINT NOT NULL DEFAULT 5000 CHECK (welcome_discount_paise >= 0),
  min_first_order_paise BIGINT NOT NULL DEFAULT 50000 CHECK (min_first_order_paise >= 0),
  max_referral_reward_paise BIGINT NOT NULL DEFAULT 50000 CHECK (max_referral_reward_paise >= 0),
  monthly_referral_reward_limit_paise BIGINT NOT NULL DEFAULT 500000 CHECK (monthly_referral_reward_limit_paise >= 0),
  reward_release_waiting_days INTEGER NOT NULL DEFAULT 7 CHECK (reward_release_waiting_days >= 0 AND reward_release_waiting_days <= 90),
  reward_expiry_days INTEGER NOT NULL DEFAULT 180 CHECK (reward_expiry_days >= 1 AND reward_expiry_days <= 730),
  max_redemption_per_order_paise BIGINT NOT NULL DEFAULT 50000 CHECK (max_redemption_per_order_paise >= 0),
  max_redemption_pct_of_order NUMERIC(5,2) NOT NULL DEFAULT 50.00 CHECK (max_redemption_pct_of_order >= 0 AND max_redemption_pct_of_order <= 100),
  eligible_categories JSONB NOT NULL DEFAULT '[]'::jsonb,
  program_starts_at TIMESTAMPTZ NULL,
  program_ends_at TIMESTAMPTZ NULL,
  updated_by UUID NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public.sf_referral_settings (id)
VALUES ('default')
ON CONFLICT (id) DO NOTHING;

ALTER TABLE public.sf_referral_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "sf_referral_settings_admin_all" ON public.sf_referral_settings;
CREATE POLICY "sf_referral_settings_admin_all"
  ON public.sf_referral_settings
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

REVOKE ALL ON TABLE public.sf_referral_settings FROM PUBLIC;
REVOKE ALL ON TABLE public.sf_referral_settings FROM anon;
REVOKE ALL ON TABLE public.sf_referral_settings FROM authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sf_referral_settings TO service_role;

-- -----------------------------------------------------------------------------
-- 2. REFERRAL ACCOUNTS (public.sf_referral_accounts)
--    Unique referral code per eligible user (Customer, Business Partner, Retailer).
--    Also serves as the row-level lock anchor for atomic checkout reservations.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.sf_referral_accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE,
  referral_code TEXT NOT NULL UNIQUE,
  referrer_type TEXT NOT NULL DEFAULT 'customer' CHECK (
    referrer_type IN ('customer', 'business_partner', 'retailer')
  ),
  is_suspended BOOLEAN NOT NULL DEFAULT false,
  suspension_reason TEXT NULL,
  suspended_by UUID NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  suspended_at TIMESTAMPTZ NULL,
  risk_score INTEGER NOT NULL DEFAULT 0 CHECK (risk_score >= 0 AND risk_score <= 100),
  risk_flags JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_sf_referral_accounts_code_upper
  ON public.sf_referral_accounts (UPPER(referral_code));

CREATE INDEX IF NOT EXISTS idx_sf_referral_accounts_type_suspended
  ON public.sf_referral_accounts (referrer_type, is_suspended, created_at DESC);

ALTER TABLE public.sf_referral_accounts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "sf_referral_accounts_owner_select" ON public.sf_referral_accounts;
CREATE POLICY "sf_referral_accounts_owner_select"
  ON public.sf_referral_accounts
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "sf_referral_accounts_admin_all" ON public.sf_referral_accounts;
CREATE POLICY "sf_referral_accounts_admin_all"
  ON public.sf_referral_accounts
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

REVOKE ALL ON TABLE public.sf_referral_accounts FROM PUBLIC;
REVOKE ALL ON TABLE public.sf_referral_accounts FROM anon;
REVOKE ALL ON TABLE public.sf_referral_accounts FROM authenticated;
GRANT SELECT ON TABLE public.sf_referral_accounts TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sf_referral_accounts TO service_role;

-- -----------------------------------------------------------------------------
-- 3. IMMUTABLE REFERRAL ATTRIBUTION TABLE (public.sf_referrals)
--    Guarantees:
--      * One new customer can have AT MOST ONE valid referrer (UNIQUE referred_user_id)
--      * Referrer can NEVER equal referred customer (CHECK constraint)
--      * Only ONE qualifying first order per referred customer
-- -----------------------------------------------------------------------------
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

DROP POLICY IF EXISTS "sf_referrals_participant_select" ON public.sf_referrals;
CREATE POLICY "sf_referrals_participant_select"
  ON public.sf_referrals
  FOR SELECT
  TO authenticated
  USING (auth.uid() = referrer_user_id OR auth.uid() = referred_user_id);

DROP POLICY IF EXISTS "sf_referrals_admin_all" ON public.sf_referrals;
CREATE POLICY "sf_referrals_admin_all"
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

REVOKE ALL ON TABLE public.sf_referrals FROM PUBLIC;
REVOKE ALL ON TABLE public.sf_referrals FROM anon;
REVOKE ALL ON TABLE public.sf_referrals FROM authenticated;
GRANT SELECT ON TABLE public.sf_referrals TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sf_referrals TO service_role;

-- -----------------------------------------------------------------------------
-- 4. IMMUTABLE REWARDS WALLET TRANSACTION LEDGER (public.sf_reward_ledger)
--    Single source of truth for wallet balances. Every credit, release,
--    redemption, reversal, expiry, and manual admin adjustment is recorded here.
--    No client UPDATE/DELETE is permitted.
-- -----------------------------------------------------------------------------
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

CREATE INDEX IF NOT EXISTS idx_sf_reward_ledger_user_status_created
  ON public.sf_reward_ledger (user_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_sf_reward_ledger_order_id
  ON public.sf_reward_ledger (order_id)
  WHERE order_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_sf_reward_ledger_referral_id
  ON public.sf_reward_ledger (referral_id)
  WHERE referral_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_sf_reward_ledger_status_available
  ON public.sf_reward_ledger (status, available_at)
  WHERE status = 'PENDING';

CREATE INDEX IF NOT EXISTS idx_sf_reward_ledger_status_expires
  ON public.sf_reward_ledger (status, expires_at)
  WHERE status = 'AVAILABLE' AND expires_at IS NOT NULL;

ALTER TABLE public.sf_reward_ledger ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "sf_reward_ledger_owner_select" ON public.sf_reward_ledger;
CREATE POLICY "sf_reward_ledger_owner_select"
  ON public.sf_reward_ledger
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "sf_reward_ledger_admin_all" ON public.sf_reward_ledger;
CREATE POLICY "sf_reward_ledger_admin_all"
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

REVOKE ALL ON TABLE public.sf_reward_ledger FROM PUBLIC;
REVOKE ALL ON TABLE public.sf_reward_ledger FROM anon;
REVOKE ALL ON TABLE public.sf_reward_ledger FROM authenticated;
GRANT SELECT ON TABLE public.sf_reward_ledger TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sf_reward_ledger TO service_role;

-- -----------------------------------------------------------------------------
-- 5. CHECKOUT REWARD RESERVATIONS (public.sf_reward_reservations)
--    Safely locks store credit during Razorpay checkout so concurrent checkouts
--    cannot double-spend the same balance. Confirmed on verified payment or
--    released on cancel/failure/expiry.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.sf_reward_reservations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  razorpay_order_id TEXT NOT NULL UNIQUE,
  order_id TEXT NULL,
  reserved_paise BIGINT NOT NULL CHECK (reserved_paise > 0),
  status TEXT NOT NULL DEFAULT 'RESERVED' CHECK (
    status IN ('RESERVED', 'CONFIRMED', 'RELEASED', 'EXPIRED')
  ),
  expires_at TIMESTAMPTZ NOT NULL,
  confirmed_at TIMESTAMPTZ NULL,
  released_at TIMESTAMPTZ NULL,
  release_reason TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sf_reward_reservations_user_active
  ON public.sf_reward_reservations (user_id, status, expires_at);

ALTER TABLE public.sf_reward_reservations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "sf_reward_reservations_owner_select" ON public.sf_reward_reservations;
CREATE POLICY "sf_reward_reservations_owner_select"
  ON public.sf_reward_reservations
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "sf_reward_reservations_admin_all" ON public.sf_reward_reservations;
CREATE POLICY "sf_reward_reservations_admin_all"
  ON public.sf_reward_reservations
  FOR ALL
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.sf_profiles p
      WHERE p.user_id = auth.uid()
        AND p.role = 'admin'
        AND p.is_active = true
    )
  );

REVOKE ALL ON TABLE public.sf_reward_reservations FROM PUBLIC;
REVOKE ALL ON TABLE public.sf_reward_reservations FROM anon;
REVOKE ALL ON TABLE public.sf_reward_reservations FROM authenticated;
GRANT SELECT ON TABLE public.sf_reward_reservations TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sf_reward_reservations TO service_role;

-- -----------------------------------------------------------------------------
-- 6. USER IN-APP NOTIFICATIONS (public.sf_user_notifications)
--    Idempotent per-user notifications for referral & rewards lifecycle events.
--    UNIQUE(idempotency_key) prevents duplicate notifications on webhook retries.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.sf_user_notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  idempotency_key TEXT NOT NULL UNIQUE,
  category TEXT NOT NULL DEFAULT 'referral_rewards',
  event_type TEXT NOT NULL,
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  action_url TEXT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  is_read BOOLEAN NOT NULL DEFAULT false,
  read_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sf_user_notifications_user_read
  ON public.sf_user_notifications (user_id, is_read, created_at DESC);

ALTER TABLE public.sf_user_notifications ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "sf_user_notifications_owner_select" ON public.sf_user_notifications;
CREATE POLICY "sf_user_notifications_owner_select"
  ON public.sf_user_notifications
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "sf_user_notifications_owner_update" ON public.sf_user_notifications;
CREATE POLICY "sf_user_notifications_owner_update"
  ON public.sf_user_notifications
  FOR UPDATE
  TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "sf_user_notifications_admin_all" ON public.sf_user_notifications;
CREATE POLICY "sf_user_notifications_admin_all"
  ON public.sf_user_notifications
  FOR ALL
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.sf_profiles p
      WHERE p.user_id = auth.uid()
        AND p.role = 'admin'
        AND p.is_active = true
    )
  );

REVOKE ALL ON TABLE public.sf_user_notifications FROM PUBLIC;
REVOKE ALL ON TABLE public.sf_user_notifications FROM anon;
REVOKE ALL ON TABLE public.sf_user_notifications FROM authenticated;
GRANT SELECT, UPDATE (is_read, read_at) ON TABLE public.sf_user_notifications TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sf_user_notifications TO service_role;

-- -----------------------------------------------------------------------------
-- 7. ATOMIC WALLET RESERVATION & CONFIRMATION RPC FUNCTIONS
--    Locks sf_referral_accounts row FOR UPDATE to eliminate concurrent double-spend.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.sf_reserve_reward_balance(
  p_user_id UUID,
  p_razorpay_order_id TEXT,
  p_amount_paise BIGINT,
  p_ttl_minutes INTEGER DEFAULT 30
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_account_id UUID;
  v_is_suspended BOOLEAN;
  v_available_credits BIGINT := 0;
  v_total_debits BIGINT := 0;
  v_active_reserved BIGINT := 0;
  v_spendable BIGINT := 0;
  v_existing RECORD;
  v_reservation_id UUID;
BEGIN
  IF p_user_id IS NULL OR COALESCE(TRIM(p_razorpay_order_id), '') = '' THEN
    RETURN jsonb_build_object('success', false, 'error', 'User ID and Razorpay order ID are required.');
  END IF;

  IF p_amount_paise IS NULL OR p_amount_paise <= 0 THEN
    RETURN jsonb_build_object('success', false, 'error', 'Reservation amount must be greater than zero.');
  END IF;

  -- Lock user's referral account row to serialize concurrent checkout redemptions
  SELECT id, is_suspended INTO v_account_id, v_is_suspended
  FROM public.sf_referral_accounts
  WHERE user_id = p_user_id
  FOR UPDATE;

  IF v_account_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'No referral rewards wallet found for this account.');
  END IF;

  IF v_is_suspended THEN
    RETURN jsonb_build_object('success', false, 'error', 'Your rewards wallet is currently suspended for review.');
  END IF;

  -- Idempotency check for same razorpay_order_id
  SELECT id, reserved_paise, status INTO v_existing
  FROM public.sf_reward_reservations
  WHERE razorpay_order_id = p_razorpay_order_id
  FOR UPDATE;

  IF FOUND THEN
    IF v_existing.status IN ('RESERVED', 'CONFIRMED') AND v_existing.reserved_paise = p_amount_paise THEN
      RETURN jsonb_build_object(
        'success', true,
        'duplicate', true,
        'reservation_id', v_existing.id,
        'reserved_paise', v_existing.reserved_paise
      );
    END IF;
    RETURN jsonb_build_object('success', false, 'error', 'A conflicting reward reservation already exists for this checkout order.');
  END IF;

  -- Expire stale reservations atomically before computing spendable balance
  UPDATE public.sf_reward_reservations
  SET status = 'EXPIRED',
      released_at = NOW(),
      release_reason = 'Checkout reservation expired',
      updated_at = NOW()
  WHERE user_id = p_user_id
    AND status = 'RESERVED'
    AND expires_at <= NOW();

  -- Compute authoritative AVAILABLE balance strictly from immutable ledger
  SELECT COALESCE(SUM(amount_paise), 0) INTO v_available_credits
  FROM public.sf_reward_ledger
  WHERE user_id = p_user_id
    AND direction = 'CREDIT'
    AND status = 'AVAILABLE'
    AND (expires_at IS NULL OR expires_at > NOW());

  SELECT COALESCE(SUM(amount_paise), 0) INTO v_total_debits
  FROM public.sf_reward_ledger
  WHERE user_id = p_user_id
    AND direction = 'DEBIT'
    AND status IN ('REDEEMED', 'AVAILABLE');

  SELECT COALESCE(SUM(reserved_paise), 0) INTO v_active_reserved
  FROM public.sf_reward_reservations
  WHERE user_id = p_user_id
    AND status = 'RESERVED'
    AND expires_at > NOW();

  v_spendable := GREATEST(0, v_available_credits - v_total_debits - v_active_reserved);

  IF p_amount_paise > v_spendable THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Insufficient available rewards balance.',
      'spendable_paise', v_spendable
    );
  END IF;

  INSERT INTO public.sf_reward_reservations (
    user_id,
    razorpay_order_id,
    reserved_paise,
    status,
    expires_at
  )
  VALUES (
    p_user_id,
    p_razorpay_order_id,
    p_amount_paise,
    'RESERVED',
    NOW() + make_interval(mins => GREATEST(5, LEAST(120, COALESCE(p_ttl_minutes, 30))))
  )
  RETURNING id INTO v_reservation_id;

  RETURN jsonb_build_object(
    'success', true,
    'duplicate', false,
    'reservation_id', v_reservation_id,
    'reserved_paise', p_amount_paise,
    'remaining_spendable_paise', GREATEST(0, v_spendable - p_amount_paise)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.sf_confirm_reward_reservation(
  p_razorpay_order_id TEXT,
  p_order_id TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_res RECORD;
  v_ledger_id UUID;
  v_tx_code TEXT;
BEGIN
  SELECT * INTO v_res
  FROM public.sf_reward_reservations
  WHERE razorpay_order_id = p_razorpay_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', true, 'reserved_paise', 0, 'no_reservation', true);
  END IF;

  IF v_res.status = 'CONFIRMED' THEN
    RETURN jsonb_build_object('success', true, 'duplicate', true, 'reserved_paise', v_res.reserved_paise);
  END IF;

  IF v_res.status IN ('RELEASED', 'EXPIRED') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Reward reservation was already released or expired.');
  END IF;

  UPDATE public.sf_reward_reservations
  SET status = 'CONFIRMED',
      order_id = p_order_id,
      confirmed_at = NOW(),
      updated_at = NOW()
  WHERE id = v_res.id;

  v_tx_code := 'SF-RDM-' || UPPER(SUBSTRING(REPLACE(gen_random_uuid()::text, '-', ''), 1, 10));

  INSERT INTO public.sf_reward_ledger (
    transaction_code,
    idempotency_key,
    user_id,
    order_id,
    razorpay_order_id,
    entry_type,
    direction,
    amount_paise,
    status,
    redeemed_at,
    notes,
    metadata
  )
  VALUES (
    v_tx_code,
    'redeem:' || p_razorpay_order_id,
    v_res.user_id,
    p_order_id,
    p_razorpay_order_id,
    'CHECKOUT_REDEMPTION',
    'DEBIT',
    v_res.reserved_paise,
    'REDEEMED',
    NOW(),
    'Store credit redeemed on SWAMY FOODS order #' || COALESCE(p_order_id, ''),
    jsonb_build_object('reservation_id', v_res.id)
  )
  ON CONFLICT (idempotency_key) DO NOTHING
  RETURNING id INTO v_ledger_id;

  RETURN jsonb_build_object(
    'success', true,
    'duplicate', (v_ledger_id IS NULL),
    'reserved_paise', v_res.reserved_paise,
    'user_id', v_res.user_id,
    'ledger_id', v_ledger_id
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.sf_release_reward_reservation(
  p_razorpay_order_id TEXT,
  p_reason TEXT DEFAULT 'Checkout cancelled or failed'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_res RECORD;
BEGIN
  SELECT * INTO v_res
  FROM public.sf_reward_reservations
  WHERE razorpay_order_id = p_razorpay_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', true, 'released', false);
  END IF;

  IF v_res.status <> 'RESERVED' THEN
    RETURN jsonb_build_object('success', true, 'released', false, 'status', v_res.status);
  END IF;

  UPDATE public.sf_reward_reservations
  SET status = 'RELEASED',
      released_at = NOW(),
      release_reason = COALESCE(NULLIF(TRIM(p_reason), ''), 'Checkout cancelled or failed'),
      updated_at = NOW()
  WHERE id = v_res.id;

  RETURN jsonb_build_object(
    'success', true,
    'released', true,
    'reserved_paise', v_res.reserved_paise,
    'user_id', v_res.user_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.sf_reserve_reward_balance(UUID, TEXT, BIGINT, INTEGER) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.sf_confirm_reward_reservation(TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.sf_release_reward_reservation(TEXT, TEXT) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.sf_reserve_reward_balance(UUID, TEXT, BIGINT, INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION public.sf_confirm_reward_reservation(TEXT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.sf_release_reward_reservation(TEXT, TEXT) TO service_role;

-- -----------------------------------------------------------------------------
-- 8. OPTIONAL ADDITIVE COLUMNS ON `public.orders` FOR EXPLICIT REWARD ACCOUNTING
--    Keeps platform-funded referral credit separate from coupon & seller discounts.
-- -----------------------------------------------------------------------------
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS reward_discount_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS delivered_at TIMESTAMPTZ NULL;

-- Reload PostgREST schema cache so new tables & RPCs are immediately visible
NOTIFY pgrst, 'reload schema';

COMMIT;

-- =============================================================================
-- VERIFICATION SQL (Run AFTER applying migration in Supabase SQL Editor)
-- =============================================================================
-- SELECT table_name FROM information_schema.tables
--  WHERE table_schema = 'public'
--    AND table_name IN (
--      'sf_referral_settings',
--      'sf_referral_accounts',
--      'sf_referrals',
--      'sf_reward_ledger',
--      'sf_reward_reservations',
--      'sf_user_notifications'
--    )
--  ORDER BY table_name;
--
-- SELECT * FROM public.sf_referral_settings WHERE id = 'default';
--
-- SELECT proname FROM pg_proc
--  WHERE proname IN (
--    'sf_reserve_reward_balance',
--    'sf_confirm_reward_reservation',
--    'sf_release_reward_reservation'
--  );
