-- =============================================================================
-- SWAMY FOODS — Post-Migration Read-Only Verification SQL
-- File: database/migrations/20261209_missing_core_shipping_order_events_and_reconciliation_verify.sql
--
-- SAFETY:
--   100% READ-ONLY (strictly SELECT statements — zero DDL, zero DML).
--   Run in Supabase SQL Editor AFTER applying Steps 1–4 in order:
--     1. database/migrations/20261127_repair_paid_order_shipping_rpc.sql
--     2. database/migrations/20261208_12_missing_tables_consolidated.sql
--     3. database/migrations/20261208_seller_shipments_and_privacy_rls.sql
--     4. database/migrations/20261209_missing_core_shipping_order_events_and_reconciliation.sql
-- =============================================================================

-- 1. Verify ALL required core, payment, seller, shipping, and fulfillment tables exist
WITH expected_tables(table_name) AS (
  VALUES
    -- Pre-existing 8 live tables (must remain intact)
    ('orders'),
    ('products'),
    ('categories'),
    ('sf_profiles'),
    ('sf_coupons'),
    ('sf_audit_events'),
    ('sf_product_events'),
    ('sf_product_reviews'),
    -- Shipping & Razorpay tables (20261127)
    ('sf_shipping_settings'),
    ('sf_payment_intents'),
    ('sf_razorpay_webhook_events'),
    -- 12 Missing Marketplace & Fulfillment tables (20261208_12)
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
    ('sf_push_subscriptions'),
    -- Core Shipping, Order Events, Commissions & Audit Notifications (20261209)
    ('sf_order_events'),
    ('sf_store_settings'),
    ('sf_shipping_zones'),
    ('sf_shipping_rate_slabs'),
    ('sf_customer_addresses'),
    ('sf_offers'),
    ('sf_coupon_redemptions'),
    ('sf_coupon_events'),
    ('sf_commission_settings'),
    ('sf_partner_activity_logs'),
    ('sf_admin_notifications'),
    ('sf_partner_notifications')
)
SELECT
  e.table_name,
  (c.oid IS NOT NULL) AS exists_in_public,
  COALESCE(c.relrowsecurity, false) AS rls_enabled,
  CASE
    WHEN c.oid IS NULL THEN 'FAIL (TABLE MISSING)'
    WHEN e.table_name IN ('products', 'categories', 'sf_product_events', 'sf_product_reviews') THEN 'PASS'
    WHEN c.relrowsecurity THEN 'PASS'
    ELSE 'FAIL (RLS DISABLED)'
  END AS check_1_status
FROM expected_tables e
LEFT JOIN pg_class c
  ON c.relname = e.table_name
 AND c.relnamespace = (SELECT oid FROM pg_namespace WHERE nspname = 'public')
 AND c.relkind IN ('r', 'p')
ORDER BY e.table_name;

-- 2. Verify `public.orders.shipping_details` and all additive shipping columns exist
WITH required_order_cols(column_name, expected_type) AS (
  VALUES
    ('shipping_amount', 'numeric'),
    ('product_weight_grams', 'integer'),
    ('packaging_weight_grams', 'integer'),
    ('total_weight_grams', 'integer'),
    ('pickup_pincode', 'text'),
    ('destination_pincode', 'text'),
    ('shipping_zone', 'text'),
    ('shipping_details', 'jsonb')
)
SELECT
  r.column_name,
  r.expected_type,
  c.data_type AS actual_type,
  CASE
    WHEN c.column_name IS NULL THEN 'FAIL (COLUMN MISSING)'
    WHEN c.data_type = r.expected_type THEN 'PASS'
    ELSE 'WARN (TYPE DIFFERENCE)'
  END AS check_2_status
FROM required_order_cols r
LEFT JOIN information_schema.columns c
  ON c.table_schema = 'public'
 AND c.table_name = 'orders'
 AND c.column_name = r.column_name
ORDER BY r.column_name;

-- 3. Verify `public.sf_shipments` partial unique indexes (including reconciliation guard)
SELECT
  indexname,
  indexdef,
  CASE
    WHEN indexname IN (
      'idx_sf_shipments_unique_whole_order',
      'idx_sf_shipments_unique_suborder',
      'idx_sf_shipments_shiprocket_shipment_id_active'
    ) AND indexdef ILIKE '%status%' AND indexdef NOT ILIKE '%shipment_status%' THEN 'PASS'
    WHEN indexname LIKE 'idx_sf_shipments%' OR indexname LIKE 'sf_shipments%' THEN 'INFO'
    ELSE 'INFO'
  END AS check_3_status
