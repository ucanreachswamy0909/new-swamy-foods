-- =============================================================================
-- SWAMY FOODS — Multi-Seller Shiprocket Fulfillment & Privacy RLS Verification
-- File: database/migrations/20261208_seller_shipments_and_privacy_rls_verify.sql
--
-- Strictly READ-ONLY (100% SELECT queries — zero DDL, zero DML, zero mutations).
-- Run in Supabase SQL Editor AFTER applying:
--   1. database/migrations/20261208_12_missing_tables_consolidated.sql
--   2. database/migrations/20261208_seller_shipments_and_privacy_rls.sql
-- =============================================================================

-- 1. Verify required columns & data types on `sf_shipments`, `sf_seller_suborders`, `sf_partners`
--    (Confirm `sf_shipments` has `status` and does NOT have a bogus `shipment_status` column.)
SELECT
  table_name,
  column_name,
  data_type,
  is_nullable,
  column_default
FROM information_schema.columns
WHERE table_schema = 'public'
  AND (
    (table_name = 'sf_shipments' AND column_name IN (
      'id', 'order_id', 'suborder_id', 'seller_user_id', 'status', 'shipment_status',
      'shiprocket_order_id', 'shiprocket_shipment_id', 'awb_code', 'courier_name',
      'pickup_location', 'package_weight_grams', 'package_length_cm',
      'package_breadth_cm', 'package_height_cm', 'label_url',
      'label_generated_at', 'created_by_user_id', 'created_by_role'
    ))
    OR (table_name = 'sf_seller_suborders' AND column_name IN (
      'id', 'order_id', 'seller_user_id', 'fulfillment_status',
      'shiprocket_order_id', 'shiprocket_shipment_id', 'shipment_status',
      'awb_code', 'courier_name'
    ))
    OR (table_name = 'sf_partners' AND column_name IN (
      'id', 'user_id', 'status', 'allow_login', 'shiprocket_pickup_location'
    ))
  )
ORDER BY table_name, column_name;

-- 2. Verify foreign keys & CHECK constraints on `public.sf_shipments`
--    Expected: fk_sf_shipments_suborder_id, fk_sf_shipments_seller_user_id,
--    fk_sf_shipments_created_by_user_id, chk_sf_shipments_scope_consistency,
--    and NO legacy `sf_shipments_order_id_key`.
SELECT
  conname AS constraint_name,
  contype AS constraint_type,
  pg_get_constraintdef(oid) AS constraint_definition
FROM pg_constraint
WHERE conrelid = 'public.sf_shipments'::regclass
ORDER BY contype, conname;

-- 3. Verify partial unique indexes & lookup indexes on `public.sf_shipments`
--    Expected: `idx_sf_shipments_unique_whole_order` and `idx_sf_shipments_unique_suborder`
--    MUST predicate on `status` (NEVER `shipment_status`).
SELECT
  indexname,
  indexdef
FROM pg_indexes
WHERE schemaname = 'public'
  AND tablename IN ('sf_shipments', 'sf_seller_suborders')
ORDER BY tablename, indexname;

-- 4. Verify integrity trigger on `public.sf_shipments`
SELECT
  t.tgname AS trigger_name,
  pg_get_triggerdef(t.oid) AS trigger_definition
FROM pg_trigger t
JOIN pg_class c ON c.oid = t.tgrelid
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relname = 'sf_shipments'
  AND NOT t.tgisinternal
ORDER BY t.tgname;

-- 5. Verify atomic upsert RPC `public.sf_upsert_shipment_atomic` exists, is SECURITY DEFINER,
--    has pinned `search_path`, and grants EXECUTE ONLY to `service_role`.
SELECT
  p.proname AS function_name,
  p.prosecdef AS is_security_definer,
  p.proconfig AS function_config,
  has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_can_execute,
  has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated_can_execute,
  has_function_privilege('service_role', p.oid, 'EXECUTE') AS service_role_can_execute
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN ('sf_upsert_shipment_atomic', 'sf_shipments_enforce_integrity')
ORDER BY p.proname;

-- 6. Verify Row Level Security (RLS) is ENABLED on all 5 core tables
SELECT
  c.relname AS table_name,
  c.relrowsecurity AS rls_enabled,
  c.relforcerowsecurity AS rls_forced
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relname IN (
    'orders',
    'sf_shipments',
    'sf_seller_suborders',
    'sf_partners',
    'sf_profiles'
  )
ORDER BY c.relname;

-- 7. Inspect ALL active RLS policies on `orders`, `sf_shipments`,
--    `sf_seller_suborders`, `sf_partners`, and `sf_profiles`
--    (Confirm ZERO permissive `USING (true)` policies and ZERO `sf_seller_suborders_seller_read_own`.)
SELECT
  tablename,
  policyname,
  permissive,
  roles,
  cmd,
  qual,
  with_check
FROM pg_policies
WHERE schemaname = 'public'
  AND tablename IN (
    'orders',
    'sf_shipments',
    'sf_seller_suborders',
    'sf_partners',
    'sf_profiles'
  )
ORDER BY tablename, policyname;

-- 8. Verify table grants for `anon`, `authenticated`, and `service_role`
--    Expected: `anon` = ZERO privileges; `authenticated` = ZERO privileges on
--    `orders`, `sf_shipments`, `sf_seller_suborders`, `sf_partners` (SELECT-only on `sf_profiles`).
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
    'sf_profiles'
  )
  AND grantee IN ('anon', 'authenticated', 'service_role')
GROUP BY table_name, grantee
ORDER BY table_name, grantee;

-- 9. Verify zero active duplicate shipments violate partial uniqueness
SELECT
  'whole_order_active_duplicates' AS check_name,
  COUNT(*) AS duplicate_groups
FROM (
  SELECT order_id
  FROM public.sf_shipments
  WHERE suborder_id IS NULL
    AND COALESCE(LOWER(status), '') <> 'cancelled'
  GROUP BY order_id
  HAVING COUNT(*) > 1
) d
UNION ALL
SELECT
  'suborder_active_duplicates' AS check_name,
  COUNT(*) AS duplicate_groups
FROM (
  SELECT suborder_id
  FROM public.sf_shipments
  WHERE suborder_id IS NOT NULL
    AND COALESCE(LOWER(status), '') <> 'cancelled'
  GROUP BY suborder_id
  HAVING COUNT(*) > 1
) s;

-- 10. Verify existing business data row counts are preserved intact
SELECT 'orders' AS table_name, COUNT(*) AS row_count FROM public.orders
UNION ALL
SELECT 'sf_seller_suborders' AS table_name, COUNT(*) AS row_count FROM public.sf_seller_suborders
UNION ALL
SELECT 'sf_shipments_total' AS table_name, COUNT(*) AS row_count FROM public.sf_shipments
UNION ALL
SELECT 'sf_shipments_active' AS table_name, COUNT(*) AS row_count
  FROM public.sf_shipments WHERE COALESCE(LOWER(status), '') <> 'cancelled'
UNION ALL
SELECT 'sf_shipments_cancelled' AS table_name, COUNT(*) AS row_count
  FROM public.sf_shipments WHERE COALESCE(LOWER(status), '') = 'cancelled'
UNION ALL
SELECT 'sf_partners' AS table_name, COUNT(*) AS row_count FROM public.sf_partners
UNION ALL
SELECT 'sf_profiles' AS table_name, COUNT(*) AS row_count FROM public.sf_profiles;
