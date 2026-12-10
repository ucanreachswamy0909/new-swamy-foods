-- =============================================================================
-- SWAMY FOODS — Post-Migration Read-Only Verification SQL (Step 6)
-- File: database/migrations/20261210_shiprocket_manifest_webhook_and_shipping_hardening_verify.sql
--
-- SAFETY:
--   100% READ-ONLY (strictly SELECT statements — zero DDL, zero DML).
--   Run in Supabase SQL Editor AFTER applying Steps 1–5 in order:
--     1. database/migrations/20261127_repair_paid_order_shipping_rpc.sql
--     2. database/migrations/20261208_12_missing_tables_consolidated.sql
--     3. database/migrations/20261208_seller_shipments_and_privacy_rls.sql
--     4. database/migrations/20261209_missing_core_shipping_order_events_and_reconciliation.sql
--     5. database/migrations/20261210_shiprocket_manifest_webhook_and_shipping_hardening.sql
-- =============================================================================

-- 1. Verify critical shipping & webhook tables exist with RLS enabled
WITH target_tables(table_name) AS (
  VALUES
    ('orders'),
    ('sf_partners'),
    ('sf_seller_suborders'),
    ('sf_shipments'),
    ('sf_shiprocket_webhook_events'),
    ('sf_shipping_settings'),
    ('sf_order_events')
)
SELECT
  t.table_name,
  (c.oid IS NOT NULL) AS exists_in_public,
  COALESCE(c.relrowsecurity, false) AS rls_enabled,
  CASE
    WHEN c.oid IS NULL THEN 'FAIL (TABLE MISSING)'
    WHEN c.relrowsecurity THEN 'PASS'
    ELSE 'FAIL (RLS DISABLED)'
  END AS check_status
FROM target_tables t
LEFT JOIN pg_class c
  ON c.relname = t.table_name
 AND c.relnamespace = (SELECT oid FROM pg_namespace WHERE nspname = 'public')
 AND c.relkind IN ('r', 'p')
ORDER BY t.table_name;

-- 2. Verify `public.orders.shipping_details` and `public.sf_shipments` required columns
WITH required_cols(table_name, column_name) AS (
  VALUES
    ('orders', 'shipping_details'),
    ('orders', 'shipping_amount'),
    ('orders', 'total_weight_grams'),
    ('orders', 'pickup_pincode'),
    ('orders', 'destination_pincode'),
    ('sf_shipments', 'order_id'),
    ('sf_shipments', 'suborder_id'),
    ('sf_shipments', 'seller_user_id'),
    ('sf_shipments', 'shiprocket_order_id'),
    ('sf_shipments', 'shiprocket_shipment_id'),
    ('sf_shipments', 'awb_code'),
    ('sf_shipments', 'courier_name'),
    ('sf_shipments', 'courier_company_id'),
    ('sf_shipments', 'status'),
    ('sf_shipments', 'current_tracking_status'),
    ('sf_shipments', 'tracking_url'),
    ('sf_shipments', 'pickup_scheduled_at'),
    ('sf_shipments', 'pickup_token_number'),
    ('sf_shipments', 'pickup_location'),
    ('sf_shipments', 'package_weight_grams'),
    ('sf_shipments', 'package_length_cm'),
    ('sf_shipments', 'package_breadth_cm'),
    ('sf_shipments', 'package_height_cm'),
    ('sf_shipments', 'label_url'),
    ('sf_shipments', 'label_generated_at'),
    ('sf_shipments', 'manifest_url'),
    ('sf_shipments', 'manifest_generated_at'),
    ('sf_shipments', 'shipping_charges'),
    ('sf_shipments', 'pickup_pincode'),
    ('sf_shipments', 'delivery_pincode'),
    ('sf_shipments', 'last_webhook_event_key'),
    ('sf_shipments', 'created_at'),
    ('sf_shipments', 'updated_at')
)
SELECT
  r.table_name,
  r.column_name,
  c.data_type,
  CASE
    WHEN c.column_name IS NOT NULL THEN 'PASS'
    ELSE 'FAIL (COLUMN MISSING)'
  END AS check_status
FROM required_cols r
LEFT JOIN information_schema.columns c
  ON c.table_schema = 'public'
 AND c.table_name = r.table_name
 AND c.column_name = r.column_name
ORDER BY r.table_name, r.column_name;

-- 3. Verify partial unique indexes preventing duplicate whole-order, suborder & Shiprocket shipment links
SELECT
  indexname,
  indexdef,
  CASE
    WHEN indexname IN (
      'idx_sf_shipments_unique_whole_order',
      'idx_sf_shipments_unique_suborder',
      'idx_sf_shipments_shiprocket_shipment_id_active'
    ) THEN 'PASS'
    ELSE 'INFO'
  END AS check_status
FROM pg_indexes
WHERE schemaname = 'public'
  AND tablename = 'sf_shipments'
ORDER BY indexname;

-- 4. Verify ZERO permissive USING (true) / WITH CHECK (true) policies on shipping tables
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
  END AS policy_safety
FROM pg_policies
WHERE schemaname = 'public'
  AND tablename IN (
    'orders',
    'sf_shipments',
    'sf_seller_suborders',
    'sf_partners',
    'sf_shiprocket_webhook_events'
  )
ORDER BY tablename, policyname;

-- 5. Verify read-only snapshot of existing paid order `b0ce67cb-0a0f-4e59-b124-45695ac4f676`
SELECT
  o.id,
  o.customer_name,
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