FROM pg_indexes
WHERE schemaname = 'public'
  AND tablename = 'sf_shipments'
ORDER BY indexname;

-- 4. Verify required SECURITY DEFINER RPC functions & strict service_role-only EXECUTE grants
SELECT
  p.proname AS function_name,
  p.prosecdef AS is_security_definer,
  p.proconfig AS function_config,
  has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_can_execute,
  has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated_can_execute,
  has_function_privilege('service_role', p.oid, 'EXECUTE') AS service_role_can_execute,
  CASE
    WHEN p.prosecdef
      AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')
      AND NOT has_function_privilege('authenticated', p.oid, 'EXECUTE')
      AND has_function_privilege('service_role', p.oid, 'EXECUTE')
      THEN 'PASS'
    ELSE 'FAIL (CHECK GRANTS/SECURITY DEFINER)'
  END AS check_4_status
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN (
    'sf_record_paid_order_with_shipping',
    'sf_upsert_shipment_atomic',
    'sf_cancel_order_and_restore_stock'
  )
ORDER BY p.proname;

-- 5. Verify ZERO overly permissive `USING (true)` policies across customer/order/seller/shipment tables
SELECT
  tablename,
  policyname,
  cmd,
  roles,
  CASE
    WHEN BTRIM(COALESCE(qual, '')) IN ('true', '(true)')
      OR BTRIM(COALESCE(with_check, '')) IN ('true', '(true)')
      THEN 'FAIL (PERMISSIVE TRUE POLICY)'
    ELSE 'PASS'
  END AS check_5_policy_safety
FROM pg_policies
WHERE schemaname = 'public'
  AND tablename IN (
    'orders',
    'sf_shipments',
    'sf_seller_suborders',
    'sf_partners',
    'sf_profiles',
    'sf_order_events',
    'sf_customer_addresses',
    'sf_payment_intents',
    'sf_razorpay_webhook_events',
    'sf_commission_settings',
    'sf_partner_activity_logs',
    'sf_admin_notifications',
    'sf_partner_notifications'
  )
ORDER BY tablename, policyname;

-- 6. Verify least-privilege table grants (`anon` = ZERO, `authenticated` = ZERO on sensitive tables)
SELECT
  table_name,
  grantee,
  string_agg(privilege_type, ', ' ORDER BY privilege_type) AS privileges
FROM information_schema.role_table_grants
WHERE table_schema = 'public'
  AND table_name IN (
    'orders',
    'sf_shipments',
    'sf_seller_suborders',
    'sf_partners',
    'sf_order_events',
    'sf_customer_addresses',
    'sf_payment_intents',
    'sf_razorpay_webhook_events',
    'sf_commission_settings',
    'sf_partner_activity_logs',
    'sf_admin_notifications',
    'sf_partner_notifications'
  )
  AND grantee IN ('anon', 'authenticated', 'service_role')
GROUP BY table_name, grantee
ORDER BY table_name, grantee;

-- 7. Confirm pre-existing business data row counts are preserved intact
SELECT 'orders' AS table_name, COUNT(*) AS row_count FROM public.orders
UNION ALL
SELECT 'products' AS table_name, COUNT(*) AS row_count FROM public.products
UNION ALL
SELECT 'categories' AS table_name, COUNT(*) AS row_count FROM public.categories
UNION ALL
SELECT 'sf_profiles' AS table_name, COUNT(*) AS row_count FROM public.sf_profiles
UNION ALL
SELECT 'sf_coupons' AS table_name, COUNT(*) AS row_count FROM public.sf_coupons
UNION ALL
SELECT 'sf_audit_events' AS table_name, COUNT(*) AS row_count FROM public.sf_audit_events
UNION ALL
SELECT 'sf_product_events' AS table_name, COUNT(*) AS row_count FROM public.sf_product_events
UNION ALL
SELECT 'sf_product_reviews' AS table_name, COUNT(*) AS row_count FROM public.sf_product_reviews;

-- 8. Read-only inspection of the incident order `b0ce67cb-0a0f-4e59-b124-45695ac4f676`
--    (Confirm order + Razorpay payment data intact before running Admin reconcile_shipment)
SELECT
  o.id,
  o.payment_status,
  o.order_status,
  o.total_amount,
  o.razorpay_order_id,
  o.razorpay_payment_id,
  o.shipping_details,
  (
    SELECT COUNT(*)
    FROM public.sf_shipments s
    WHERE s.order_id = o.id::text
  ) AS linked_shipment_rows
FROM public.orders o
WHERE o.id::text = 'b0ce67cb-0a0f-4e59-b124-45695ac4f676';
