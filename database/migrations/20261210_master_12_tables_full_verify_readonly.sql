-- =============================================================================
-- SWAMY FOODS — MASTER PRODUCTION VERIFICATION SQL (100% READ-ONLY)
--
-- File: database/migrations/20261210_master_12_tables_full_verify_readonly.sql
--
-- Run this single read-only script in Supabase SQL Editor AFTER executing the
-- authoritative 6-step migration plan:
--   1. database/migrations/20261127_repair_paid_order_shipping_rpc.sql
--   2. database/migrations/20261201_referral_programme_rewards_wallet.sql
--   3. database/migrations/20261208_12_missing_tables_consolidated.sql
--   4. database/migrations/20261208_seller_shipments_and_privacy_rls.sql
--   5. database/migrations/20261209_missing_core_shipping_order_events_and_reconciliation.sql
--   6. database/migrations/20261210_shiprocket_manifest_webhook_and_shipping_hardening.sql
--
-- Safety: Contains ZERO DDL or DML (strictly SELECT queries only).
-- =============================================================================

-- 1. Confirm target database identity
SELECT
  current_database() AS database_name,
  current_user AS executed_as,
  NOW() AS verified_at_utc;

-- 2. Verify all 12 required tables: existence, column count, RLS, policies, grants
WITH required_tables(table_name) AS (
  VALUES
    ('sf_partners'),
    ('sf_seller_suborders'),
    ('sf_partner_settlements'),
    ('sf_refunds'),
    ('sf_seller_price_submissions'),
    ('sf_partner_documents'),
    ('sf_shipments'),
    ('sf_referrals'),
    ('sf_reward_ledger'),
    ('sf_partner_order_alerts'),
    ('sf_notification_events'),
    ('sf_push_subscriptions')
)
SELECT
  rt.table_name AS required_table,
  (c.oid IS NOT NULL) AS exists_in_public,
  COALESCE((
    SELECT COUNT(*)
    FROM information_schema.columns ic
    WHERE ic.table_schema = 'public' AND ic.table_name = rt.table_name
  ), 0) AS column_count,
  COALESCE(c.relrowsecurity, false) AS rls_enabled,
  COALESCE((
    SELECT COUNT(*)
    FROM pg_policies p
    WHERE p.schemaname = 'public' AND p.tablename = rt.table_name
  ), 0) AS rls_policy_count,
  COALESCE((
    SELECT string_agg(DISTINCT g.grantee || ':' || g.privilege_type, ', ' ORDER BY g.grantee || ':' || g.privilege_type)
    FROM information_schema.role_table_grants g
    WHERE g.table_schema = 'public'
      AND g.table_name = rt.table_name
      AND g.grantee IN ('anon', 'authenticated', 'service_role')
  ), 'NONE') AS role_grants
FROM required_tables rt
LEFT JOIN pg_namespace n ON n.nspname = 'public'
LEFT JOIN pg_class c ON c.relnamespace = n.oid AND c.relname = rt.table_name AND c.relkind = 'r'
ORDER BY rt.table_name;

-- 3. Verify public.orders.shipping_details and additive shipping/reward columns
SELECT
  col.column_name,
  (ic.column_name IS NOT NULL) AS exists_on_orders,
  ic.data_type
FROM (
  VALUES
    ('shipping_details'),
    ('shipping_amount'),
    ('product_weight_grams'),
    ('packaging_weight_grams'),
    ('total_weight_grams'),
    ('pickup_pincode'),
    ('destination_pincode'),
    ('shipping_zone'),
    ('reward_discount_amount'),
    ('delivered_at')
) AS col(column_name)
LEFT JOIN information_schema.columns ic
  ON ic.table_schema = 'public'
 AND ic.table_name = 'orders'
 AND ic.column_name = col.column_name
ORDER BY col.column_name;

-- 4. Verify supporting referral wallet, settlement lock, and Shiprocket tables
SELECT
  st.table_name,
  (c.oid IS NOT NULL) AS exists_in_public,
  COALESCE(c.relrowsecurity, false) AS rls_enabled
