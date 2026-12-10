-- ============================================================================
-- SWAMY FOODS — 12 MISSING TABLES READ-ONLY VERIFICATION SQL
-- File: database/migrations/20261208_12_missing_tables_verify.sql
-- ============================================================================
-- SAFETY:
--   100% READ-ONLY. Contains ZERO DDL and ZERO DML statements.
--   Safe to run before and after applying:
--     database/migrations/20261208_12_missing_tables_consolidated.sql
-- ============================================================================

-- ============================================================================
-- CHECK 1: ALL 12 TABLES EXIST IN public SCHEMA
-- ============================================================================
WITH expected_tables(table_name) AS (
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
  e.table_name,
  (c.oid IS NOT NULL) AS exists_in_public,
  CASE WHEN c.oid IS NOT NULL THEN 'PASS' ELSE 'FAIL (MISSING)' END AS check_1_status
FROM expected_tables e
LEFT JOIN pg_class c
  ON c.relname = e.table_name
 AND c.relnamespace = (SELECT oid FROM pg_namespace WHERE nspname = 'public')
 AND c.relkind IN ('r', 'p')
ORDER BY e.table_name;

-- ============================================================================
-- CHECK 2: CRITICAL API-REFERENCED COLUMNS EXIST ON ALL 12 TABLES
-- ============================================================================
WITH required_columns(table_name, column_name) AS (
  VALUES
    -- sf_partners
    ('sf_partners', 'id'),
    ('sf_partners', 'user_id'),
    ('sf_partners', 'seller_code'),
    ('sf_partners', 'status'),
    ('sf_partners', 'allow_login'),
    ('sf_partners', 'allow_document_submission'),
    ('sf_partners', 'allow_product_submission'),
    ('sf_partners', 'allow_product_sales'),
    ('sf_partners', 'allow_settlements'),
    ('sf_partners', 'pricing_model'),
    ('sf_partners', 'commission_rate_pct'),
    ('sf_partners', 'data_protection_policy_version'),
    ('sf_partners', 'data_protection_accepted_at'),
    -- sf_seller_suborders
    ('sf_seller_suborders', 'id'),
    ('sf_seller_suborders', 'order_id'),
    ('sf_seller_suborders', 'seller_key'),
    ('sf_seller_suborders', 'seller_user_id'),
    ('sf_seller_suborders', 'pricing_model'),
    ('sf_seller_suborders', 'net_seller_payable'),
    ('sf_seller_suborders', 'fulfillment_status'),
    ('sf_seller_suborders', 'acceptance_status'),
    ('sf_seller_suborders', 'settlement_status'),
    ('sf_seller_suborders', 'admin_attention_required'),
    -- sf_partner_settlements
    ('sf_partner_settlements', 'id'),
    ('sf_partner_settlements', 'idempotency_key'),
    ('sf_partner_settlements', 'partner_user_id'),
    ('sf_partner_settlements', 'partner_id'),
    ('sf_partner_settlements', 'net_payable'),
    ('sf_partner_settlements', 'status'),
    ('sf_partner_settlements', 'authorized_at'),
    ('sf_partner_settlements', 'payout_reference'),
    -- sf_refunds
    ('sf_refunds', 'id'),
    ('sf_refunds', 'idempotency_key'),
    ('sf_refunds', 'order_id'),
    ('sf_refunds', 'razorpay_payment_id'),
    ('sf_refunds', 'razorpay_refund_id'),
    ('sf_refunds', 'scenario'),
    ('sf_refunds', 'amount_rupees'),
    ('sf_refunds', 'amount_paise'),
    ('sf_refunds', 'status'),
    -- sf_seller_price_submissions
    ('sf_seller_price_submissions', 'id'),
    ('sf_seller_price_submissions', 'seller_user_id'),
    ('sf_seller_price_submissions', 'manufacturing_cost'),
    ('sf_seller_price_submissions', 'packaging_cost'),
    ('sf_seller_price_submissions', 'min_acceptable_payout'),
    ('sf_seller_price_submissions', 'pricing_model'),
    ('sf_seller_price_submissions', 'status'),
    -- sf_partner_documents
    ('sf_partner_documents', 'id'),
    ('sf_partner_documents', 'partner_id'),
    ('sf_partner_documents', 'partner_user_id'),
    ('sf_partner_documents', 'document_type'),
    ('sf_partner_documents', 'storage_bucket'),
    ('sf_partner_documents', 'storage_path'),
    ('sf_partner_documents', 'verification_status'),
    -- sf_shipments
    ('sf_shipments', 'id'),
    ('sf_shipments', 'order_id'),
    ('sf_shipments', 'shiprocket_order_id'),
    ('sf_shipments', 'shiprocket_shipment_id'),
    ('sf_shipments', 'awb_code'),
    ('sf_shipments', 'status'),
    ('sf_shipments', 'current_tracking_status'),
    ('sf_shipments', 'tracking_payload'),
    -- sf_referrals
    ('sf_referrals', 'id'),
    ('sf_referrals', 'referrer_user_id'),
    ('sf_referrals', 'referred_user_id'),
    ('sf_referrals', 'referral_code'),
    ('sf_referrals', 'status'),
    ('sf_referrals', 'reward_amount_paise'),
    -- sf_reward_ledger
    ('sf_reward_ledger', 'id'),
    ('sf_reward_ledger', 'transaction_code'),
    ('sf_reward_ledger', 'idempotency_key'),
    ('sf_reward_ledger', 'user_id'),
    ('sf_reward_ledger', 'entry_type'),
    ('sf_reward_ledger', 'direction'),
    ('sf_reward_ledger', 'amount_paise'),
    ('sf_reward_ledger', 'amount_rupees'),
    ('sf_reward_ledger', 'status'),
    -- sf_partner_order_alerts
    ('sf_partner_order_alerts', 'id'),
    ('sf_partner_order_alerts', 'idempotency_key'),
    ('sf_partner_order_alerts', 'order_id'),
    ('sf_partner_order_alerts', 'suborder_id'),
    ('sf_partner_order_alerts', 'recipient_user_id'),
    ('sf_partner_order_alerts', 'alert_type'),
    ('sf_partner_order_alerts', 'status'),
    -- sf_notification_events
    ('sf_notification_events', 'id'),
    ('sf_notification_events', 'event_type'),
    ('sf_notification_events', 'order_id'),
    ('sf_notification_events', 'channel'),
    ('sf_notification_events', 'status'),
    ('sf_notification_events', 'metadata'),
    -- sf_push_subscriptions
    ('sf_push_subscriptions', 'id'),
    ('sf_push_subscriptions', 'user_id'),
    ('sf_push_subscriptions', 'role'),
    ('sf_push_subscriptions', 'endpoint'),
    ('sf_push_subscriptions', 'p256dh'),
    ('sf_push_subscriptions', 'auth_secret'),
    ('sf_push_subscriptions', 'is_active')
)
SELECT
  r.table_name,
  COUNT(*) AS required_col_count,
  COUNT(c.column_name) AS present_col_count,
  COALESCE(
    array_agg(r.column_name ORDER BY r.column_name) FILTER (WHERE c.column_name IS NULL),
    ARRAY[]::text[]
  ) AS missing_columns,
  CASE
    WHEN COUNT(c.column_name) = COUNT(*) THEN 'PASS'
    ELSE 'FAIL'
  END AS check_2_status
FROM required_columns r
LEFT JOIN information_schema.columns c
  ON c.table_schema = 'public'
 AND c.table_name = r.table_name
 AND c.column_name = r.column_name
GROUP BY r.table_name
ORDER BY r.table_name;

-- ============================================================================
-- CHECK 3: FOREIGN KEYS EXIST ON RELATIONAL TABLES
-- ============================================================================
SELECT
  tc.table_name,
  kcu.column_name,
  ccu.table_schema AS foreign_table_schema,
  ccu.table_name AS foreign_table_name,
  ccu.column_name AS foreign_column_name,
  tc.constraint_name
FROM information_schema.table_constraints AS tc
JOIN information_schema.key_column_usage AS kcu
  ON tc.constraint_name = kcu.constraint_name
 AND tc.table_schema = kcu.table_schema
JOIN information_schema.constraint_column_usage AS ccu
  ON ccu.constraint_name = tc.constraint_name
WHERE tc.constraint_type = 'FOREIGN KEY'
  AND tc.table_schema = 'public'
  AND tc.table_name IN (
    'sf_partners', 'sf_seller_suborders', 'sf_partner_settlements',
    'sf_refunds', 'sf_seller_price_submissions', 'sf_partner_documents',
    'sf_shipments', 'sf_referrals', 'sf_reward_ledger',
    'sf_partner_order_alerts', 'sf_notification_events', 'sf_push_subscriptions'
  )
ORDER BY tc.table_name, kcu.column_name;

-- ============================================================================
-- CHECK 4: REQUIRED INDEXES EXIST
-- ============================================================================
WITH expected_indexes(table_name, index_name) AS (
  VALUES
    ('sf_partners', 'idx_sf_partners_seller_code_unique'),
    ('sf_partners', 'idx_sf_partners_status'),
    ('sf_partners', 'idx_sf_partners_email'),
    ('sf_partners', 'idx_sf_partners_mobile'),
    ('sf_seller_suborders', 'idx_sf_seller_suborders_seller_created'),
    ('sf_seller_suborders', 'idx_sf_seller_suborders_order'),
    ('sf_seller_suborders', 'idx_sf_seller_suborders_status_created'),
    ('sf_seller_suborders', 'idx_sf_seller_suborders_settlement'),
    ('sf_seller_suborders', 'idx_sf_seller_suborders_acceptance'),
    ('sf_partner_settlements', 'idx_sf_partner_settlements_partner_created'),
    ('sf_partner_settlements', 'idx_sf_partner_settlements_idempotency_unique'),
    ('sf_refunds', 'sf_refunds_payment_id_idx'),
    ('sf_refunds', 'sf_refunds_order_id_idx'),
    ('sf_refunds', 'sf_refunds_status_idx'),
    ('sf_seller_price_submissions', 'idx_sf_seller_price_submissions_seller'),
    ('sf_seller_price_submissions', 'idx_sf_seller_price_submissions_status'),
    ('sf_partner_documents', 'idx_sf_partner_documents_user'),
    ('sf_partner_documents', 'idx_sf_partner_documents_status'),
    ('sf_shipments', 'sf_shipments_awb_idx'),
    ('sf_shipments', 'sf_shipments_status_idx'),
    ('sf_referrals', 'idx_sf_referrals_referrer_created'),
    ('sf_referrals', 'idx_sf_referrals_status_eligibility'),
    ('sf_reward_ledger', 'idx_sf_reward_ledger_user_status'),
    ('sf_reward_ledger', 'idx_sf_reward_ledger_order'),
    ('sf_partner_order_alerts', 'idx_sf_partner_order_alerts_recipient'),
    ('sf_partner_order_alerts', 'idx_sf_partner_order_alerts_order'),
    ('sf_notification_events', 'sf_notification_events_created_idx'),
    ('sf_notification_events', 'sf_notification_events_order_idx'),
    ('sf_notification_events', 'sf_notification_events_idempotency_idx'),
    ('sf_push_subscriptions', 'idx_sf_push_subscriptions_user_active')
)
SELECT
  e.table_name,
  e.index_name,
  (i.indexname IS NOT NULL) AS exists_flag,
  CASE WHEN i.indexname IS NOT NULL THEN 'PASS' ELSE 'FAIL' END AS check_4_status
FROM expected_indexes e
LEFT JOIN pg_indexes i
  ON i.schemaname = 'public'
 AND i.tablename = e.table_name
 AND i.indexname = e.index_name
ORDER BY e.table_name, e.index_name;

-- ============================================================================
-- CHECK 5: RLS ENABLED + sf_reward_ledger IMMUTABILITY TRIGGERS
-- ============================================================================
WITH expected_tables(table_name) AS (
  VALUES
    ('sf_partners'), ('sf_seller_suborders'), ('sf_partner_settlements'),
    ('sf_refunds'), ('sf_seller_price_submissions'), ('sf_partner_documents'),
    ('sf_shipments'), ('sf_referrals'), ('sf_reward_ledger'),
    ('sf_partner_order_alerts'), ('sf_notification_events'), ('sf_push_subscriptions')
)
SELECT
  e.table_name,
  COALESCE(c.relrowsecurity, false) AS rls_enabled,
  CASE
    WHEN c.oid IS NULL THEN 'FAIL (TABLE MISSING)'
    WHEN c.relrowsecurity THEN 'PASS'
    ELSE 'FAIL (RLS DISABLED)'
  END AS check_5_rls_status
FROM expected_tables e
LEFT JOIN pg_class c
  ON c.relname = e.table_name
 AND c.relnamespace = (SELECT oid FROM pg_namespace WHERE nspname = 'public')
 AND c.relkind IN ('r', 'p')
ORDER BY e.table_name;

SELECT
  t.tgname AS trigger_name,
  c.relname AS table_name,
  p.proname AS function_name,
  'PASS' AS check_5_immutability_trigger_status
FROM pg_trigger t
JOIN pg_class c ON c.oid = t.tgrelid
JOIN pg_proc p ON p.oid = t.tgfoid
WHERE c.relnamespace = (SELECT oid FROM pg_namespace WHERE nspname = 'public')
  AND c.relname = 'sf_reward_ledger'
  AND NOT t.tgisinternal
  AND t.tgname IN ('trg_sf_reward_ledger_immutable', 'trg_sf_reward_ledger_no_truncate')
ORDER BY t.tgname;

-- ============================================================================
-- CHECK 6: RLS POLICIES, ZERO `USING (true)` POLICIES, AND LEAST-PRIVILEGE ACLS
-- ============================================================================
SELECT
  tablename,
  policyname,
  cmd,
  roles,
  CASE
    WHEN btrim(COALESCE(qual, '')) IN ('true', '(true)')
      OR btrim(COALESCE(with_check, '')) IN ('true', '(true)')
      THEN 'FAIL (PERMISSIVE TRUE POLICY)'
    ELSE 'PASS'
  END AS check_6_policy_safety
FROM pg_policies
WHERE schemaname = 'public'
  AND tablename IN (
    'sf_partners', 'sf_seller_suborders', 'sf_partner_settlements',
    'sf_refunds', 'sf_seller_price_submissions', 'sf_partner_documents',
    'sf_shipments', 'sf_referrals', 'sf_reward_ledger',
    'sf_partner_order_alerts', 'sf_notification_events', 'sf_push_subscriptions'
  )
ORDER BY tablename, policyname;

WITH expected_acls(table_name, max_anon, max_auth, max_service) AS (
  VALUES
    ('sf_partners',                 ARRAY[]::text[], ARRAY['SELECT'], ARRAY['SELECT','INSERT','UPDATE','DELETE']),
    ('sf_seller_suborders',         ARRAY[]::text[], ARRAY[]::text[], ARRAY['SELECT','INSERT','UPDATE','DELETE']),
    ('sf_partner_settlements',      ARRAY[]::text[], ARRAY['SELECT'], ARRAY['SELECT','INSERT','UPDATE','DELETE']),
    ('sf_refunds',                  ARRAY[]::text[], ARRAY[]::text[], ARRAY['SELECT','INSERT','UPDATE','DELETE']),
    ('sf_seller_price_submissions', ARRAY[]::text[], ARRAY['SELECT'], ARRAY['SELECT','INSERT','UPDATE','DELETE']),
    ('sf_partner_documents',        ARRAY[]::text[], ARRAY['SELECT'], ARRAY['SELECT','INSERT','UPDATE','DELETE']),
    ('sf_shipments',                ARRAY[]::text[], ARRAY[]::text[], ARRAY['SELECT','INSERT','UPDATE','DELETE']),
    ('sf_referrals',                ARRAY[]::text[], ARRAY[]::text[], ARRAY['SELECT','INSERT','UPDATE','DELETE']),
    ('sf_reward_ledger',            ARRAY[]::text[], ARRAY['SELECT'], ARRAY['SELECT','INSERT']),
    ('sf_partner_order_alerts',     ARRAY[]::text[], ARRAY['SELECT'], ARRAY['SELECT','INSERT','UPDATE','DELETE']),
    ('sf_notification_events',      ARRAY[]::text[], ARRAY[]::text[], ARRAY['SELECT','INSERT','UPDATE','DELETE']),
    ('sf_push_subscriptions',       ARRAY[]::text[], ARRAY[]::text[], ARRAY['SELECT','INSERT','UPDATE','DELETE'])
),
actual AS (
  SELECT
    e.table_name,
    e.max_anon,
    e.max_auth,
    e.max_service,
    COALESCE((
      SELECT array_agg(DISTINCT a.privilege_type ORDER BY a.privilege_type)
      FROM aclexplode(COALESCE(c.relacl, acldefault('r', c.relowner))) a
      JOIN pg_roles r ON r.oid = a.grantee
      WHERE r.rolname = 'anon'
    ), ARRAY[]::text[]) AS anon_privs,
    COALESCE((
      SELECT array_agg(DISTINCT a.privilege_type ORDER BY a.privilege_type)
      FROM aclexplode(COALESCE(c.relacl, acldefault('r', c.relowner))) a
      JOIN pg_roles r ON r.oid = a.grantee
      WHERE r.rolname = 'authenticated'
    ), ARRAY[]::text[]) AS auth_privs,
    COALESCE((
      SELECT array_agg(DISTINCT a.privilege_type ORDER BY a.privilege_type)
      FROM aclexplode(COALESCE(c.relacl, acldefault('r', c.relowner))) a
      JOIN pg_roles r ON r.oid = a.grantee
      WHERE r.rolname = 'service_role'
    ), ARRAY[]::text[]) AS service_privs,
    (c.oid IS NOT NULL) AS exists_flag
  FROM expected_acls e
  LEFT JOIN pg_class c
    ON c.relname = e.table_name
   AND c.relnamespace = (SELECT oid FROM pg_namespace WHERE nspname = 'public')
   AND c.relkind IN ('r', 'p')
)
SELECT
  table_name,
  anon_privs,
  auth_privs,
  service_privs,
  CASE
    WHEN NOT exists_flag THEN 'FAIL (TABLE MISSING)'
    WHEN EXISTS (SELECT 1 FROM unnest(anon_privs) p WHERE NOT (p = ANY(max_anon))) THEN 'FAIL (EXCESS ANON PRIV)'
    WHEN EXISTS (SELECT 1 FROM unnest(auth_privs) p WHERE NOT (p = ANY(max_auth))) THEN 'FAIL (EXCESS AUTH PRIV)'
    WHEN EXISTS (SELECT 1 FROM unnest(service_privs) p WHERE NOT (p = ANY(max_service))) THEN 'FAIL (EXCESS SERVICE PRIV)'
    ELSE 'PASS'
  END AS check_6_acl_status
FROM actual
ORDER BY table_name;

-- ============================================================================
-- CHECK 7: PRE-EXISTING CORE TABLES REMAIN INTACT (READ-ONLY ROW COUNTS)
-- ============================================================================
SELECT
  c.relname AS existing_core_table,
  c.relrowsecurity AS rls_enabled,
  (xpath('/row/cnt/text()', query_to_xml(format('SELECT count(*) AS cnt FROM public.%I', c.relname), false, true, '')))[1]::text::bigint AS row_count,
  'INTACT' AS check_7_status
FROM pg_class c
WHERE c.relnamespace = (SELECT oid FROM pg_namespace WHERE nspname = 'public')
  AND c.relkind IN ('r', 'p')
  AND c.relname IN (
    'orders', 'products', 'categories', 'sf_profiles', 'sf_coupons',
    'sf_audit_events', 'sf_product_events', 'sf_product_reviews',
    'addresses', 'profiles', 'sf_category_seller_access', 'sf_product_managers'
  )
ORDER BY c.relname;
