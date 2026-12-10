-- =============================================================================
-- SWAMY FOODS — READ-ONLY CUSTOMER PRIVACY & RLS SECURITY AUDIT SCRIPT
-- File: database/migrations/20261207_customer_privacy_rls_audit_readonly.sql
--
-- PURPOSE:
--   100% READ-ONLY inspection script (SELECT statements only — ZERO changes).
--   Run in Supabase SQL Editor (Staging first, then Production) BEFORE applying
--   `20261207_marketplace_customer_data_protection_candidate.sql` to verify:
--     1. Actual columns on pre-existing tables (especially `public.profiles`,
--        `public.sf_profiles`, `public.addresses`, `public.orders`, `public.sf_audit_events`).
--     2. Whether RLS is enabled & forced on every customer-data / marketplace table.
--     3. Every active RLS policy (flagging overly permissive `USING (true)` rules).
--     4. Table privileges for `PUBLIC`, `anon`, `authenticated`, and `service_role`.
--     5. Views in `public` and whether `security_invoker` is enabled.
--     6. `SECURITY DEFINER` functions, their `search_path`, and `EXECUTE` grants.
--     7. Foreign key relationships touching customer PII tables.
-- =============================================================================

-- 1. TABLE EXISTENCE & RLS STATUS ACROSS ALL CUSTOMER / MARKETPLACE TABLES
SELECT
  t.table_name,
  (c.oid IS NOT NULL) AS table_exists,
  COALESCE(c.relrowsecurity, false) AS rls_enabled,
  COALESCE(c.relforcerowsecurity, false) AS rls_forced
FROM (
  VALUES
    ('profiles'),
    ('sf_profiles'),
    ('addresses'),
    ('sf_customer_addresses'),
    ('orders'),
    ('sf_seller_suborders'),
    ('sf_partners'),
    ('sf_partner_documents'),
    ('sf_partner_order_alerts'),
    ('sf_partner_activity_logs'),
    ('sf_partner_notifications'),
    ('sf_partner_privacy_incidents'),
    ('sf_refunds'),
    ('sf_shipments'),
    ('sf_notification_events'),
    ('sf_audit_events')
) AS t(table_name)
LEFT JOIN pg_catalog.pg_namespace n
  ON n.nspname = 'public'
LEFT JOIN pg_catalog.pg_class c
  ON c.relnamespace = n.oid
  AND c.relname = t.table_name
  AND c.relkind = 'r'
ORDER BY t.table_name;

-- 2. ACTUAL COLUMNS ON PRE-EXISTING BASE TABLES (VERIFY BEFORE WRITING POLICIES)
--    Pay special attention to `public.profiles` (`id` vs `user_id`) and `public.addresses`.
SELECT
  table_name,
  ordinal_position,
  column_name,
  data_type,
  is_nullable
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name IN (
    'profiles',
    'sf_profiles',
    'addresses',
    'sf_customer_addresses',
    'orders',
    'sf_audit_events',
    'sf_partners',
    'sf_seller_suborders'
  )
ORDER BY table_name, ordinal_position;

-- 3. ALL ACTIVE RLS POLICIES (FLAG ANY `USING (true)` OR WIDE AUTHENTICATED READS)
SELECT
  tablename,
  policyname,
  permissive,
  roles,
  cmd,
  qual AS using_expression,
  with_check AS with_check_expression,
  CASE
    WHEN COALESCE(qual, '') ~* '^\s*\(?\s*true\s*\)?\s*$'
      AND tablename IN (
        'profiles', 'sf_profiles', 'addresses', 'sf_customer_addresses',
        'orders', 'sf_seller_suborders', 'sf_partners', 'sf_partner_documents',
        'sf_partner_order_alerts', 'sf_partner_activity_logs', 'sf_partner_notifications',
        'sf_partner_privacy_incidents', 'sf_refunds', 'sf_shipments',
        'sf_notification_events', 'sf_audit_events'
      )
    THEN 'REVIEW_REQUIRED_PERMISSIVE_TRUE'
    ELSE 'OK_REVIEW_LOGIC'
  END AS risk_flag