FROM (
  VALUES
    ('sf_shipping_settings'),
    ('sf_payment_intents'),
    ('sf_razorpay_webhook_events'),
    ('sf_referral_settings'),
    ('sf_referral_accounts'),
    ('sf_reward_reservations'),
    ('sf_user_notifications'),
    ('sf_settlement_suborder_links'),
    ('sf_order_events'),
    ('sf_commission_settings'),
    ('sf_shiprocket_webhook_events')
) AS st(table_name)
LEFT JOIN pg_namespace n ON n.nspname = 'public'
LEFT JOIN pg_class c ON c.relnamespace = n.oid AND c.relname = st.table_name AND c.relkind = 'r'
ORDER BY st.table_name;

-- 5. Verify required functions & triggers
SELECT
  fn.proname AS function_name,
  (p.oid IS NOT NULL) AS exists_in_public,
  COALESCE(p.prosecdef, false) AS security_definer
FROM (
  VALUES
    ('sf_record_paid_order_with_shipping'),
    ('sf_upsert_shipment_atomic'),
    ('sf_cancel_order_and_restore_stock'),
    ('sf_reserve_reward_balance'),
    ('sf_confirm_reward_reservation'),
    ('sf_release_reward_reservation'),
    ('sf_block_reward_ledger_mutation'),
    ('sf_shipments_enforce_integrity')
) AS fn(proname)
LEFT JOIN pg_namespace n ON n.nspname = 'public'
LEFT JOIN pg_proc p ON p.pronamespace = n.oid AND p.proname = fn.proname
ORDER BY fn.proname;

SELECT
  t.tgname AS trigger_name,
  c.relname AS table_name,
  NOT t.tgenabled = 'D' AS trigger_enabled
FROM pg_trigger t
JOIN pg_class c ON c.oid = t.tgrelid
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND NOT t.tgisinternal
  AND t.tgname IN (
    'trg_sf_reward_ledger_immutable',
    'trg_sf_reward_ledger_no_truncate',
    'trg_sf_shipments_enforce_integrity'
  )
ORDER BY c.relname, t.tgname;

-- 6. Verify critical partial unique indexes on sf_shipments & sf_settlement_suborder_links
SELECT
  tablename,
  indexname,
  indexdef
FROM pg_indexes
WHERE schemaname = 'public'
  AND (
    tablename IN ('sf_shipments', 'sf_settlement_suborder_links', 'sf_reward_reservations', 'sf_referrals')
    AND indexdef ILIKE '%UNIQUE%'
  )
ORDER BY tablename, indexname;

-- 7. Confirm zero overly-permissive USING (true) or WITH CHECK (true) policies
SELECT
  tablename,
  policyname,
  qual,
  with_check
FROM pg_policies
WHERE schemaname = 'public'
  AND tablename LIKE 'sf_%'
  AND (
    LOWER(BTRIM(COALESCE(qual, ''))) IN ('true', '(true)')
    OR LOWER(BTRIM(COALESCE(with_check, ''))) IN ('true', '(true)')
  );

-- 8. Existing production data preservation check (read-only row counts)
SELECT 'orders' AS table_name, COUNT(*) AS row_count FROM public.orders
UNION ALL SELECT 'products', COUNT(*) FROM public.products
UNION ALL SELECT 'categories', COUNT(*) FROM public.categories
UNION ALL SELECT 'sf_profiles', COUNT(*) FROM public.sf_profiles
UNION ALL SELECT 'sf_coupons', COUNT(*) FROM public.sf_coupons;

-- 9. Read-only snapshot of existing order b0ce67cb-0a0f-4e59-b124-45695ac4f676 & shipment links
SELECT
  o.id::text AS order_id,
  o.order_status,
  o.payment_status,
  o.total_amount,
  (o.shipping_details IS NOT NULL) AS has_shipping_details,
  s.id AS sf_shipment_row_id,
  s.shiprocket_order_id,
  s.shiprocket_shipment_id,
  s.awb_code,
  s.courier_name,
  s.status AS shipment_status
FROM public.orders o
LEFT JOIN public.sf_shipments s
  ON s.order_id = o.id::text
WHERE o.id::text = 'b0ce67cb-0a0f-4e59-b124-45695ac4f676';
