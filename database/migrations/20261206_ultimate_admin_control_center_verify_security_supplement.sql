-- ============================================================================
-- SWAMY FOODS — READ-ONLY SECURITY VERIFICATION SUPPLEMENT (S1–S4)
-- ============================================================================
-- PURPOSE:
--   100% READ-ONLY companion audit to:
--     database/migrations/20261206_ultimate_admin_control_center_verify.sql (R5)
--   Checks three critical PostgreSQL hardening invariants not covered by R5:
--     * CHECK S1: `authenticated` excess table ACLs (TRUNCATE, REFERENCES,
--                 TRIGGER, and unexpected write DML on read-only/admin tables)
--                 across all 50 migration-managed tables.
--     * CHECK S2: `service_role` excess table ACLs (TRUNCATE, REFERENCES,
--                 TRIGGER across all 50 tables, plus UPDATE/DELETE on the 3
--                 immutable audit & financial ledgers).
--     * CHECK S3: Statement-level `BEFORE TRUNCATE` triggers on all 3
--                 immutable ledgers (`sf_product_history`,
--                 `sf_partner_activity_logs`, `sf_reward_ledger`).
--     * CHECK S4: Executive PASS/FAIL rollup across Checks S1–S3.
--
-- SAFETY:
--   - ZERO DDL, ZERO DML, ZERO schema/data mutations.
--   - Safe to run before and after applying:
--     database/migrations/20261206_ultimate_admin_control_center_consolidated_candidate.sql
-- ============================================================================

