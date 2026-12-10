-- ============================================================================
-- SWAMY FOODS — CLEAN REBUILD PHASE 1: FULL READ-ONLY LIVE DISCOVERY
-- Target Existing Project: fhsjvhiwrlxwufidfuba (https://www.swamyfoods.co.in/)
--
-- SAFETY GUARANTEE:
--   * 100% READ-ONLY SELECT queries ONLY.
--   * ZERO DDL, ZERO DML, ZERO destructive statements.
--   * Run in Supabase SQL Editor BEFORE any cleanup to capture exact row counts,
--     FK graph, RLS/grants, triggers, functions, auth accounts, and Storage files.
-- ============================================================================

-- 1. ALL PUBLIC TABLES, RLS STATUS & ESTIMATED ROW COUNTS
SELECT
  c.relname AS table_name,
  c.relrowsecurity AS rls_enabled,
  c.relforcerowsecurity AS rls_forced,
  GREATEST(c.reltuples::bigint, 0) AS est_rows
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relkind = 'r'
ORDER BY c.relname;

-- 2. ALL FOREIGN KEY RELATIONSHIPS (PARENT-CHILD DEPENDENCY ORDER FOR CLEANUP)
SELECT
  tc.table_name AS child_table,
  kcu.column_name AS child_column,
  ccu.table_schema AS parent_schema,
  ccu.table_name AS parent_table,
  ccu.column_name AS parent_column,
  rc.delete_rule,
  tc.constraint_name
FROM information_schema.table_constraints tc
JOIN information_schema.key_column_usage kcu
  ON tc.constraint_name = kcu.constraint_name
  AND tc.table_schema = kcu.table_schema
JOIN information_schema.constraint_column_usage ccu
  ON ccu.constraint_name = tc.constraint_name
JOIN information_schema.referential_constraints rc
  ON rc.constraint_name = tc.constraint_name
  AND rc.constraint_schema = tc.table_schema
WHERE tc.table_schema = 'public'
  AND tc.constraint_type = 'FOREIGN KEY'
ORDER BY ccu.table_name, tc.table_name;

-- 3. ALL TRIGGERS ON PUBLIC TABLES (NOTE IMMUTABLE LEDGER TRIGGERS BEFORE CLEANUP)
SELECT
  event_object_table AS table_name,
  trigger_name,
  action_timing,
  string_agg(event_manipulation, ', ' ORDER BY event_manipulation) AS events,
  action_statement
FROM information_schema.triggers
WHERE trigger_schema = 'public'
GROUP BY event_object_table, trigger_name, action_timing, action_statement
ORDER BY event_object_table, trigger_name;

-- 4. ALL PUBLIC FUNCTIONS & SECURITY DEFINER / SEARCH_PATH STATUS
SELECT
  p.proname AS function_name,
  pg_get_function_identity_arguments(p.oid) AS args,
  p.prosecdef AS is_security_definer,
  COALESCE(array_to_string(p.proconfig, ', '), 'UNSET') AS config_settings
FROM pg_catalog.pg_proc p
JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
ORDER BY p.proname;

-- 5. ALL PUBLIC VIEWS
SELECT
  schemaname,
  viewname,
  viewowner
FROM pg_catalog.pg_views
WHERE schemaname = 'public'
ORDER BY viewname;

-- 6. ALL INDEXES ON PUBLIC TABLES
SELECT
  tablename,
  indexname,
  indexdef
FROM pg_catalog.pg_indexes
WHERE schemaname = 'public'
ORDER BY tablename, indexname;

-- 7. AUTH USERS & PROFILE CLASSIFICATION (NON-SECRET SUMMARY — IDENTIFY OWNER ADMIN UUID)
--    Use this result to confirm WHICH user_id(s) MUST be preserved as Admin!
SELECT
  u.id AS auth_user_id,
  LEFT(COALESCE(u.email, ''), 3) || '***@' || SPLIT_PART(COALESCE(u.email, ''), '@', 2) AS masked_email,
  p.role AS sf_profile_role,
  p.is_active AS sf_profile_active,
  u.created_at,
  u.last_sign_in_at,
  (SELECT COUNT(*) FROM public.orders o WHERE o.user_id = u.id) AS order_count,
  (SELECT COUNT(*) FROM public.products pr WHERE pr.owner_id = u.id) AS owned_product_count
FROM auth.users u
LEFT JOIN public.sf_profiles p ON p.user_id = u.id
ORDER BY
  CASE WHEN p.role = 'admin' THEN 0 ELSE 1 END,
  u.created_at ASC;

-- 8. CURRENT PRODUCTS, VARIANTS, WEIGHTS, STOCK & IMAGE FILENAMES
SELECT
  id,
  name,
  category,
  price,
  sf_mrp,
  stock,
  sf_weight_grams,
  sf_variant_group,
  sf_halwa_type,
  sf_packaging,
  sf_length_cm,
  sf_breadth_cm,
  sf_height_cm,
  owner_id,
  is_active,
  deleted_at
FROM public.products
ORDER BY name ASC;

-- 9. ORDERS, PAYMENTS, REFUNDS & SHIPMENTS COUNTS SUMMARY
SELECT
  (SELECT COUNT(*) FROM public.orders) AS total_orders,
  (SELECT COUNT(*) FROM public.addresses) AS total_legacy_addresses,
  (SELECT COUNT(*) FROM public.products WHERE deleted_at IS NULL) AS active_products,
  (SELECT COUNT(*) FROM public.products WHERE deleted_at IS NOT NULL) AS trashed_products,
  (SELECT COUNT(*) FROM auth.users) AS total_auth_users,
  (SELECT COUNT(*) FROM public.sf_profiles) AS total_sf_profiles,
  (SELECT COUNT(*) FROM public.sf_profiles WHERE role = 'admin' AND is_active = true) AS active_admin_profiles;

-- 10. STORAGE BUCKETS & STORED FILE INVENTORY
SELECT
  b.id AS bucket_id,
  b.public AS is_public_bucket,
  COUNT(o.id) AS stored_file_count,
  COALESCE(SUM((o.metadata->>'size')::bigint), 0) AS total_bytes
FROM storage.buckets b
LEFT JOIN storage.objects o ON o.bucket_id = b.id
GROUP BY b.id, b.public
ORDER BY b.id;

SELECT
  bucket_id,
  name AS object_path,
  created_at,
  (metadata->>'size')::bigint AS size_bytes,
  metadata->>'mimetype' AS mime_type
FROM storage.objects
ORDER BY bucket_id, name;

-- 11. MIGRATION INSTALLATION FINGERPRINT (CHECK WHICH 20261023..20261207 FEATURES EXIST)
SELECT
  feature_check,
  is_installed
FROM (
  VALUES
    ('20261023 categories + sf_category_seller_access', to_regclass('public.sf_category_seller_access') IS NOT NULL),
    ('20261118 sf_shipping_settings', to_regclass('public.sf_shipping_settings') IS NOT NULL),
    ('20261120 sf_payment_intents + sf_razorpay_webhook_events', to_regclass('public.sf_payment_intents') IS NOT NULL AND to_regclass('public.sf_razorpay_webhook_events') IS NOT NULL),
    ('20261123 sf_refunds + sf_shipments + sf_store_settings', to_regclass('public.sf_refunds') IS NOT NULL AND to_regclass('public.sf_shipments') IS NOT NULL AND to_regclass('public.sf_store_settings') IS NOT NULL),
    ('20261124 sf_homepage_sections + sf_video_reviews', to_regclass('public.sf_homepage_sections') IS NOT NULL AND to_regclass('public.sf_video_reviews') IS NOT NULL),
    ('20261125 sf_feature_controls', to_regclass('public.sf_feature_controls') IS NOT NULL),
    ('20261126 sf_partners + sf_seller_suborders', to_regclass('public.sf_partners') IS NOT NULL AND to_regclass('public.sf_seller_suborders') IS NOT NULL),
    ('20261128 sf_seller_price_submissions + sf_partner_order_alerts', to_regclass('public.sf_seller_price_submissions') IS NOT NULL AND to_regclass('public.sf_partner_order_alerts') IS NOT NULL),
    ('20261129 sf_partner_documents + sf_partner_activity_logs', to_regclass('public.sf_partner_documents') IS NOT NULL AND to_regclass('public.sf_partner_activity_logs') IS NOT NULL),
    ('20261201 sf_referrals + sf_reward_ledger', to_regclass('public.sf_referrals') IS NOT NULL AND to_regclass('public.sf_reward_ledger') IS NOT NULL),
    ('20261202 sf_customer_addresses + sf_support_tickets', to_regclass('public.sf_customer_addresses') IS NOT NULL AND to_regclass('public.sf_support_tickets') IS NOT NULL),
    ('20261204 sf_product_history + sf_product_import_batches', to_regclass('public.sf_product_history') IS NOT NULL AND to_regclass('public.sf_product_import_batches') IS NOT NULL),
    ('20261205 sf_halwa_book_store', to_regclass('public.sf_halwa_book_store') IS NOT NULL),
    ('20261207 sf_partner_privacy_incidents (Customer Data Protection)', to_regclass('public.sf_partner_privacy_incidents') IS NOT NULL)
) AS checks(feature_check, is_installed);