FROM pg_policies
WHERE schemaname = 'public'
  AND tablename IN (
    'profiles',
    'sf_profiles',
    'addresses',
    'sf_customer_addresses',
    'orders',
    'sf_seller_suborders',
    'sf_partners',
    'sf_partner_documents',
    'sf_partner_order_alerts',
    'sf_partner_activity_logs',
    'sf_partner_notifications',
    'sf_partner_privacy_incidents',
    'sf_refunds',
    'sf_shipments',
    'sf_notification_events',
    'sf_audit_events'
  )
ORDER BY tablename, policyname;

-- 4. TABLE PRIVILEGES FOR PUBLIC, ANON, AUTHENTICATED, SERVICE_ROLE
SELECT
  table_name,
  grantee,
  string_agg(privilege_type, ', ' ORDER BY privilege_type) AS privileges
FROM information_schema.role_table_grants
WHERE table_schema = 'public'
  AND grantee IN ('PUBLIC', 'anon', 'authenticated', 'service_role')
  AND table_name IN (
    'profiles',
    'sf_profiles',
    'addresses',
    'sf_customer_addresses',
    'orders',
    'sf_seller_suborders',
    'sf_partners',
    'sf_partner_documents',
    'sf_partner_order_alerts',
    'sf_partner_activity_logs',
    'sf_partner_notifications',
    'sf_partner_privacy_incidents',
    'sf_refunds',
    'sf_shipments',
    'sf_notification_events',
    'sf_audit_events'
  )
GROUP BY table_name, grantee
ORDER BY table_name, grantee;

-- 5. PUBLIC VIEWS & SECURITY_INVOKER STATUS
SELECT
  c.relname AS view_name,
  pg_get_userbyid(c.relowner) AS owner_role,
  COALESCE(
    (
      SELECT opt
      FROM unnest(COALESCE(c.reloptions, ARRAY[]::text[])) AS opt
      WHERE opt LIKE 'security_invoker=%'
      LIMIT 1
    ),
    'security_invoker=false (default)'
  ) AS invoker_setting
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relkind = 'v'
ORDER BY c.relname;

-- 6. SECURITY DEFINER FUNCTIONS, SEARCH_PATH, AND EXECUTE GRANTS
SELECT
  p.proname AS function_name,
  pg_get_function_identity_arguments(p.oid) AS args,
  p.prosecdef AS is_security_definer,
  COALESCE(array_to_string(p.proconfig, ', '), 'UNSET_SEARCH_PATH') AS config_settings,
  has_function_privilege('public', p.oid, 'EXECUTE') AS public_exec,
  has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_exec,
  has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated_exec,
  has_function_privilege('service_role', p.oid, 'EXECUTE') AS service_role_exec
FROM pg_catalog.pg_proc p
JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.prosecdef = true
ORDER BY p.proname;

-- 7. FOREIGN KEY RELATIONSHIPS ON CUSTOMER & MARKETPLACE TABLES
SELECT
  tc.table_name AS source_table,
  kcu.column_name AS source_column,
  ccu.table_name AS referenced_table,
  ccu.column_name AS referenced_column,
  tc.constraint_name
FROM information_schema.table_constraints AS tc
JOIN information_schema.key_column_usage AS kcu
  ON tc.constraint_name = kcu.constraint_name
  AND tc.table_schema = kcu.table_schema
JOIN information_schema.constraint_column_usage AS ccu
  ON ccu.constraint_name = tc.constraint_name
  AND ccu.table_schema = tc.table_schema
WHERE tc.constraint_type = 'FOREIGN KEY'
  AND tc.table_schema = 'public'
  AND (
    tc.table_name IN (
      'profiles', 'sf_profiles', 'addresses', 'sf_customer_addresses',
      'orders', 'sf_seller_suborders', 'sf_partners', 'sf_refunds',
      'sf_shipments', 'sf_notification_events', 'sf_audit_events',
      'sf_partner_privacy_incidents'
    )
    OR ccu.table_name IN ('profiles', 'sf_profiles', 'orders', 'sf_partners')
  )
ORDER BY tc.table_name, tc.constraint_name;