-- ============================================================================
-- CHECK S1: `authenticated` LEAST-PRIVILEGE TABLE ACL AUDIT (50 TABLES)
-- ============================================================================
WITH expected_auth_acls(table_name, max_allowed_auth_privs) AS (
  VALUES
    -- Strictly service_role-only (zero authenticated table privileges expected)
    ('sf_shipping_settings',          ARRAY[]::text[]),
    ('sf_razorpay_webhook_events',    ARRAY[]::text[]),
    ('sf_payment_intents',            ARRAY[]::text[]),
    ('sf_coupon_redemptions',         ARRAY[]::text[]),
    ('sf_coupon_events',              ARRAY[]::text[]),
    ('sf_offers',                     ARRAY[]::text[]),
    ('sf_refunds',                    ARRAY[]::text[]),
    ('sf_shipments',                  ARRAY[]::text[]),
    ('sf_order_events',               ARRAY[]::text[]),
    ('sf_notification_events',        ARRAY[]::text[]),
    ('sf_store_settings',             ARRAY[]::text[]),
    ('sf_review_helpful_votes',       ARRAY[]::text[]),
    ('sf_newsletter_subscribers',     ARRAY[]::text[]),
    ('sf_seller_suborders',           ARRAY[]::text[]),
    ('sf_inventory_history',          ARRAY[]::text[]),
    ('sf_settlement_suborder_links',  ARRAY[]::text[]),
    ('sf_commission_history',         ARRAY[]::text[]),
    ('sf_marketplace_policy_controls',ARRAY[]::text[]),
    ('sf_price_revision_history',     ARRAY[]::text[]),
    ('sf_push_subscriptions',         ARRAY[]::text[]),
    ('sf_referral_settings',          ARRAY[]::text[]),
    ('sf_referral_accounts',          ARRAY[]::text[]),
    ('sf_referrals',                  ARRAY[]::text[]),
    ('sf_reward_reservations',        ARRAY[]::text[]),
    -- Public/Admin/Partner read-only (SELECT only for authenticated, bounded by RLS)
    ('sf_homepage_sections',          ARRAY['SELECT']),
    ('sf_video_reviews',              ARRAY['SELECT']),
    ('sf_shipping_zones',             ARRAY['SELECT']),
    ('sf_shipping_rate_slabs',        ARRAY['SELECT']),
    ('sf_feature_controls',           ARRAY['SELECT']),
    ('sf_commission_settings',        ARRAY['SELECT']),
    ('sf_halwa_book_store',           ARRAY['SELECT']),
    ('sf_admin_notifications',        ARRAY['SELECT']),
    ('sf_partner_bank_accounts',      ARRAY['SELECT']),
    ('sf_product_import_batches',     ARRAY['SELECT']),
    ('sf_partners',                   ARRAY['SELECT']),
    ('sf_partner_settlements',        ARRAY['SELECT']),
    ('sf_seller_price_submissions',   ARRAY['SELECT']),
    ('sf_partner_order_alerts',       ARRAY['SELECT']),
    ('sf_partner_documents',          ARRAY['SELECT']),
    -- Immutable audit & financial ledgers (SELECT only for authenticated)
    ('sf_product_history',            ARRAY['SELECT']),
    ('sf_partner_activity_logs',      ARRAY['SELECT']),
    ('sf_reward_ledger',              ARRAY['SELECT']),
    -- Notification tables (SELECT at table level; column-level UPDATE on is_read/read_at only)
    ('sf_user_notifications',         ARRAY['SELECT']),
    ('sf_partner_notifications',      ARRAY['SELECT']),
    -- Customer self-service tables (owner RLS; NO TRUNCATE/REFERENCES/TRIGGER)
    ('sf_customer_addresses',         ARRAY['SELECT','INSERT','UPDATE','DELETE']),
    ('sf_customer_wishlist',          ARRAY['SELECT','INSERT','UPDATE','DELETE']),
    ('sf_customer_preferences',       ARRAY['SELECT','INSERT','UPDATE','DELETE']),
    ('sf_customer_gift_profiles',     ARRAY['SELECT','INSERT','UPDATE','DELETE']),
    -- Support tables (owner RLS; NO DELETE/TRUNCATE/REFERENCES/TRIGGER)
    ('sf_support_tickets',            ARRAY['SELECT','INSERT','UPDATE']),
    ('sf_support_ticket_messages',    ARRAY['SELECT','INSERT'])
),
audit AS (
  SELECT
    e.table_name,
    (c.oid IS NOT NULL) AS table_exists,
    e.max_allowed_auth_privs,
    CASE WHEN c.oid IS NULL THEN ARRAY[]::text[] ELSE COALESCE((
      SELECT array_agg(DISTINCT a.privilege_type ORDER BY a.privilege_type)
      FROM aclexplode(COALESCE(c.relacl, acldefault('r', c.relowner))) AS a
      JOIN pg_roles r ON r.oid = a.grantee
      WHERE r.rolname = 'authenticated'
    ), ARRAY[]::text[]) END AS actual_auth_privs
  FROM expected_auth_acls e
  LEFT JOIN pg_class c
    ON c.relname = e.table_name
   AND c.relnamespace = (SELECT oid FROM pg_namespace WHERE nspname = 'public')
   AND c.relkind IN ('r', 'p')
)
SELECT
  table_name,
  table_exists,
  COALESCE(NULLIF(array_to_string(max_allowed_auth_privs, ', '), ''), 'NONE') AS allowed_authenticated_privs,
  COALESCE(NULLIF(array_to_string(actual_auth_privs, ', '), ''), 'NONE') AS actual_authenticated_privs,
  COALESCE(NULLIF(array_to_string(ARRAY(
    SELECT p FROM unnest(actual_auth_privs) AS p
    WHERE NOT (p = ANY(max_allowed_auth_privs))
    ORDER BY p
  ), ', '), ''), 'NONE') AS unexpected_authenticated_privs,
  CASE
    WHEN NOT table_exists THEN 'NOT INSTALLED'
    WHEN EXISTS (
      SELECT 1 FROM unnest(actual_auth_privs) AS p
      WHERE NOT (p = ANY(max_allowed_auth_privs))
    ) THEN 'FAIL'
    ELSE 'PASS'
  END AS status
FROM audit
ORDER BY
  CASE
    WHEN NOT table_exists THEN 1
    WHEN EXISTS (SELECT 1 FROM unnest(actual_auth_privs) AS p WHERE NOT (p = ANY(max_allowed_auth_privs))) THEN 2
    ELSE 3
  END,
  table_name;

