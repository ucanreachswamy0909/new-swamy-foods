-- ============================================================================
-- SWAMY FOODS — CLEAN REBUILD PHASE 3: CANDIDATE DUMMY-DATA CLEANUP SQL
-- Target Existing Project: fhsjvhiwrlxwufidfuba (https://www.swamyfoods.co.in/)
--
-- STOP — DO NOT EXECUTE WITHOUT ALL 4 PREREQUISITES:
--   1. Verified Supabase native Daily Backup / Manual Snapshot / PITR exists.
--   2. Verified local backup (`node scripts/export-supabase-backup.mjs --verify`)
--      passed for BOTH database tables AND Storage objects.
--   3. Phase 1 Read-Only Discovery SQL reviewed and Owner Admin UUID confirmed.
--   4. Explicit Owner final confirmation obtained.
--
-- WHAT THIS SCRIPT PRESERVES 100%:
--   * Database schema, tables, columns, constraints, indexes, triggers, functions.
--   * ALL RLS policies and least-privilege grants.
--   * ALL Storage buckets & files (`products`, `sf-partner-kyc-private`).
--   * Owner Admin profile in `public.sf_profiles` (enforced by fail-safe check).
--   * ALL Category B & C system/configuration tables:
--       categories, sf_store_settings, sf_shipping_settings, sf_shipping_zones,
--       sf_shipping_rate_slabs, sf_feature_controls, sf_marketplace_policy_controls,
--       sf_commission_settings, sf_commission_history, sf_referral_settings,
--       sf_coupons (including MADUGULAHALWA), sf_offers, sf_homepage_sections,
--       sf_halwa_book_store.
--   * Immutable audit/ledger tables protected by 20261206 triggers:
--       sf_audit_events, sf_product_history, sf_partner_activity_logs, sf_reward_ledger.
--   * Supabase Auth (`auth.users`) is NOT raw-deleted here; remove dummy test users
--     via Supabase Dashboard -> Authentication -> Users (or Admin Auth API) AFTER
--     confirming Owner Admin login still works.
-- ============================================================================

BEGIN;

DO $$
DECLARE
  -- REQUIRED: Replace with the verified Owner Admin `user_id` from Phase 1 Query #7
  v_owner_admin_id_text TEXT := 'REPLACE_WITH_OWNER_ADMIN_UUID';
  v_owner_admin_id UUID;
  v_admin_verified BOOLEAN := FALSE;
BEGIN
  IF v_owner_admin_id_text = 'REPLACE_WITH_OWNER_ADMIN_UUID' THEN
    RAISE EXCEPTION 'SAFETY STOP: Replace REPLACE_WITH_OWNER_ADMIN_UUID with your verified active Admin user_id before executing.';
  END IF;

  v_owner_admin_id := v_owner_admin_id_text::uuid;

  SELECT EXISTS (
    SELECT 1
    FROM public.sf_profiles
    WHERE user_id = v_owner_admin_id
      AND role = 'admin'
      AND is_active = true
  ) INTO v_admin_verified;

  IF NOT v_admin_verified THEN
    RAISE EXCEPTION 'SAFETY STOP: Provided UUID % is NOT an active admin in public.sf_profiles. Aborting cleanup.', v_owner_admin_id;
  END IF;

  -- --------------------------------------------------------------------------
  -- 1. CATEGORY A — DUMMY ORDER, PAYMENT, REFUND, SHIPMENT & ALERT CHILDREN
  --    (Strict child-to-parent Foreign Key deletion order)
  -- --------------------------------------------------------------------------
  IF to_regclass('public.sf_settlement_suborder_links') IS NOT NULL THEN
    DELETE FROM public.sf_settlement_suborder_links;
  END IF;
  IF to_regclass('public.sf_partner_settlements') IS NOT NULL THEN
    DELETE FROM public.sf_partner_settlements;
  END IF;
  IF to_regclass('public.sf_partner_order_alerts') IS NOT NULL THEN
    DELETE FROM public.sf_partner_order_alerts;
  END IF;
  IF to_regclass('public.sf_seller_suborders') IS NOT NULL THEN
    DELETE FROM public.sf_seller_suborders;
  END IF;
  IF to_regclass('public.sf_order_events') IS NOT NULL THEN
    DELETE FROM public.sf_order_events;
  END IF;
  IF to_regclass('public.sf_refunds') IS NOT NULL THEN
    DELETE FROM public.sf_refunds;
  END IF;
  IF to_regclass('public.sf_shipments') IS NOT NULL THEN
    DELETE FROM public.sf_shipments;
  END IF;
  IF to_regclass('public.sf_coupon_redemptions') IS NOT NULL THEN
    DELETE FROM public.sf_coupon_redemptions;
  END IF;
  IF to_regclass('public.sf_coupon_events') IS NOT NULL THEN
    DELETE FROM public.sf_coupon_events;
  END IF;
  IF to_regclass('public.sf_payment_intents') IS NOT NULL THEN
    DELETE FROM public.sf_payment_intents;
  END IF;
  IF to_regclass('public.sf_razorpay_webhook_events') IS NOT NULL THEN
    DELETE FROM public.sf_razorpay_webhook_events;
  END IF;
  IF to_regclass('public.sf_notification_events') IS NOT NULL THEN
    DELETE FROM public.sf_notification_events;
  END IF;
  IF to_regclass('public.sf_reward_reservations') IS NOT NULL THEN
    DELETE FROM public.sf_reward_reservations;
  END IF;
  IF to_regclass('public.sf_referrals') IS NOT NULL THEN
    DELETE FROM public.sf_referrals;
  END IF;
  IF to_regclass('public.sf_referral_accounts') IS NOT NULL THEN
    DELETE FROM public.sf_referral_accounts;
  END IF;

  -- --------------------------------------------------------------------------
  -- 2. CATEGORY A — DUMMY CUSTOMER HUB, REVIEWS, SUPPORT & NOTIFICATIONS
  -- --------------------------------------------------------------------------
  IF to_regclass('public.sf_support_ticket_messages') IS NOT NULL THEN
    DELETE FROM public.sf_support_ticket_messages;
  END IF;
  IF to_regclass('public.sf_support_tickets') IS NOT NULL THEN
    DELETE FROM public.sf_support_tickets;
  END IF;
  IF to_regclass('public.sf_review_helpful_votes') IS NOT NULL THEN
    DELETE FROM public.sf_review_helpful_votes;
  END IF;
  IF to_regclass('public.sf_product_reviews') IS NOT NULL THEN
    DELETE FROM public.sf_product_reviews;
  END IF;
  IF to_regclass('public.reviews') IS NOT NULL THEN
    DELETE FROM public.reviews;
  END IF;
  IF to_regclass('public.sf_video_reviews') IS NOT NULL THEN
    DELETE FROM public.sf_video_reviews;
  END IF;
  IF to_regclass('public.sf_customer_wishlist') IS NOT NULL THEN
    DELETE FROM public.sf_customer_wishlist;
  END IF;
  IF to_regclass('public.sf_customer_gift_profiles') IS NOT NULL THEN
    DELETE FROM public.sf_customer_gift_profiles;
  END IF;
  IF to_regclass('public.sf_customer_preferences') IS NOT NULL THEN
    DELETE FROM public.sf_customer_preferences WHERE user_id <> v_owner_admin_id;
  END IF;
  IF to_regclass('public.sf_customer_addresses') IS NOT NULL THEN
    DELETE FROM public.sf_customer_addresses;
  END IF;
  IF to_regclass('public.addresses') IS NOT NULL THEN
    DELETE FROM public.addresses;
  END IF;
  IF to_regclass('public.sf_user_notifications') IS NOT NULL THEN
    DELETE FROM public.sf_user_notifications;
  END IF;
  IF to_regclass('public.sf_admin_notifications') IS NOT NULL THEN
    DELETE FROM public.sf_admin_notifications;
  END IF;
  IF to_regclass('public.sf_partner_notifications') IS NOT NULL THEN
    DELETE FROM public.sf_partner_notifications;
  END IF;
  IF to_regclass('public.sf_push_subscriptions') IS NOT NULL THEN
    DELETE FROM public.sf_push_subscriptions;
  END IF;
  IF to_regclass('public.sf_newsletter_subscribers') IS NOT NULL THEN
    DELETE FROM public.sf_newsletter_subscribers;
  END IF;

  -- --------------------------------------------------------------------------
  -- 3. CATEGORY A — DUMMY ORDERS PARENT TABLE
  -- --------------------------------------------------------------------------
  IF to_regclass('public.orders') IS NOT NULL THEN
    DELETE FROM public.orders;
  END IF;

  -- --------------------------------------------------------------------------
  -- 4. CATEGORY A — DUMMY SELLER/PARTNER TEST RECORDS (PRESERVING OWNER ADMIN)
  -- --------------------------------------------------------------------------
  IF to_regclass('public.sf_price_revision_history') IS NOT NULL THEN
    DELETE FROM public.sf_price_revision_history;
  END IF;
  IF to_regclass('public.sf_seller_price_submissions') IS NOT NULL THEN
    DELETE FROM public.sf_seller_price_submissions;
  END IF;
  IF to_regclass('public.sf_partner_privacy_incidents') IS NOT NULL THEN
    DELETE FROM public.sf_partner_privacy_incidents;
  END IF;
  IF to_regclass('public.sf_partner_documents') IS NOT NULL THEN
    DELETE FROM public.sf_partner_documents;
  END IF;
  IF to_regclass('public.sf_partner_bank_accounts') IS NOT NULL THEN
    DELETE FROM public.sf_partner_bank_accounts;
  END IF;
  IF to_regclass('public.sf_category_seller_access') IS NOT NULL THEN
    DELETE FROM public.sf_category_seller_access;
  END IF;
  IF to_regclass('public.sf_partners') IS NOT NULL THEN
    DELETE FROM public.sf_partners WHERE user_id <> v_owner_admin_id;
  END IF;

  -- --------------------------------------------------------------------------
  -- 5. CATEGORY A — DUMMY PRODUCTS & IMPORT BATCHES
  --    (Storage image files in `products` bucket remain 100% preserved!)
  -- --------------------------------------------------------------------------
  IF to_regclass('public.sf_inventory_history') IS NOT NULL THEN
    DELETE FROM public.sf_inventory_history;
  END IF;
  IF to_regclass('public.products') IS NOT NULL THEN
    DELETE FROM public.products;
  END IF;
  IF to_regclass('public.sf_product_import_batches') IS NOT NULL THEN
    DELETE FROM public.sf_product_import_batches;
  END IF;

  -- --------------------------------------------------------------------------
  -- 6. CATEGORY A — DUMMY NON-ADMIN PROFILES (OWNER ADMIN STRICTLY PRESERVED)
  -- --------------------------------------------------------------------------
  IF to_regclass('public.sf_profiles') IS NOT NULL THEN
    DELETE FROM public.sf_profiles
    WHERE user_id <> v_owner_admin_id
      AND role <> 'admin';
  END IF;

  -- Reset coupon usage counters on preserved system coupons (e.g. MADUGULAHALWA)
  IF to_regclass('public.sf_coupons') IS NOT NULL
     AND EXISTS (
       SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'public'
         AND table_name = 'sf_coupons'
         AND column_name = 'current_uses'
     )
  THEN
    UPDATE public.sf_coupons SET current_uses = 0;
  END IF;
END $$;

COMMIT;
