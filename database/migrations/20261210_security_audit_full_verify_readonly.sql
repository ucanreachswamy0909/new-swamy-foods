-- =============================================================================
-- SWAMY FOODS — READ-ONLY PRODUCTION DATABASE & SECURITY VERIFICATION QUERIES
-- File: database/migrations/20261210_security_audit_full_verify_readonly.sql
--
-- 100% READ-ONLY (SELECT statements ONLY). Safe to run in Supabase SQL Editor
-- before and after applying 20261210_security_audit_orders_rls_and_privacy_hardening.sql.
-- =============================================================================

-- 1. Verify presence and RLS status of all 12 marketplace tables + 8 core tables
SELECT
  t.expected_table,
  CASE WHEN c.oid IS NOT NULL THEN 'EXISTS' ELSE 'MISSING' END AS table_status,
  coalesce(c.relrowsecurity, false) AS rls_enabled,
  coalesce(c.relforcerowsecurity, false) AS rls_forced
FROM unnest(ARRAY[
  'orders',
  'products',
  'categories',
  'sf_profiles',
  'sf_coupons',
  'sf_audit_events',
  'sf_product_events',
  'sf_product_reviews',
  'sf_partners',
  'sf_seller_suborders',
  'sf_partner_settlements',
  'sf_refunds',
  'sf_seller_price_submissions',
  'sf_partner_documents',
  'sf_shipments',
  'sf_referrals',
  'sf_reward_ledger',
  'sf_partner_order_alerts',
  'sf_notification_events',
  'sf_push_subscriptions'
]) AS t(expected_table)
LEFT JOIN pg_class c
  ON c.relname = t.expected_table
  AND c.relnamespace = 'public'::regnamespace
  AND c.relkind = 'r'
ORDER BY t.expected_table;

-- 2. Verify `public.orders` table privileges (EXPECT: anon=false, authenticated=false, service_role=true)
SELECT
  'public.orders' AS target_table,
  has_table_privilege('anon', 'public.orders', 'SELECT') AS anon_can_select,
  has_table_privilege('authenticated', 'public.orders', 'SELECT') AS authenticated_can_select,
  has_table_privilege('service_role', 'public.orders', 'SELECT') AS service_role_can_select,
  has_table_privilege('service_role', 'public.orders', 'INSERT') AS service_role_can_insert,
  has_table_privilege('service_role', 'public.orders', 'UPDATE') AS service_role_can_update;

-- 3. Verify `public.orders` active RLS policies (EXPECT: sf_orders_customer_owner_select & sf_orders_admin_select, ZERO USING(true))
SELECT
  schemaname,
  tablename,
  policyname,
  permissive,
  roles,
  cmd,
  qual,
  with_check
FROM pg_policies
WHERE schemaname = 'public'
  AND tablename IN ('orders', 'sf_seller_suborders', 'sf_partners', 'sf_shipments')
ORDER BY tablename, policyname;

-- 4. Verify ZERO overly permissive USING (true) / WITH CHECK (true) policies on sensitive tables
SELECT
  tablename,
  policyname,
  cmd,
  qual,
  with_check
FROM pg_policies
WHERE schemaname = 'public'
  AND tablename IN (
    'orders',
    'sf_partners',
    'sf_seller_suborders',
    'sf_partner_settlements',
    'sf_refunds',
    'sf_seller_price_submissions',
    'sf_partner_documents',
    'sf_shipments',
    'sf_referrals',
    'sf_reward_ledger',
    'sf_partner_order_alerts',
    'sf_notification_events',
    'sf_push_subscriptions',
    'sf_audit_events'
  )
  AND (
    coalesce(qual, '') ~* '^\s*\(?\s*true\s*\)?\s*$'
    OR coalesce(with_check, '') ~* '^\s*\(?\s*true\s*\)?\s*$'
  );

-- 5. Verify ALL `SECURITY DEFINER` `sf_*` RPC functions are NOT executable by `anon` or `authenticated`
SELECT
  p.proname AS function_name,
  pg_get_function_identity_arguments(p.oid) AS arguments,
  has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_can_exec,
  has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated_can_exec,
  has_function_privilege('service_role', p.oid, 'EXECUTE') AS service_role_can_exec
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.prosecdef = true
  AND p.proname LIKE 'sf_%'
ORDER BY p.proname;

-- 6. Verify `public.orders.shipping_details` column exists
SELECT
  column_name,
  data_type,
  is_nullable
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name = 'orders'
  AND column_name IN ('shipping_details', 'order_status', 'payment_status', 'user_id')
ORDER BY column_name;

-- 7. Data integrity diagnostics (read-only counts for operational review)
SELECT
  (SELECT count(*) FROM public.orders) AS total_orders,
  (SELECT count(*) FROM public.orders WHERE payment_status = 'paid') AS paid_orders,
  (SELECT count(*) FROM public.sf_seller_suborders) AS total_suborders,
  (
    SELECT count(*)
    FROM public.orders o
    WHERE o.payment_status = 'paid'
      AND NOT EXISTS (
        SELECT 1 FROM public.sf_seller_suborders s WHERE s.order_id = o.id
      )
  ) AS paid_orders_without_suborders,
  (
    SELECT count(*)
    FROM public.sf_seller_suborders s
    JOIN public.orders o ON o.id = s.order_id
    WHERE o.order_status = 'cancelled'
      AND s.fulfillment_status NOT IN ('cancelled', 'rejected', 'delivered')
  ) AS cancelled_orders_with_active_suborders,
  (
    SELECT count(*)
    FROM public.sf_partner_order_alerts a
    JOIN public.orders o ON o.id = a.order_id
    WHERE o.order_status = 'cancelled'
      AND a.status IN ('pending', 'ringing', 'escalated')
  ) AS cancelled_orders_with_active_alerts;