-- ============================================================================
-- CHECK S2: `service_role` LEAST-PRIVILEGE TABLE ACL AUDIT (50 TABLES)
--           Ensures zero TRUNCATE/REFERENCES/TRIGGER across all 50 tables
--           and zero UPDATE/DELETE on the 3 immutable ledgers.
-- ============================================================================
WITH expected_svc_acls(table_name, max_allowed_svc_privs) AS (
  VALUES
    ('sf_product_history',            ARRAY['SELECT','INSERT']),
    ('sf_partner_activity_logs',      ARRAY['SELECT','INSERT']),
    ('sf_reward_ledger',              ARRAY['SELECT','INSERT']),
    ('sf_shipping_settings',          ARRAY['SELECT','INSERT','UPDATE','DELETE']),
    ('sf_shipping_zones',             ARRAY['SELECT','INSERT','UPDATE','DELETE']),
    ('sf_shipping_rate_slabs',        ARRAY['SELECT','INSERT','UPDATE','DELETE']),
    ('sf_customer_addresses',         ARRAY['SELECT','INSERT','UPDATE','DELETE']),
    ('sf_razorpay_webhook_events',    ARRAY['SELECT','INSERT','UPDATE','DELETE']),
    ('sf_payment_intents',            ARRAY['SELECT','INSERT','UPDATE','DELETE']),
    ('sf_coupon_redemptions',         ARRAY['SELECT','INSERT','UPDATE','DELETE']),
    ('sf_coupon_events',              ARRAY['SELECT','INSERT','UPDATE','DELETE']),
    ('sf_offers',                     ARRAY['SELECT','INSERT','UPDATE','DELETE']),
    ('sf_refunds',                    ARRAY['SELECT','INSERT','UPDATE','DELETE']),
    ('sf_shipments',                  ARRAY['SELECT','INSERT','UPDATE','DELETE']),
    ('sf_order_events',               ARRAY['SELECT','INSERT','UPDATE','DELETE']),
    ('sf_notification_events',        ARRAY['SELECT','INSERT','UPDATE','DELETE']),
    ('sf_store_settings',             ARRAY['SELECT','INSERT','UPDATE','DELETE']),
    ('sf_homepage_sections',          ARRAY['SELECT','INSERT','UPDATE','DELETE']),
    ('sf_video_reviews',              ARRAY['SELECT','INSERT','UPDATE','DELETE']),
    ('sf_review_helpful_votes',       ARRAY['SELECT','INSERT','UPDATE','DELETE']),
    ('sf_newsletter_subscribers',     ARRAY['SELECT','INSERT','UPDATE','DELETE']),
    ('sf_feature_controls',           ARRAY['SELECT','INSERT','UPDATE','DELETE']),
    ('sf_partners',                   ARRAY['SELECT','INSERT','UPDATE','DELETE']),
    ('sf_commission_settings',        ARRAY['SELECT','INSERT','UPDATE','DELETE']),
    ('sf_partner_settlements',        ARRAY['SELECT','INSERT','UPDATE','DELETE']),
    ('sf_seller_suborders',           ARRAY['SELECT','INSERT','UPDATE','DELETE']),
    ('sf_inventory_history',          ARRAY['SELECT','INSERT','UPDATE','DELETE']),
    ('sf_settlement_suborder_links',  ARRAY['SELECT','INSERT','UPDATE','DELETE']),
    ('sf_commission_history',         ARRAY['SELECT','INSERT','UPDATE','DELETE']),
    ('sf_marketplace_policy_controls',ARRAY['SELECT','INSERT','UPDATE','DELETE']),
    ('sf_seller_price_submissions',   ARRAY['SELECT','INSERT','UPDATE','DELETE']),
    ('sf_price_revision_history',     ARRAY['SELECT','INSERT','UPDATE','DELETE']),
    ('sf_partner_order_alerts',       ARRAY['SELECT','INSERT','UPDATE','DELETE']),
    ('sf_push_subscriptions',         ARRAY['SELECT','INSERT','UPDATE','DELETE']),
    ('sf_partner_documents',          ARRAY['SELECT','INSERT','UPDATE','DELETE']),
    ('sf_admin_notifications',        ARRAY['SELECT','INSERT','UPDATE','DELETE']),
    ('sf_partner_notifications',      ARRAY['SELECT','INSERT','UPDATE','DELETE']),
    ('sf_referral_settings',          ARRAY['SELECT','INSERT','UPDATE','DELETE']),
    ('sf_referral_accounts',          ARRAY['SELECT','INSERT','UPDATE','DELETE']),
    ('sf_referrals',                  ARRAY['SELECT','INSERT','UPDATE','DELETE']),
    ('sf_reward_reservations',        ARRAY['SELECT','INSERT','UPDATE','DELETE']),
    ('sf_user_notifications',         ARRAY['SELECT','INSERT','UPDATE','DELETE']),
    ('sf_customer_wishlist',          ARRAY['SELECT','INSERT','UPDATE','DELETE']),
    ('sf_customer_preferences',       ARRAY['SELECT','INSERT','UPDATE','DELETE']),
    ('sf_customer_gift_profiles',     ARRAY['SELECT','INSERT','UPDATE','DELETE']),
    ('sf_support_tickets',            ARRAY['SELECT','INSERT','UPDATE','DELETE']),
    ('sf_support_ticket_messages',    ARRAY['SELECT','INSERT','UPDATE','DELETE']),
    ('sf_partner_bank_accounts',      ARRAY['SELECT','INSERT','UPDATE','DELETE']),
    ('sf_product_import_batches',     ARRAY['SELECT','INSERT','UPDATE','DELETE']),
    ('sf_halwa_book_store',           ARRAY['SELECT','INSERT','UPDATE','DELETE'])
),
audit AS (
  SELECT
    e.table_name,
    (c.oid IS NOT NULL) AS table_exists,
    e.max_allowed_svc_privs,
    CASE WHEN c.oid IS NULL THEN ARRAY[]::text[] ELSE COALESCE((
      SELECT array_agg(DISTINCT a.privilege_type ORDER BY a.privilege_type)
      FROM aclexplode(COALESCE(c.relacl, acldefault('r', c.relowner))) AS a
      JOIN pg_roles r ON r.oid = a.grantee
      WHERE r.rolname = 'service_role'
    ), ARRAY[]::text[]) END AS actual_svc_privs
  FROM expected_svc_acls e
  LEFT JOIN pg_class c
    ON c.relname = e.table_name
   AND c.relnamespace = (SELECT oid FROM pg_namespace WHERE nspname = 'public')
   AND c.relkind IN ('r', 'p')
)
SELECT
  table_name,
  table_exists,
  array_to_string(max_allowed_svc_privs, ', ') AS allowed_service_role_privs,
  COALESCE(NULLIF(array_to_string(actual_svc_privs, ', '), ''), 'NONE') AS actual_service_role_privs,
  COALESCE(NULLIF(array_to_string(ARRAY(
    SELECT p FROM unnest(actual_svc_privs) AS p
    WHERE NOT (p = ANY(max_allowed_svc_privs))
    ORDER BY p
  ), ', '), ''), 'NONE') AS unexpected_service_role_privs,
  CASE
    WHEN NOT table_exists THEN 'NOT INSTALLED'
    WHEN NOT ('SELECT' = ANY(actual_svc_privs)) OR NOT ('INSERT' = ANY(actual_svc_privs)) THEN 'FAIL'
    WHEN EXISTS (
      SELECT 1 FROM unnest(actual_svc_privs) AS p
      WHERE NOT (p = ANY(max_allowed_svc_privs))
    ) THEN 'FAIL'
    ELSE 'PASS'
  END AS status
FROM audit
ORDER BY
  CASE
    WHEN NOT table_exists THEN 1
    WHEN NOT ('SELECT' = ANY(actual_svc_privs)) OR NOT ('INSERT' = ANY(actual_svc_privs))
      OR EXISTS (SELECT 1 FROM unnest(actual_svc_privs) AS p WHERE NOT (p = ANY(max_allowed_svc_privs))) THEN 2
    ELSE 3
  END,
  table_name;

-- ============================================================================
-- CHECK S3: STATEMENT-LEVEL `BEFORE TRUNCATE` LEDGER TRIGGER AUDIT (3 LEDGERS)
-- ============================================================================
WITH expected_truncate_triggers(table_name, trigger_name, expected_function) AS (
  VALUES
    ('sf_product_history',       'trg_sf_product_history_no_truncate',       'sf_block_audit_ledger_mutation'),
    ('sf_partner_activity_logs', 'trg_sf_partner_activity_logs_no_truncate', 'sf_block_audit_ledger_mutation'),
    ('sf_reward_ledger',         'trg_sf_reward_ledger_no_truncate',         'sf_block_reward_ledger_mutation')
),
trig_check AS (
  SELECT
    et.table_name,
    et.trigger_name,
    et.expected_function,
    (c.oid IS NOT NULL) AS table_exists,
    (t.oid IS NOT NULL) AS trigger_exists,
    COALESCE(t.tgenabled IN ('O', 'A'), false) AS trigger_active,
    COALESCE((t.tgtype & 2) <> 0, false) AS is_before_trigger,
    COALESCE((t.tgtype & 1) = 0, false) AS is_statement_level,
    COALESCE((t.tgtype & 32) <> 0, false) AS fires_on_truncate,
    COALESCE(p.proname::text, 'MISSING') AS actual_function_name,
    COALESCE(NOT p.prosecdef, false) AS is_security_invoker
  FROM expected_truncate_triggers et
  LEFT JOIN pg_class c
    ON c.relname = et.table_name
   AND c.relnamespace = (SELECT oid FROM pg_namespace WHERE nspname = 'public')
   AND c.relkind IN ('r', 'p')
  LEFT JOIN pg_trigger t
    ON t.tgrelid = c.oid
   AND t.tgname = et.trigger_name
   AND NOT t.tgisinternal
  LEFT JOIN pg_proc p ON p.oid = t.tgfoid
)
SELECT
  table_name,
  trigger_name,
  table_exists,
  trigger_exists,
  trigger_active,
  is_before_trigger,
  is_statement_level,
  fires_on_truncate,
  actual_function_name,
  is_security_invoker,
  CASE
    WHEN NOT table_exists THEN 'NOT INSTALLED'
    WHEN trigger_exists AND trigger_active AND is_before_trigger AND is_statement_level
      AND fires_on_truncate AND actual_function_name = expected_function AND is_security_invoker THEN 'PASS'
    ELSE 'FAIL'
  END AS status
FROM trig_check
ORDER BY table_name;

-- ============================================================================
-- CHECK S4: EXECUTIVE SUPPLEMENT ROLLUP (S1–S3)
-- ============================================================================
WITH s3 AS (
  SELECT
    et.table_name,
    (c.oid IS NOT NULL) AS table_exists,
    (t.oid IS NOT NULL
      AND t.tgenabled IN ('O', 'A')
      AND (t.tgtype & 2) <> 0
      AND (t.tgtype & 1) = 0
      AND (t.tgtype & 32) <> 0
      AND p.proname = et.expected_function
      AND NOT p.prosecdef) AS ok
  FROM (VALUES
    ('sf_product_history',       'trg_sf_product_history_no_truncate',       'sf_block_audit_ledger_mutation'),
    ('sf_partner_activity_logs', 'trg_sf_partner_activity_logs_no_truncate', 'sf_block_audit_ledger_mutation'),
    ('sf_reward_ledger',         'trg_sf_reward_ledger_no_truncate',         'sf_block_reward_ledger_mutation')
  ) AS et(table_name, trigger_name, expected_function)
  LEFT JOIN pg_class c
    ON c.relname = et.table_name
   AND c.relnamespace = (SELECT oid FROM pg_namespace WHERE nspname = 'public')
   AND c.relkind IN ('r', 'p')
  LEFT JOIN pg_trigger t ON t.tgrelid = c.oid AND t.tgname = et.trigger_name AND NOT t.tgisinternal
  LEFT JOIN pg_proc p ON p.oid = t.tgfoid
),
s1_excess AS (
  SELECT c.relname AS table_name
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  CROSS JOIN LATERAL aclexplode(COALESCE(c.relacl, acldefault('r', c.relowner))) AS a
  JOIN pg_roles r ON r.oid = a.grantee
  WHERE n.nspname = 'public'
    AND c.relkind IN ('r', 'p')
    AND c.relname LIKE 'sf_%'
    AND r.rolname = 'authenticated'
    AND a.privilege_type IN ('TRUNCATE', 'REFERENCES', 'TRIGGER')
),
s2_excess AS (
  SELECT c.relname AS table_name
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  CROSS JOIN LATERAL aclexplode(COALESCE(c.relacl, acldefault('r', c.relowner))) AS a
  JOIN pg_roles r ON r.oid = a.grantee
  WHERE n.nspname = 'public'
    AND c.relkind IN ('r', 'p')
    AND c.relname LIKE 'sf_%'
    AND c.relname <> 'sf_category_seller_access'
    AND r.rolname = 'service_role'
    AND (
      a.privilege_type IN ('TRUNCATE', 'REFERENCES', 'TRIGGER')
      OR (c.relname IN ('sf_product_history', 'sf_partner_activity_logs', 'sf_reward_ledger')
          AND a.privilege_type IN ('UPDATE', 'DELETE'))
    )
)
SELECT
  'CHECK S1 — authenticated TRUNCATE/REFERENCES/TRIGGER on sf_* tables' AS check_name,
  (SELECT COUNT(DISTINCT table_name) FROM s1_excess) AS fail_count,
  CASE WHEN (SELECT COUNT(*) FROM s1_excess) = 0 THEN 'PASS' ELSE 'FAIL' END AS status
UNION ALL
SELECT
  'CHECK S2 — service_role TRUNCATE/REFERENCES/TRIGGER & ledger UPDATE/DELETE',
  (SELECT COUNT(DISTINCT table_name) FROM s2_excess),
  CASE WHEN (SELECT COUNT(*) FROM s2_excess) = 0 THEN 'PASS' ELSE 'FAIL' END
UNION ALL
SELECT
  'CHECK S3 — Immutable Ledger BEFORE TRUNCATE statement triggers (3 ledgers)',
  (SELECT COUNT(*) FROM s3 WHERE NOT table_exists OR NOT ok),
  CASE WHEN (SELECT COUNT(*) FROM s3 WHERE table_exists AND ok) = 3 THEN 'PASS'
       WHEN (SELECT COUNT(*) FROM s3 WHERE table_exists) = 0 THEN 'NOT INSTALLED'
       ELSE 'FAIL' END;
