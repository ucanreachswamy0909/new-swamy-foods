-- ============================================================================
-- SWAMY FOODS — ULTIMATE ADMIN CONTROL CENTER
-- HARDENED, CRASH-PROOF, 100% READ-ONLY POST-MIGRATION VERIFICATION SUITE (R5)
-- File: database/migrations/20261206_ultimate_admin_control_center_verify.sql
-- ============================================================================
-- READ-ONLY GUARANTEE:
--   * Uses ONLY SELECT, pg_catalog (pg_class, pg_namespace, pg_attribute,
--     pg_type, pg_proc, pg_trigger, pg_policies, pg_roles, aclexplode,
--     acldefault, pg_get_functiondef, pg_get_triggerdef, oidvectortypes,
--     pg_get_function_identity_arguments, format_type, has_schema_privilege,
--     has_table_privilege, pg_has_role), and strictly pre-checked read-only
--     pg_catalog.query_to_xml('SELECT ...').
--   * ZERO DDL, ZERO DML, ZERO GRANT/REVOKE, ZERO temp tables, ZERO DO blocks.
--
-- REQUIRED EXECUTION PERMISSIONS:
--   * Catalog checks (Checks 1, 2, 3, 3B, 4B, 6) need standard catalog read.
--   * Unfiltered data checks (Check 4A storage.buckets, Check 5 shipping
--     settings, Check 7 seed counts, Check 8 rollup) require:
--       (1) USAGE on schemas `public` and `storage`
--       (2) SELECT on `storage.buckets`, `public.sf_shipping_settings`, and
--           the 8 seed tables in Check 7
--       (3) Superuser OR BYPASSRLS (so RLS on admin-only tables never hides
--           rows or produces false zero counts).
--     In Supabase SQL Editor, running as `postgres` satisfies all three.
--     Under a lower-privileged role, affected checks NEVER crash and NEVER
--     report a false PASS — they report `INSUFFICIENT PRIVILEGES`.
-- ============================================================================

-- ============================================================================
-- CHECK 0: CALLER CONTEXT, SUPABASE ROLE PRESENCE & PERMISSION PRE-FLIGHT
-- ============================================================================
WITH caller AS (
  SELECT
    current_user::text AS executing_role,
    session_user::text AS session_role,
    current_database()::text AS database_name,
    COALESCE(r.rolsuper, false) AS is_superuser,
    COALESCE(r.rolbypassrls, false) AS has_bypassrls,
    EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') AS has_anon_role,
    EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') AS has_authenticated_role,
    EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') AS has_service_role,
    COALESCE((
      SELECT has_schema_privilege(current_user, n.oid, 'USAGE')
      FROM pg_namespace n WHERE n.nspname = 'public'
    ), false) AS has_public_usage,
    COALESCE((
      SELECT has_schema_privilege(current_user, n.oid, 'USAGE')
      FROM pg_namespace n WHERE n.nspname = 'storage'
    ), false) AS has_storage_usage,
    COALESCE((
      SELECT has_table_privilege(current_user, c.oid, 'SELECT')
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'storage' AND c.relname = 'buckets' AND c.relkind IN ('r', 'p')
    ), false) AS can_select_storage_buckets,
    left(version(), 80) AS postgres_version
  FROM pg_roles r WHERE r.rolname = current_user
)
SELECT *,
  CASE
    WHEN NOT (has_anon_role AND has_authenticated_role AND has_service_role)
      THEN 'FAIL (Missing required Supabase roles: anon, authenticated, and/or service_role)'
    WHEN (is_superuser OR has_bypassrls) AND has_public_usage AND has_storage_usage AND can_select_storage_buckets
      THEN 'FULL_INSPECTION_READY'
    WHEN NOT has_public_usage THEN 'INSUFFICIENT PRIVILEGES (No USAGE on public schema)'
    WHEN NOT (is_superuser OR has_bypassrls)
      THEN 'INSUFFICIENT PRIVILEGES (Missing BYPASSRLS — RLS-protected data checks cannot be verified unfiltered)'
    ELSE 'PARTIAL_PRIVILEGES (Missing storage schema or storage.buckets SELECT)'
  END AS inspection_capability
FROM caller;

-- ============================================================================
-- CHECK 1: ALL 62 EXPECTED PUBLIC TABLES (ORDINARY 'r' + PARTITIONED 'p')
--          RLS, REQUIRED POLICIES, TABLE-LEVEL & COLUMN-LEVEL ACLs (PUBLIC=0)
--          AND STRICT service_role VERIFICATION (NEVER DEFAULTS TO TRUE)
-- ============================================================================
WITH expected_tables(table_name, group_name, access_model, expected_policies) AS (
  VALUES
    -- Pre-existing 12 Production tables
    ('addresses','preexisting_12','preexisting_private',ARRAY[]::text[]),
    ('categories','preexisting_12','public_read_filtered',ARRAY['categories_public_read_published','categories_admin_insert','categories_admin_update']),
    ('orders','preexisting_12','preexisting_private',ARRAY[]::text[]),
    ('products','preexisting_12','public_read_filtered',ARRAY[]::text[]),
    ('profiles','preexisting_12','preexisting_private',ARRAY[]::text[]),
    ('sf_audit_events','preexisting_12','service_role_only',ARRAY[]::text[]),
    ('sf_category_seller_access','preexisting_12','explicit_rls',ARRAY['sf_category_access_select_own_or_admin','sf_category_access_admin_write']),
    ('sf_coupons','preexisting_12','service_role_only',ARRAY[]::text[]),
    ('sf_product_events','preexisting_12','service_role_only',ARRAY[]::text[]),
    ('sf_product_managers','preexisting_12','preexisting_private',ARRAY[]::text[]),
    ('sf_product_reviews','preexisting_12','public_read_filtered',ARRAY[]::text[]),
    ('sf_profiles','preexisting_12','preexisting_private',ARRAY[]::text[]),
    -- Shipping & Live Payments (6)
    ('sf_shipping_settings','shipping_pay','explicit_rls',ARRAY['sf_shipping_settings_admin_write']),
    ('sf_shipping_zones','shipping_pay','explicit_rls',ARRAY['sf_shipping_zones_admin_write']),
    ('sf_shipping_rate_slabs','shipping_pay','explicit_rls',ARRAY['sf_shipping_slabs_admin_write']),
    ('sf_customer_addresses','shipping_pay','explicit_rls',ARRAY['sf_customer_addresses_own_all']),
    ('sf_razorpay_webhook_events','shipping_pay','service_role_only',ARRAY[]::text[]),
    ('sf_payment_intents','shipping_pay','service_role_only',ARRAY[]::text[]),
    -- Coupons, Offers, Refunds, Fulfillment & Store Settings (8)
    ('sf_coupon_redemptions','commerce_ops','service_role_only',ARRAY[]::text[]),
    ('sf_coupon_events','commerce_ops','service_role_only',ARRAY[]::text[]),
    ('sf_offers','commerce_ops','service_role_only',ARRAY[]::text[]),
    ('sf_refunds','commerce_ops','service_role_only',ARRAY[]::text[]),
    ('sf_shipments','commerce_ops','service_role_only',ARRAY[]::text[]),
    ('sf_order_events','commerce_ops','service_role_only',ARRAY[]::text[]),
    ('sf_notification_events','commerce_ops','service_role_only',ARRAY[]::text[]),
    ('sf_store_settings','commerce_ops','service_role_only',ARRAY[]::text[]),
    -- Homepage CMS, Video Reviews & Newsletter (4)
    ('sf_homepage_sections','cms_reviews','public_read_filtered',ARRAY['Public can read homepage sections']),
    ('sf_video_reviews','cms_reviews','public_read_filtered',ARRAY['Public can read approved published video reviews']),
    ('sf_review_helpful_votes','cms_reviews','service_role_only',ARRAY[]::text[]),
    ('sf_newsletter_subscribers','cms_reviews','service_role_only',ARRAY[]::text[]),
    -- Admin Control Center, Partners & Marketplace (13)
    ('sf_feature_controls','marketplace','explicit_rls',ARRAY['sf_feature_controls_admin_all']),
    ('sf_partners','marketplace','explicit_rls',ARRAY['sf_partners_admin_all','sf_partners_self_read']),
    ('sf_commission_settings','marketplace','explicit_rls',ARRAY['sf_commission_settings_admin_all']),
    ('sf_partner_settlements','marketplace','explicit_rls',ARRAY['sf_partner_settlements_admin_all','sf_partner_settlements_self_read']),
    ('sf_seller_suborders','marketplace','explicit_rls',ARRAY['sf_seller_suborders_admin_all','sf_seller_suborders_partner_select_own','sf_seller_suborders_customer_select_own']),
    ('sf_inventory_history','marketplace','explicit_rls',ARRAY['sf_inventory_history_admin_all','sf_inventory_history_owner_select']),
    ('sf_settlement_suborder_links','marketplace','service_role_only',ARRAY[]::text[]),
    ('sf_commission_history','marketplace','service_role_only',ARRAY[]::text[]),
    ('sf_marketplace_policy_controls','marketplace','service_role_only',ARRAY[]::text[]),
    ('sf_seller_price_submissions','marketplace','explicit_rls',ARRAY['sf_seller_price_submissions_seller_select_own']),
    ('sf_price_revision_history','marketplace','service_role_only',ARRAY[]::text[]),
    ('sf_partner_order_alerts','marketplace','explicit_rls',ARRAY['sf_partner_order_alerts_partner_select_own']),
    ('sf_push_subscriptions','marketplace','service_role_only',ARRAY[]::text[]),
    -- KYC, Activity Audit & Notifications (4)
    ('sf_partner_documents','kyc_audit','explicit_rls',ARRAY['sf_partner_documents_partner_read_own','sf_partner_documents_admin_all']),
    ('sf_partner_activity_logs','kyc_audit','explicit_rls',ARRAY['sf_partner_activity_logs_admin_select']),
    ('sf_admin_notifications','kyc_audit','explicit_rls',ARRAY['sf_admin_notifications_admin_all']),
    ('sf_partner_notifications','kyc_audit','explicit_rls',ARRAY['sf_partner_notifications_owner_read','sf_partner_notifications_owner_update','sf_partner_notifications_admin_all']),
    -- Referral Programme & Store Credit Wallet (6)
    ('sf_referral_settings','referrals','explicit_rls',ARRAY['sf_referral_settings_admin_all']),
    ('sf_referral_accounts','referrals','explicit_rls',ARRAY['sf_referral_accounts_owner_select','sf_referral_accounts_admin_all']),
    ('sf_referrals','referrals','explicit_rls',ARRAY['sf_referrals_participant_select','sf_referrals_admin_all']),
    ('sf_reward_ledger','referrals','explicit_rls',ARRAY['sf_reward_ledger_owner_select','sf_reward_ledger_admin_all']),
    ('sf_reward_reservations','referrals','explicit_rls',ARRAY['sf_reward_reservations_owner_select','sf_reward_reservations_admin_all']),
    ('sf_user_notifications','referrals','explicit_rls',ARRAY['sf_user_notifications_admin_all','sf_user_notifications_owner_select','sf_user_notifications_owner_update']),
    -- Customer Personal Hub (5)
    ('sf_customer_wishlist','customer_hub','explicit_rls',ARRAY['sf_wishlist_owner_all']),
    ('sf_customer_preferences','customer_hub','explicit_rls',ARRAY['sf_preferences_owner_all']),
    ('sf_customer_gift_profiles','customer_hub','explicit_rls',ARRAY['sf_gift_profiles_owner_all']),
    ('sf_support_tickets','customer_hub','explicit_rls',ARRAY['sf_support_tickets_owner_select','sf_support_tickets_owner_insert','sf_support_tickets_owner_update','sf_support_tickets_admin_all']),
    ('sf_support_ticket_messages','customer_hub','explicit_rls',ARRAY['sf_support_messages_owner_select','sf_support_messages_owner_insert','sf_support_messages_admin_all']),
    -- Phase 1 Sellers, Bank Accounts, Bulk Import & Product History (3)
    ('sf_partner_bank_accounts','phase1_sellers','explicit_rls',ARRAY['sf_partner_bank_accounts_admin_all','sf_partner_bank_accounts_owner_select']),
    ('sf_product_import_batches','phase1_sellers','explicit_rls',ARRAY['sf_product_import_batches_admin_all']),
    ('sf_product_history','phase1_sellers','explicit_rls',ARRAY['sf_product_history_admin_all','sf_product_history_seller_select_own']),
    -- Halwa Charithra Antique Digital Book (1)
    ('sf_halwa_book_store','halwa_book','explicit_rls',ARRAY['halwa_book_admin_all'])
),
role_oids AS (
  SELECT
    (SELECT oid FROM pg_roles WHERE rolname = 'anon') AS anon_oid,
    (SELECT oid FROM pg_roles WHERE rolname = 'authenticated') AS auth_oid,
    (SELECT oid FROM pg_roles WHERE rolname = 'service_role') AS svc_oid
),
table_audit AS (
  SELECT
    e.table_name, e.group_name, e.access_model,
    (c.oid IS NOT NULL) AS table_exists,
    (ro.anon_oid IS NOT NULL) AS anon_role_exists,
    (ro.svc_oid IS NOT NULL) AS service_role_exists,
    CASE WHEN c.relkind = 'r' THEN 'table' WHEN c.relkind = 'p' THEN 'partitioned_table' ELSE 'NOT INSTALLED' END AS relation_kind,
    COALESCE(c.relrowsecurity, false) AS rls_enabled,
    COALESCE(array_length(e.expected_policies, 1), 0) AS expected_policy_count,
    COALESCE((SELECT COUNT(*) FROM pg_policies pol WHERE pol.schemaname = 'public' AND pol.tablename = e.table_name), 0) AS actual_policy_count,
    COALESCE((
      SELECT array_agg(ep ORDER BY ep) FROM unnest(e.expected_policies) AS ep
      WHERE NOT EXISTS (SELECT 1 FROM pg_policies pol WHERE pol.schemaname = 'public' AND pol.tablename = e.table_name AND pol.policyname = ep)
    ), ARRAY[]::text[]) AS missing_expected_policies,
    COALESCE((
      SELECT array_agg(pol.policyname || ' [' || pol.cmd || '->' || array_to_string(pol.roles, ',') || ']' ORDER BY pol.policyname)
      FROM pg_policies pol
      WHERE pol.schemaname = 'public' AND pol.tablename = e.table_name
        AND ('anon' = ANY(pol.roles) OR 'public' = ANY(pol.roles))
        AND (e.access_model <> 'public_read_filtered' OR pol.cmd <> 'SELECT')
    ), ARRAY[]::text[]) AS unexpected_public_policies,
    -- Table-level ACL audit via aclexplode (PUBLIC = grantee 0, plus anon effective inheritance)
    CASE WHEN c.oid IS NULL THEN ARRAY[]::text[] ELSE COALESCE((
      SELECT array_agg(lbl ORDER BY lbl) FROM (
        SELECT DISTINCT (CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE COALESCE(r.rolname::text, a.grantee::text) END) || ':' || a.privilege_type AS lbl
        FROM aclexplode(COALESCE(c.relacl, acldefault('r', c.relowner))) AS a
        LEFT JOIN pg_roles r ON r.oid = a.grantee
        WHERE (a.grantee = 0 OR COALESCE(pg_has_role(ro.anon_oid, r.oid, 'USAGE'), false))
          AND (a.privilege_type IN ('INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER')
               OR (e.access_model <> 'public_read_filtered' AND a.privilege_type = 'SELECT'))
      ) sub
    ), ARRAY[]::text[]) END AS unexpected_table_public_grants,
    -- Column-level ACL audit via pg_attribute.attacl (PUBLIC = grantee 0 + anon inheritance)
    CASE WHEN c.oid IS NULL THEN ARRAY[]::text[] ELSE COALESCE((
      SELECT array_agg(lbl ORDER BY lbl) FROM (
        SELECT DISTINCT (CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE COALESCE(r.rolname::text, a.grantee::text) END) || ':' || a.privilege_type || '(' || att.attname || ')' AS lbl
        FROM pg_attribute att CROSS JOIN LATERAL aclexplode(att.attacl) AS a
        LEFT JOIN pg_roles r ON r.oid = a.grantee
        WHERE att.attrelid = c.oid AND att.attnum > 0 AND NOT att.attisdropped AND att.attacl IS NOT NULL
          AND (a.grantee = 0 OR COALESCE(pg_has_role(ro.anon_oid, r.oid, 'USAGE'), false))
          AND (a.privilege_type IN ('INSERT','UPDATE','REFERENCES')
               OR (e.access_model <> 'public_read_filtered' AND a.privilege_type = 'SELECT'))
      ) sub
    ), ARRAY[]::text[]) END AS unexpected_column_public_grants,
    -- STRICT: NEVER default service_role_has_access to TRUE when service_role does not exist
    CASE WHEN c.oid IS NULL OR ro.svc_oid IS NULL THEN false ELSE has_table_privilege(ro.svc_oid, c.oid, 'SELECT') END AS service_role_has_access,
    CASE WHEN c.oid IS NULL THEN 'NOT INSTALLED' ELSE COALESCE((
      SELECT string_agg(grantee_label || ':' || privs, ' | ' ORDER BY grantee_label)
      FROM (
        SELECT CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE COALESCE(r.rolname::text, a.grantee::text) END AS grantee_label,
               string_agg(DISTINCT a.privilege_type, ',' ORDER BY a.privilege_type) AS privs
        FROM aclexplode(COALESCE(c.relacl, acldefault('r', c.relowner))) AS a
        LEFT JOIN pg_roles r ON r.oid = a.grantee
        WHERE a.grantee = 0 OR r.rolname IN ('anon','authenticated','service_role')
        GROUP BY 1
      ) tg
    ), 'NONE') END AS table_level_grants,
    CASE WHEN c.oid IS NULL THEN 'NOT INSTALLED' ELSE COALESCE((
      SELECT string_agg(grantee_label || ':' || priv_cols, ' | ' ORDER BY grantee_label)
      FROM (
        SELECT CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE COALESCE(r.rolname::text, a.grantee::text) END AS grantee_label,
               string_agg(DISTINCT a.privilege_type || '(' || att.attname || ')', ',' ORDER BY a.privilege_type || '(' || att.attname || ')') AS priv_cols
        FROM pg_attribute att CROSS JOIN LATERAL aclexplode(att.attacl) AS a
        LEFT JOIN pg_roles r ON r.oid = a.grantee
        WHERE att.attrelid = c.oid AND att.attnum > 0 AND NOT att.attisdropped AND att.attacl IS NOT NULL
          AND (a.grantee = 0 OR r.rolname IN ('anon','authenticated','service_role'))
        GROUP BY 1
      ) cg
    ), 'NONE') END AS column_level_grants
  FROM expected_tables e
  CROSS JOIN role_oids ro
  LEFT JOIN pg_class c
    ON c.relname = e.table_name
   AND c.relnamespace = (SELECT oid FROM pg_namespace WHERE nspname = 'public')
   AND c.relkind IN ('r', 'p')
)
SELECT
  table_name, group_name, relation_kind, access_model, table_exists, rls_enabled, expected_policy_count, actual_policy_count,
  CASE
    WHEN NOT table_exists THEN 'NOT INSTALLED'
    WHEN COALESCE(array_length(missing_expected_policies, 1), 0) > 0 THEN 'MISSING: ' || array_to_string(missing_expected_policies, ', ')
    WHEN expected_policy_count = 0 AND access_model = 'service_role_only' THEN 'OK (service_role default-deny)'
    WHEN expected_policy_count = 0 AND actual_policy_count > 0 THEN 'OK (' || actual_policy_count || ' pre-existing)'
    WHEN expected_policy_count = 0 AND actual_policy_count = 0 THEN 'WARNING (0 policies — default-deny)'
    ELSE 'OK (all ' || expected_policy_count || ' present)'
  END AS policy_check,
  CASE
    WHEN NOT table_exists THEN 'NOT INSTALLED'
    WHEN COALESCE(array_length(unexpected_public_policies, 1), 0) > 0
      OR COALESCE(array_length(unexpected_table_public_grants, 1), 0) > 0
      OR COALESCE(array_length(unexpected_column_public_grants, 1), 0) > 0 THEN
      ARRAY_TO_STRING(ARRAY_REMOVE(ARRAY[
        CASE WHEN COALESCE(array_length(unexpected_public_policies, 1), 0) > 0 THEN 'RLS=' || array_to_string(unexpected_public_policies, ', ') END,
        CASE WHEN COALESCE(array_length(unexpected_table_public_grants, 1), 0) > 0 THEN 'TABLE_ACL=' || array_to_string(unexpected_table_public_grants, ', ') END,
        CASE WHEN COALESCE(array_length(unexpected_column_public_grants, 1), 0) > 0 THEN 'COL_ACL=' || array_to_string(unexpected_column_public_grants, ', ') END
      ], NULL), ' ; ')
    ELSE 'NONE'
  END AS unexpected_public_access,
  CASE
    WHEN NOT table_exists THEN 'NOT INSTALLED'
    WHEN NOT service_role_exists OR NOT anon_role_exists THEN 'FAIL (Required Supabase role anon and/or service_role does not exist)'
    WHEN NOT service_role_has_access THEN 'MISSING SELECT FOR service_role'
    ELSE 'OK'
  END AS service_role_check,
  table_level_grants, column_level_grants,
  CASE
    WHEN NOT table_exists THEN 'NOT INSTALLED'
    WHEN NOT service_role_exists OR NOT anon_role_exists THEN 'FAIL'
    WHEN NOT rls_enabled
      OR COALESCE(array_length(missing_expected_policies, 1), 0) > 0
      OR COALESCE(array_length(unexpected_public_policies, 1), 0) > 0
      OR COALESCE(array_length(unexpected_table_public_grants, 1), 0) > 0
      OR COALESCE(array_length(unexpected_column_public_grants, 1), 0) > 0
      OR (access_model = 'service_role_only' AND NOT service_role_has_access) THEN 'FAIL'
    WHEN NOT service_role_has_access THEN 'WARNING'
    ELSE 'PASS'
  END AS status
FROM table_audit
ORDER BY
  CASE
    WHEN NOT table_exists THEN 1
    WHEN NOT service_role_exists OR NOT anon_role_exists OR NOT rls_enabled OR COALESCE(array_length(missing_expected_policies, 1), 0) > 0
      OR COALESCE(array_length(unexpected_public_policies, 1), 0) > 0
      OR COALESCE(array_length(unexpected_table_public_grants, 1), 0) > 0
      OR COALESCE(array_length(unexpected_column_public_grants, 1), 0) > 0
      OR (access_model = 'service_role_only' AND NOT service_role_has_access) THEN 2
    WHEN NOT service_role_has_access THEN 3
    ELSE 4
  END, table_name;

-- ============================================================================
-- CHECK 2: ALL 9 RPC & TRIGGER GUARD FUNCTIONS — EXACT SIGNATURE MATCH,
--          UNEXPECTED OVERLOAD DETECTION, SEPARATE RPC VS TRIGGER RULES,
--          SECURITY DEFINER/INVOKER, PINNED SEARCH_PATH & ACL AUDIT
-- ============================================================================
WITH expected_functions(function_name, expected_arg_types, expected_return_type, expected_secdef, expected_kind) AS (
  VALUES
    ('sf_record_paid_order_with_shipping', 'text, text, text, text, text, text, jsonb, numeric, text, text, text, uuid, numeric, numeric, text, numeric, integer, integer, integer, text, text, text, jsonb', 'jsonb', true, 'rpc_service_role_only'),
    ('sf_cancel_order_and_restore_stock',  'text, uuid, text', 'jsonb', true, 'rpc_service_role_only'),
    ('sf_reserve_reward_balance',          'uuid, text, bigint, integer', 'jsonb', true, 'rpc_service_role_only'),
    ('sf_confirm_reward_reservation',      'text, text', 'jsonb', true, 'rpc_service_role_only'),
    ('sf_release_reward_reservation',      'text, text', 'jsonb', true, 'rpc_service_role_only'),
    ('sf_block_audit_ledger_mutation',     '', 'trigger', false, 'trigger_guard'),
    ('sf_block_reward_ledger_mutation',    '', 'trigger', false, 'trigger_guard'),
    ('sf_guard_user_notification_update',  '', 'trigger', false, 'trigger_guard'),
    ('sf_guard_partner_notification_update','', 'trigger', false, 'trigger_guard')
),
role_oids AS (
  SELECT
    (SELECT oid FROM pg_roles WHERE rolname = 'anon') AS anon_oid,
    (SELECT oid FROM pg_roles WHERE rolname = 'authenticated') AS auth_oid,
    (SELECT oid FROM pg_roles WHERE rolname = 'service_role') AS svc_oid
),
fn_audit AS (
  SELECT
    ef.function_name, ef.expected_kind, ef.expected_arg_types, ef.expected_return_type, ef.expected_secdef,
    (p.oid IS NOT NULL) AS exact_signature_exists,
    (ro.anon_oid IS NOT NULL AND ro.auth_oid IS NOT NULL AND ro.svc_oid IS NOT NULL) AS required_supabase_roles_exist,
    (ro.svc_oid IS NOT NULL) AS service_role_exists,
    COALESCE(pg_get_function_identity_arguments(p.oid), 'NOT INSTALLED') AS identity_arguments,
    COALESCE(format_type(p.prorettype, NULL), 'N/A') AS actual_return_type,
    COALESCE(p.prosecdef, false) AS is_security_definer,
    COALESCE((SELECT cfg FROM unnest(COALESCE(p.proconfig, ARRAY[]::text[])) cfg WHERE cfg ILIKE 'search_path=%' LIMIT 1), 'UNSET') AS search_path_setting,
    COALESCE((
      SELECT array_agg(p2.proname || '(' || oidvectortypes(p2.proargtypes) || ')' ORDER BY oidvectortypes(p2.proargtypes))
      FROM pg_proc p2
      WHERE p2.pronamespace = (SELECT oid FROM pg_namespace WHERE nspname = 'public')
        AND p2.proname = ef.function_name
        AND oidvectortypes(p2.proargtypes) <> ef.expected_arg_types
    ), ARRAY[]::text[]) AS unexpected_overloads,
    -- Inspect EXECUTE ACL via aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner)))
    -- Note: proacl IS NULL defaults to PUBLIC (grantee=0) EXECUTE in PostgreSQL!
    CASE WHEN p.oid IS NULL THEN false ELSE EXISTS (
      SELECT 1 FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) AS a
      WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE'
    ) END AS public_execute,
    CASE WHEN p.oid IS NULL OR ro.anon_oid IS NULL THEN false ELSE EXISTS (
      SELECT 1 FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) AS a LEFT JOIN pg_roles r ON r.oid = a.grantee
      WHERE a.privilege_type = 'EXECUTE' AND (a.grantee = 0 OR COALESCE(pg_has_role(ro.anon_oid, r.oid, 'USAGE'), false))
    ) END AS anon_execute,
    CASE WHEN p.oid IS NULL OR ro.auth_oid IS NULL THEN false ELSE EXISTS (
      SELECT 1 FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) AS a LEFT JOIN pg_roles r ON r.oid = a.grantee
      WHERE a.privilege_type = 'EXECUTE' AND (a.grantee = 0 OR COALESCE(pg_has_role(ro.auth_oid, r.oid, 'USAGE'), false))
    ) END AS auth_execute,
    -- STRICT: NEVER default svc_execute to TRUE when service_role does not exist
    CASE WHEN p.oid IS NULL OR ro.svc_oid IS NULL THEN false ELSE EXISTS (
      SELECT 1 FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) AS a LEFT JOIN pg_roles r ON r.oid = a.grantee
      WHERE a.privilege_type = 'EXECUTE' AND (a.grantee = 0 OR COALESCE(pg_has_role(ro.svc_oid, r.oid, 'USAGE'), false))
    ) END AS svc_execute
  FROM expected_functions ef
  CROSS JOIN role_oids ro
  LEFT JOIN pg_proc p
    ON p.pronamespace = (SELECT oid FROM pg_namespace WHERE nspname = 'public')
   AND p.proname = ef.function_name
   AND oidvectortypes(p.proargtypes) = ef.expected_arg_types
)
SELECT
  function_name, expected_kind, exact_signature_exists, expected_arg_types, identity_arguments,
  actual_return_type, expected_return_type, is_security_definer, expected_secdef,
  search_path_setting, service_role_exists, svc_execute AS service_role_execute,
  COALESCE(NULLIF(ARRAY_TO_STRING(ARRAY_REMOVE(ARRAY[
    CASE WHEN public_execute THEN 'PUBLIC(grantee=0)' END,
    CASE WHEN anon_execute   THEN 'anon' END,
    CASE WHEN auth_execute   THEN 'authenticated' END
  ], NULL), ', '), ''), 'NONE') AS unauthorized_roles_with_execute,
  COALESCE(NULLIF(array_to_string(unexpected_overloads, ' | '), ''), 'NONE') AS unexpected_overloads,
  CASE
    WHEN NOT exact_signature_exists AND COALESCE(array_length(unexpected_overloads, 1), 0) > 0 THEN 'FAIL'
    WHEN NOT required_supabase_roles_exist THEN 'FAIL'
    WHEN NOT exact_signature_exists THEN 'NOT INSTALLED'
    WHEN COALESCE(array_length(unexpected_overloads, 1), 0) > 0
      OR actual_return_type <> expected_return_type
      OR is_security_definer <> expected_secdef
      OR public_execute OR anon_execute OR auth_execute
      OR (expected_kind = 'rpc_service_role_only' AND NOT svc_execute)
      OR search_path_setting = 'UNSET' OR search_path_setting NOT ILIKE '%pg_temp%' THEN 'FAIL'
    WHEN expected_kind = 'trigger_guard' AND NOT svc_execute THEN 'WARNING'
    ELSE 'PASS'
  END AS status
FROM fn_audit
ORDER BY
  CASE
    WHEN NOT exact_signature_exists AND required_supabase_roles_exist AND COALESCE(array_length(unexpected_overloads, 1), 0) = 0 THEN 1
    WHEN NOT exact_signature_exists OR NOT required_supabase_roles_exist OR COALESCE(array_length(unexpected_overloads, 1), 0) > 0
      OR actual_return_type <> expected_return_type OR is_security_definer <> expected_secdef
      OR public_execute OR anon_execute OR auth_execute
      OR (expected_kind = 'rpc_service_role_only' AND NOT svc_execute)
      OR search_path_setting = 'UNSET' OR search_path_setting NOT ILIKE '%pg_temp%' THEN 2
    WHEN expected_kind = 'trigger_guard' AND NOT svc_execute THEN 3
    ELSE 4
  END, expected_kind, function_name;

-- ============================================================================
-- CHECK 3: ALL 5 IMMUTABILITY & FIELD-PROTECTION TRIGGERS — APPEND-ONLY
--          FINANCIAL LEDGER ENFORCEMENT, LEGACY TRIGGER RECONCILIATION,
--          TIMING, LEVEL, EVENTS, ENABLED MODE, BODY & MUTATION-GRANT AUDIT
-- ============================================================================
-- NOTE ON SECTION 20.4 RECONCILIATION:
--   Section 20.4 intentionally runs:
--     DROP TRIGGER IF EXISTS trg_sf_reward_ledger_no_delete ON public.sf_reward_ledger;
--     CREATE TRIGGER trg_sf_reward_ledger_immutable
--       BEFORE UPDATE OR DELETE ON public.sf_reward_ledger ...
--   Intended final state: trg_sf_reward_ledger_immutable ACTIVE (blocking BOTH
--   UPDATE and DELETE) and legacy trg_sf_reward_ledger_no_delete ABSENT -> PASS.
--   If trg_sf_reward_ledger_no_delete exists WITHOUT trg_sf_reward_ledger_immutable
--   -> FAIL (UPDATE not blocked). If BOTH exist while trg_sf_reward_ledger_immutable
--   validly blocks UPDATE+DELETE -> WARNING (redundant legacy trigger).
-- ============================================================================
WITH expected_triggers(table_name, trigger_name, expected_function, trigger_role, must_block_update, must_block_delete) AS (
  VALUES
    ('sf_product_history',       'trg_sf_product_history_immutable',                     'sf_block_audit_ledger_mutation',       'immutable_ledger', true, true),
    ('sf_partner_activity_logs', 'trg_sf_partner_activity_logs_immutable',               'sf_block_audit_ledger_mutation',       'immutable_ledger', true, true),
    ('sf_reward_ledger',         'trg_sf_reward_ledger_immutable',                       'sf_block_reward_ledger_mutation',      'immutable_ledger', true, true),
    ('sf_user_notifications',    'trg_sf_user_notifications_protect_immutable_fields',   'sf_guard_user_notification_update',    'field_guard',      true, false),
    ('sf_partner_notifications', 'trg_sf_partner_notifications_protect_immutable_fields','sf_guard_partner_notification_update', 'field_guard',      true, false)
),
trig_audit AS (
  SELECT
    et.*,
    (c.oid IS NOT NULL) AS table_exists,
    (t.oid IS NOT NULL) AS trigger_exists,
    COALESCE(t.tgenabled::text, 'MISSING') AS enabled_mode,
    COALESCE(t.tgenabled IN ('O', 'A'), false) AS trigger_active_on_primary,
    COALESCE((t.tgtype & 1) <> 0, false) AS is_row_level,
    COALESCE((t.tgtype & 2) <> 0, false) AS is_before_trigger,
    COALESCE((t.tgtype & 4) <> 0, false) AS fires_on_insert,
    COALESCE((t.tgtype & 8) <> 0, false) AS fires_on_delete,
    COALESCE((t.tgtype & 16) <> 0, false) AS fires_on_update,
    COALESCE(p.proname::text, 'MISSING') AS actual_function_name,
    COALESCE(p.prorettype = 'trigger'::regtype, false) AS returns_trigger,
    COALESCE(NOT p.prosecdef, false) AS is_security_invoker,
    CASE
      WHEN p.oid IS NULL THEN false
      WHEN et.trigger_role = 'immutable_ledger' THEN
        (pg_get_functiondef(p.oid) ILIKE '%RAISE EXCEPTION%')
        AND (pg_get_functiondef(p.oid) !~* '\yRETURN\s+(NEW|OLD)\y')
      WHEN et.table_name = 'sf_user_notifications' THEN
        (pg_get_functiondef(p.oid) ILIKE '%RAISE EXCEPTION%')
        AND (pg_get_functiondef(p.oid) ILIKE '%user_id%')
        AND (pg_get_functiondef(p.oid) ILIKE '%event_type%')
        AND (pg_get_functiondef(p.oid) ILIKE '%action_url%')
        AND (pg_get_functiondef(p.oid) ILIKE '%idempotency_key%')
      WHEN et.table_name = 'sf_partner_notifications' THEN
        (pg_get_functiondef(p.oid) ILIKE '%RAISE EXCEPTION%')
        AND (pg_get_functiondef(p.oid) ILIKE '%partner_user_id%')
        AND (pg_get_functiondef(p.oid) ILIKE '%action_url%')
        AND (pg_get_functiondef(p.oid) ILIKE '%title%')
      ELSE false
    END AS function_body_valid,
    (et.table_name = 'sf_reward_ledger' AND c.oid IS NOT NULL AND EXISTS (
      SELECT 1 FROM pg_trigger t2 WHERE t2.tgrelid = c.oid AND t2.tgname = 'trg_sf_reward_ledger_no_delete' AND NOT t2.tgisinternal
    )) AS legacy_delete_only_trigger_present,
    CASE WHEN et.trigger_role = 'immutable_ledger' AND c.oid IS NOT NULL THEN COALESCE((
      SELECT array_agg(lbl ORDER BY lbl) FROM (
        SELECT DISTINCT (CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE COALESCE(r.rolname::text, a.grantee::text) END) || ':' || a.privilege_type AS lbl
        FROM aclexplode(COALESCE(c.relacl, acldefault('r', c.relowner))) AS a
        LEFT JOIN pg_roles r ON r.oid = a.grantee
        WHERE (a.grantee = 0 OR r.rolname IN ('anon','authenticated','service_role'))
          AND a.privilege_type IN ('UPDATE','DELETE','TRUNCATE')
      ) sub
    ), ARRAY[]::text[]) ELSE ARRAY[]::text[] END AS forbidden_ledger_mutation_grants,
    COALESCE(pg_get_triggerdef(t.oid), 'NOT INSTALLED') AS trigger_definition,
    CASE WHEN p.oid IS NOT NULL THEN left(regexp_replace(pg_get_functiondef(p.oid), '\s+', ' ', 'g'), 240) ELSE 'NOT INSTALLED' END AS function_definition_preview
  FROM expected_triggers et
  LEFT JOIN pg_class c
    ON c.relname = et.table_name
   AND c.relnamespace = (SELECT oid FROM pg_namespace WHERE nspname = 'public')
   AND c.relkind IN ('r', 'p')
  LEFT JOIN pg_trigger t ON t.tgrelid = c.oid AND t.tgname = et.trigger_name AND NOT t.tgisinternal
  LEFT JOIN pg_proc p ON p.oid = t.tgfoid
)
SELECT
  table_name, trigger_name, trigger_role, table_exists, trigger_exists, enabled_mode, is_before_trigger, is_row_level,
  CASE
    WHEN NOT table_exists THEN 'NOT INSTALLED'
    WHEN NOT trigger_exists THEN 'FAIL (Table installed without required trigger)'
    WHEN fires_on_insert THEN 'FAIL (Fires on INSERT — breaks append-only)'
    WHEN fires_on_update AND is_before_trigger AND is_row_level AND function_body_valid THEN
      CASE WHEN trigger_role = 'immutable_ledger' THEN 'BLOCKED (BEFORE UPDATE FOR EACH ROW -> unconditional RAISE EXCEPTION)'
           ELSE 'GUARDED (BEFORE UPDATE FOR EACH ROW -> protected fields immutable)' END
    ELSE 'FAIL (UPDATE NOT PROPERLY BLOCKED/GUARDED)'
  END AS update_enforcement,
  CASE
    WHEN NOT table_exists THEN 'NOT INSTALLED'
    WHEN NOT must_block_delete THEN 'N/A (BEFORE UPDATE field-immutability guard)'
    WHEN NOT trigger_exists THEN 'FAIL (Table installed without required trigger)'
    WHEN fires_on_delete AND is_before_trigger AND is_row_level AND function_body_valid THEN 'BLOCKED (BEFORE DELETE FOR EACH ROW -> unconditional RAISE EXCEPTION)'
    ELSE 'FAIL (DELETE NOT BLOCKED)'
  END AS delete_enforcement,
  CASE
    WHEN table_name <> 'sf_reward_ledger' THEN 'N/A'
    WHEN NOT table_exists THEN 'NOT INSTALLED'
    WHEN trigger_exists AND NOT legacy_delete_only_trigger_present THEN 'RECONCILED (trg_sf_reward_ledger_immutable active; legacy trg_sf_reward_ledger_no_delete cleanly replaced)'
    WHEN trigger_exists AND legacy_delete_only_trigger_present THEN 'WARNING (trg_sf_reward_ledger_immutable active, but redundant legacy trg_sf_reward_ledger_no_delete still attached)'
    WHEN NOT trigger_exists AND legacy_delete_only_trigger_present THEN 'FAIL (Unmigrated legacy delete-only trg_sf_reward_ledger_no_delete present without trg_sf_reward_ledger_immutable)'
    ELSE 'FAIL (No immutability trigger on installed sf_reward_ledger)'
  END AS reward_trigger_reconciliation,
  actual_function_name, function_body_valid, legacy_delete_only_trigger_present,
  COALESCE(NULLIF(array_to_string(forbidden_ledger_mutation_grants, ', '), ''), 'NONE') AS forbidden_ledger_mutation_grants,
  trigger_definition, function_definition_preview,
  CASE
    WHEN NOT table_exists THEN 'NOT INSTALLED'
    WHEN NOT trigger_exists THEN 'FAIL'
    WHEN NOT trigger_active_on_primary OR NOT is_before_trigger OR NOT is_row_level OR fires_on_insert
      OR actual_function_name <> expected_function OR NOT returns_trigger OR NOT is_security_invoker
      OR NOT function_body_valid
      OR COALESCE(array_length(forbidden_ledger_mutation_grants, 1), 0) > 0
      OR (must_block_update AND NOT fires_on_update) OR (must_block_delete AND NOT fires_on_delete) THEN 'FAIL'
    WHEN legacy_delete_only_trigger_present THEN 'WARNING'
    ELSE 'PASS'
  END AS status
FROM trig_audit
ORDER BY trigger_role, table_name, trigger_name;

-- ============================================================================
-- CHECK 3B: NOTIFICATION COLUMN-LEVEL UPDATE ISOLATION AUDIT (INDEPENDENT SCHEMAS)
--           Verifies sf_user_notifications and sf_partner_notifications
--           independently (schema columns + exact mutable column types +
--           table-level ACL + column-level ACL + non-admin FOR ALL policies).
-- ============================================================================
WITH notif_specs(table_name, expected_mutable_cols, expected_immutable_cols, legacy_forbidden_policy) AS (
  VALUES
    (
      'sf_user_notifications',
      ARRAY['is_read','read_at']::text[],
      ARRAY['id','user_id','idempotency_key','category','event_type','title','message','action_url','metadata','created_at']::text[],
      'sf_user_notifications_owner_all'
    ),
    (
      'sf_partner_notifications',
      ARRAY['is_read','read_at']::text[],
      ARRAY['id','partner_user_id','category','title','message','action_url','metadata','created_at']::text[],
      'sf_partner_notifications_owner_all'
    )
),
role_oids AS (
  SELECT
    (SELECT oid FROM pg_roles WHERE rolname = 'anon') AS anon_oid,
    (SELECT oid FROM pg_roles WHERE rolname = 'authenticated') AS auth_oid
),
notif_audit AS (
  SELECT
    ns.table_name,
    ns.expected_mutable_cols,
    (c.oid IS NOT NULL) AS table_exists,
    (ro.anon_oid IS NOT NULL AND ro.auth_oid IS NOT NULL) AS required_roles_exist,
    (ro.auth_oid IS NOT NULL) AS authenticated_role_exists,
    -- Independent per-table schema verification: mutable columns exist with exact types
    CASE WHEN c.oid IS NULL THEN ARRAY[]::text[] ELSE COALESCE((
      SELECT array_agg(mc ORDER BY mc) FROM unnest(ns.expected_mutable_cols) AS mc
      WHERE NOT EXISTS (
        SELECT 1 FROM pg_attribute att
        WHERE att.attrelid = c.oid AND att.attname = mc AND att.attnum > 0 AND NOT att.attisdropped
      )
    ), ARRAY[]::text[]) END AS missing_mutable_columns,
    CASE WHEN c.oid IS NULL THEN ARRAY[]::text[] ELSE COALESCE((
      SELECT array_agg(att.attname || ' (' || format_type(att.atttypid, att.atttypmod) || ')' ORDER BY att.attname)
      FROM pg_attribute att
      WHERE att.attrelid = c.oid AND att.attnum > 0 AND NOT att.attisdropped
        AND ((att.attname = 'is_read' AND att.atttypid <> 'boolean'::regtype)
          OR (att.attname = 'read_at' AND att.atttypid <> 'timestamptz'::regtype))
    ), ARRAY[]::text[]) END AS wrong_type_mutable_columns,
    -- Independent per-table schema verification: expected immutable columns exist
    CASE WHEN c.oid IS NULL THEN ARRAY[]::text[] ELSE COALESCE((
      SELECT array_agg(ic ORDER BY ic) FROM unnest(ns.expected_immutable_cols) AS ic
      WHERE NOT EXISTS (
        SELECT 1 FROM pg_attribute att
        WHERE att.attrelid = c.oid AND att.attname = ic AND att.attnum > 0 AND NOT att.attisdropped
      )
    ), ARRAY[]::text[]) END AS missing_immutable_columns,
    CASE WHEN c.oid IS NULL THEN false ELSE EXISTS (
      SELECT 1 FROM aclexplode(COALESCE(c.relacl, acldefault('r', c.relowner))) AS a LEFT JOIN pg_roles r ON r.oid = a.grantee
      WHERE a.privilege_type = 'UPDATE' AND (a.grantee = 0
        OR COALESCE(pg_has_role(ro.anon_oid, r.oid, 'USAGE'), false)
        OR COALESCE(pg_has_role(ro.auth_oid, r.oid, 'USAGE'), false))
    ) END AS has_table_wide_update_for_public_anon_auth,
    CASE WHEN c.oid IS NULL THEN false ELSE EXISTS (
      SELECT 1 FROM aclexplode(COALESCE(c.relacl, acldefault('r', c.relowner))) AS a LEFT JOIN pg_roles r ON r.oid = a.grantee
      WHERE a.privilege_type IN ('INSERT','DELETE','TRUNCATE') AND (a.grantee = 0
        OR COALESCE(pg_has_role(ro.anon_oid, r.oid, 'USAGE'), false)
        OR COALESCE(pg_has_role(ro.auth_oid, r.oid, 'USAGE'), false))
    ) END AS has_insert_delete_for_public_anon_auth,
    CASE WHEN c.oid IS NULL THEN ARRAY[]::text[] ELSE COALESCE((
      SELECT array_agg(DISTINCT att.attname::text ORDER BY att.attname::text)
      FROM pg_attribute att CROSS JOIN LATERAL aclexplode(att.attacl) AS a LEFT JOIN pg_roles r ON r.oid = a.grantee
      WHERE att.attrelid = c.oid AND att.attnum > 0 AND NOT att.attisdropped AND att.attacl IS NOT NULL
        AND a.privilege_type = 'UPDATE' AND COALESCE(pg_has_role(ro.auth_oid, r.oid, 'USAGE'), false)
    ), ARRAY[]::text[]) END AS auth_updatable_columns,
    CASE WHEN c.oid IS NULL THEN ARRAY[]::text[] ELSE COALESCE((
      SELECT array_agg(DISTINCT att.attname::text ORDER BY att.attname::text)
      FROM pg_attribute att CROSS JOIN LATERAL aclexplode(att.attacl) AS a LEFT JOIN pg_roles r ON r.oid = a.grantee
      WHERE att.attrelid = c.oid AND att.attnum > 0 AND NOT att.attisdropped AND att.attacl IS NOT NULL
        AND a.privilege_type = 'UPDATE' AND NOT (att.attname::text = ANY(ns.expected_mutable_cols))
        AND (a.grantee = 0
          OR COALESCE(pg_has_role(ro.anon_oid, r.oid, 'USAGE'), false)
          OR COALESCE(pg_has_role(ro.auth_oid, r.oid, 'USAGE'), false))
    ), ARRAY[]::text[]) END AS forbidden_updatable_columns,
    CASE WHEN c.oid IS NULL THEN ARRAY[]::text[] ELSE COALESCE((
      SELECT array_agg(DISTINCT att.attname::text ORDER BY att.attname::text)
      FROM pg_attribute att CROSS JOIN LATERAL aclexplode(att.attacl) AS a LEFT JOIN pg_roles r ON r.oid = a.grantee
      WHERE att.attrelid = c.oid AND att.attnum > 0 AND NOT att.attisdropped AND att.attacl IS NOT NULL
        AND a.privilege_type = 'UPDATE'
        AND (a.grantee = 0 OR COALESCE(pg_has_role(ro.anon_oid, r.oid, 'USAGE'), false))
    ), ARRAY[]::text[]) END AS public_or_anon_updatable_columns,
    -- Check per-table legacy forbidden policy AND any non-admin FOR ALL policy on this notification table
    COALESCE((
      SELECT array_agg(pol.policyname || ' [' || pol.cmd || '->' || array_to_string(pol.roles, ',') || ']' ORDER BY pol.policyname)
      FROM pg_policies pol
      WHERE pol.schemaname = 'public' AND pol.tablename = ns.table_name
        AND (pol.policyname = ns.legacy_forbidden_policy
          OR (pol.cmd = 'ALL'
              AND ('anon' = ANY(pol.roles) OR 'public' = ANY(pol.roles)
                   OR ('authenticated' = ANY(pol.roles)
                       AND NOT (COALESCE(pol.qual, '') ~* 'role\s*=\s*''admin''' AND COALESCE(pol.qual, '') !~* '\yOR\y')))))
    ), ARRAY[]::text[]) AS unsafe_all_policies
  FROM notif_specs ns
  CROSS JOIN role_oids ro
  LEFT JOIN pg_class c
    ON c.relname = ns.table_name
   AND c.relnamespace = (SELECT oid FROM pg_namespace WHERE nspname = 'public')
   AND c.relkind IN ('r', 'p')
)
SELECT
  table_name, table_exists, authenticated_role_exists,
  array_to_string(expected_mutable_cols, ', ') AS expected_mutable_cols,
  COALESCE(NULLIF(array_to_string(missing_mutable_columns, ', '), ''), 'NONE') AS missing_mutable_columns,
  COALESCE(NULLIF(array_to_string(wrong_type_mutable_columns, ', '), ''), 'NONE') AS wrong_type_mutable_columns,
  COALESCE(NULLIF(array_to_string(missing_immutable_columns, ', '), ''), 'NONE') AS missing_immutable_columns,
  has_table_wide_update_for_public_anon_auth, has_insert_delete_for_public_anon_auth,
  COALESCE(NULLIF(array_to_string(auth_updatable_columns, ', '), ''), 'NONE') AS auth_updatable_columns,
  COALESCE(NULLIF(array_to_string(forbidden_updatable_columns, ', '), ''), 'NONE') AS forbidden_updatable_columns,
  COALESCE(NULLIF(array_to_string(public_or_anon_updatable_columns, ', '), ''), 'NONE') AS public_or_anon_updatable_columns,
  COALESCE(NULLIF(array_to_string(unsafe_all_policies, ' | '), ''), 'NONE') AS unsafe_all_policies,
  CASE
    WHEN NOT table_exists THEN 'NOT INSTALLED'
    WHEN NOT required_roles_exist
      OR COALESCE(array_length(missing_mutable_columns, 1), 0) > 0
      OR COALESCE(array_length(wrong_type_mutable_columns, 1), 0) > 0
      OR COALESCE(array_length(missing_immutable_columns, 1), 0) > 0
      OR has_table_wide_update_for_public_anon_auth OR has_insert_delete_for_public_anon_auth
      OR COALESCE(array_length(forbidden_updatable_columns, 1), 0) > 0
      OR COALESCE(array_length(public_or_anon_updatable_columns, 1), 0) > 0
      OR COALESCE(array_length(unsafe_all_policies, 1), 0) > 0
      OR NOT (auth_updatable_columns @> expected_mutable_cols AND expected_mutable_cols @> auth_updatable_columns) THEN 'FAIL'
    ELSE 'PASS'
  END AS status
FROM notif_audit
ORDER BY table_name;

-- ============================================================================
-- CHECK 4A: PRIVATE KYC STORAGE BUCKET (`sf-partner-kyc-private`),
--           DIRECT `anon` + `PUBLIC` ACL AUDIT ON `storage.objects`, AND
--           STRICT 3-TIER `storage.objects` POLICY CLASSIFICATION
--           (VERIFIED_SAFE vs UNCERTAIN vs FAIL — UNCERTAIN NEVER PASSES)
-- ============================================================================
WITH caller_privs AS (
  SELECT COALESCE(r.rolsuper, false) OR COALESCE(r.rolbypassrls, false) AS can_bypass_rls
  FROM pg_roles r WHERE r.rolname = current_user
),
role_oids AS (
  SELECT
    (SELECT oid FROM pg_roles WHERE rolname = 'anon') AS anon_oid,
    (SELECT oid FROM pg_roles WHERE rolname = 'authenticated') AS auth_oid,
    (SELECT oid FROM pg_roles WHERE rolname = 'service_role') AS svc_oid
),
storage_policies_classified AS (
  SELECT
    pol.policyname, pol.cmd, pol.roles,
    COALESCE(pol.qual, '') AS q,
    COALESCE(pol.with_check, '') AS wc,
    CASE
      -- 1. Service-role-only policies do not expose KYC to anon/PUBLIC/authenticated
      WHEN pol.roles = ARRAY['service_role']::name[] THEN 'VERIFIED_SAFE: SERVICE_ROLE_ONLY'

      -- 2. Definite FAIL: anon/PUBLIC policy referencing KYC, missing bucket_id, or using negated/wildcard bucket_id
      WHEN ('anon' = ANY(pol.roles) OR 'public' = ANY(pol.roles)) AND (
        pol.policyname ILIKE '%sf-partner-kyc-private%'
        OR COALESCE(pol.qual, '') ILIKE '%sf-partner-kyc-private%'
        OR COALESCE(pol.with_check, '') ILIKE '%sf-partner-kyc-private%'
        OR COALESCE(pol.qual, '') ~* '\ybucket_id\s*(<>|!=|NOT\s+IN|I?LIKE|~|!~|IS\s+NOT\s+NULL|IS\s+DISTINCT\s+FROM)'
        OR COALESCE(pol.with_check, '') ~* '\ybucket_id\s*(<>|!=|NOT\s+IN|I?LIKE|~|!~|IS\s+NOT\s+NULL|IS\s+DISTINCT\s+FROM)'
        OR (pol.cmd IN ('SELECT','DELETE','UPDATE','ALL') AND COALESCE(pol.qual, '') !~* '\ybucket_id\y')
        OR (pol.cmd = 'INSERT' AND COALESCE(pol.with_check, '') !~* '\ybucket_id\y')
        OR (pol.cmd IN ('UPDATE','ALL') AND pol.with_check IS NOT NULL AND COALESCE(pol.with_check, '') !~* '\ybucket_id\y')
      ) THEN 'FAIL: ANON/PUBLIC KYC EXPOSURE RISK'

      -- 3. Verified safe other-bucket literal policy (known Supabase roles only):
      --    Must contain explicit positive literal bucket_id = '...' or = ANY (ARRAY['...']),
      --    zero sf-partner-kyc-private, zero OR/NOT/CASE/WHEN/SELECT/UNION, zero negated/wildcard bucket_id.
      WHEN pol.roles <@ ARRAY['anon','public','authenticated','service_role']::name[]
        AND pol.policyname NOT ILIKE '%sf-partner-kyc-private%'
        AND COALESCE(pol.qual, '') NOT ILIKE '%sf-partner-kyc-private%'
        AND COALESCE(pol.with_check, '') NOT ILIKE '%sf-partner-kyc-private%'
        AND COALESCE(pol.qual, '') !~* '\y(OR|NOT|CASE|WHEN|SELECT|UNION)\y'
        AND COALESCE(pol.with_check, '') !~* '\y(OR|NOT|CASE|WHEN|SELECT|UNION)\y'
        AND COALESCE(pol.qual, '') !~* '\ybucket_id\s*(<>|!=|NOT\s+IN|I?LIKE|~|!~|IS\s+NOT\s+NULL|IS\s+DISTINCT\s+FROM)'
        AND COALESCE(pol.with_check, '') !~* '\ybucket_id\s*(<>|!=|NOT\s+IN|I?LIKE|~|!~|IS\s+NOT\s+NULL|IS\s+DISTINCT\s+FROM)'
        AND (
          (pol.cmd IN ('SELECT','DELETE')
            AND (COALESCE(pol.qual, '') ~* '\ybucket_id\s*=\s*''[^'']+'''
              OR COALESCE(pol.qual, '') ~* '\ybucket_id\s*=\s*ANY\s*\(\s*ARRAY\s*\[\s*''[^'']+''(::[a-z_ ]+)?(\s*,\s*''[^'']+''(::[a-z_ ]+)?)*\s*\]'))
          OR (pol.cmd = 'INSERT'
            AND (COALESCE(pol.with_check, '') ~* '\ybucket_id\s*=\s*''[^'']+'''
              OR COALESCE(pol.with_check, '') ~* '\ybucket_id\s*=\s*ANY\s*\(\s*ARRAY\s*\[\s*''[^'']+''(::[a-z_ ]+)?(\s*,\s*''[^'']+''(::[a-z_ ]+)?)*\s*\]'))
          OR (pol.cmd IN ('UPDATE','ALL')
            AND (COALESCE(pol.qual, '') ~* '\ybucket_id\s*=\s*''[^'']+'''
              OR COALESCE(pol.qual, '') ~* '\ybucket_id\s*=\s*ANY\s*\(\s*ARRAY\s*\[\s*''[^'']+''(::[a-z_ ]+)?(\s*,\s*''[^'']+''(::[a-z_ ]+)?)*\s*\]')
            AND (pol.with_check IS NULL
              OR COALESCE(pol.with_check, '') ~* '\ybucket_id\s*=\s*''[^'']+'''
              OR COALESCE(pol.with_check, '') ~* '\ybucket_id\s*=\s*ANY\s*\(\s*ARRAY\s*\[\s*''[^'']+''(::[a-z_ ]+)?(\s*,\s*''[^'']+''(::[a-z_ ]+)?)*\s*\]'))
        ) THEN 'VERIFIED_SAFE: EXPLICIT_OTHER_BUCKET_LITERAL'

      -- 4. UNCERTAIN anon/PUBLIC policy (e.g., uses OR, NOT, CASE, subquery, helper function, or dynamic bucket_id expression) -> NEVER PASS (FAIL)
      WHEN ('anon' = ANY(pol.roles) OR 'public' = ANY(pol.roles))
        THEN 'UNCERTAIN: ANON/PUBLIC SCOPE UNPROVABLE (FAIL)'

      -- 5. Verified admin-only KYC policy (authenticated only, zero OR/NOT/CASE/WHEN/UNION, explicit bucket_id = 'sf-partner-kyc-private' + explicit admin role predicate)
      WHEN pol.roles = ARRAY['authenticated']::name[]
        AND COALESCE(pol.qual, '') !~* '\y(OR|NOT|CASE|WHEN|UNION)\y'
        AND COALESCE(pol.with_check, '') !~* '\y(OR|NOT|CASE|WHEN|UNION)\y'
        AND (
          (pol.cmd IN ('SELECT','DELETE')
            AND COALESCE(pol.qual, '') ~* '\ybucket_id\s*=\s*''sf-partner-kyc-private'''
            AND COALESCE(pol.qual, '') ~* 'role\s*=\s*(''admin''|ANY\s*\([^)]*''admin'')')
          OR (pol.cmd = 'INSERT'
            AND COALESCE(pol.with_check, '') ~* '\ybucket_id\s*=\s*''sf-partner-kyc-private'''
            AND COALESCE(pol.with_check, '') ~* 'role\s*=\s*(''admin''|ANY\s*\([^)]*''admin'')')
          OR (pol.cmd IN ('UPDATE','ALL')
            AND COALESCE(pol.qual, '') ~* '\ybucket_id\s*=\s*''sf-partner-kyc-private'''
            AND COALESCE(pol.qual, '') ~* 'role\s*=\s*(''admin''|ANY\s*\([^)]*''admin'')'
            AND (pol.with_check IS NULL
              OR (COALESCE(pol.with_check, '') ~* '\ybucket_id\s*=\s*''sf-partner-kyc-private'''
                  AND COALESCE(pol.with_check, '') ~* 'role\s*=\s*(''admin''|ANY\s*\([^)]*''admin'')')))
        ) THEN 'VERIFIED_SAFE: ADMIN_SCOPED_KYC'

      -- 6. Definite FAIL: authenticated policy referencing KYC without admin check, missing bucket_id, or using negated/wildcard bucket_id
      WHEN 'authenticated' = ANY(pol.roles) AND (
        ((pol.policyname ILIKE '%sf-partner-kyc-private%'
          OR COALESCE(pol.qual, '') ILIKE '%sf-partner-kyc-private%'
          OR COALESCE(pol.with_check, '') ILIKE '%sf-partner-kyc-private%')
         AND NOT (COALESCE(pol.qual, '') ~* 'role\s*=\s*(''admin''|ANY\s*\([^)]*''admin'')'
                  OR COALESCE(pol.with_check, '') ~* 'role\s*=\s*(''admin''|ANY\s*\([^)]*''admin'')'))
        OR COALESCE(pol.qual, '') ~* '\ybucket_id\s*(<>|!=|NOT\s+IN|I?LIKE|~|!~|IS\s+NOT\s+NULL|IS\s+DISTINCT\s+FROM)'
        OR COALESCE(pol.with_check, '') ~* '\ybucket_id\s*(<>|!=|NOT\s+IN|I?LIKE|~|!~|IS\s+NOT\s+NULL|IS\s+DISTINCT\s+FROM)'
        OR (pol.cmd IN ('SELECT','DELETE','UPDATE','ALL') AND COALESCE(pol.qual, '') !~* '\ybucket_id\y')
        OR (pol.cmd = 'INSERT' AND COALESCE(pol.with_check, '') !~* '\ybucket_id\y')
        OR (pol.cmd IN ('UPDATE','ALL') AND pol.with_check IS NOT NULL AND COALESCE(pol.with_check, '') !~* '\ybucket_id\y')
      ) THEN 'FAIL: NON-ADMIN AUTHENTICATED KYC EXPOSURE RISK'

      -- 7. Everything else (OR/NOT/subquery/helper function/non-standard role) -> UNCERTAIN (NEVER PASS)
      ELSE 'UNCERTAIN: SCOPE UNPROVABLE STATICALLY (MANUAL REVIEW REQUIRED)'
    END AS classification
  FROM pg_policies pol
  WHERE pol.schemaname = 'storage' AND pol.tablename = 'objects'
),
storage_meta AS MATERIALIZED (
  SELECT
    (ro.anon_oid IS NOT NULL) AS anon_role_exists,
    (sb.oid IS NOT NULL) AS storage_buckets_exists,
    (so.oid IS NOT NULL) AS storage_objects_exists,
    COALESCE(so.relrowsecurity, false) AS storage_objects_rls_enabled,
    CASE WHEN sb.oid IS NULL THEN false ELSE (
      has_schema_privilege(current_user, sb.relnamespace, 'USAGE')
      AND has_table_privilege(current_user, sb.oid, 'SELECT')
      AND (NOT sb.relrowsecurity OR cp.can_bypass_rls OR (current_user = pg_get_userbyid(sb.relowner) AND NOT sb.relforcerowsecurity))
    ) END AS can_read_storage_buckets_unfiltered,
    CASE WHEN sb.oid IS NULL THEN false ELSE (
      SELECT COUNT(*) = 4 FROM pg_attribute att JOIN pg_type ty ON ty.oid = att.atttypid
      WHERE att.attrelid = sb.oid AND att.attnum > 0 AND NOT att.attisdropped
        AND ((att.attname = 'id' AND ty.typcategory = 'S')
          OR (att.attname = 'public' AND att.atttypid = 'boolean'::regtype)
          OR (att.attname = 'file_size_limit' AND ty.typcategory = 'N')
          OR (att.attname = 'allowed_mime_types' AND ty.typcategory = 'A'))
    ) END AS storage_buckets_schema_valid,
    COALESCE((SELECT COUNT(*) FROM storage_policies_classified), 0) AS total_storage_objects_policies,
    COALESCE((SELECT array_agg(policyname || ' [' || cmd || '->' || array_to_string(roles, ',') || ']' ORDER BY policyname)
      FROM storage_policies_classified WHERE classification LIKE 'FAIL:%' OR classification = 'UNCERTAIN: ANON/PUBLIC SCOPE UNPROVABLE (FAIL)'), ARRAY[]::text[]) AS failing_storage_policies,
    COALESCE((SELECT array_agg(policyname || ' [' || cmd || '->' || array_to_string(roles, ',') || ']' ORDER BY policyname)
      FROM storage_policies_classified WHERE classification = 'UNCERTAIN: SCOPE UNPROVABLE STATICALLY (MANUAL REVIEW REQUIRED)'), ARRAY[]::text[]) AS uncertain_storage_policies,
    -- Direct PUBLIC (grantee=0) table-level grants on storage.objects
    CASE WHEN so.oid IS NULL THEN ARRAY[]::text[] ELSE COALESCE((
      SELECT array_agg(DISTINCT a.privilege_type ORDER BY a.privilege_type)
      FROM aclexplode(COALESCE(so.relacl, acldefault('r', so.relowner))) AS a WHERE a.grantee = 0
    ), ARRAY[]::text[]) END AS public_storage_objects_acl,
    -- Direct AND inherited `anon` table-level grants on storage.objects (never silently omitted)
    CASE WHEN so.oid IS NULL OR ro.anon_oid IS NULL THEN ARRAY[]::text[] ELSE COALESCE((
      SELECT array_agg(DISTINCT a.privilege_type ORDER BY a.privilege_type)
      FROM aclexplode(COALESCE(so.relacl, acldefault('r', so.relowner))) AS a LEFT JOIN pg_roles r ON r.oid = a.grantee
      WHERE a.grantee <> 0 AND COALESCE(pg_has_role(ro.anon_oid, r.oid, 'USAGE'), false)
    ), ARRAY[]::text[]) END AS anon_storage_objects_acl,
    -- RLS-bypassing / DDL privileges for anon on storage.objects (TRUNCATE is NOT blocked by RLS!)
    CASE WHEN so.oid IS NULL OR ro.anon_oid IS NULL THEN ARRAY[]::text[] ELSE COALESCE((
      SELECT array_agg(DISTINCT a.privilege_type ORDER BY a.privilege_type)
      FROM aclexplode(COALESCE(so.relacl, acldefault('r', so.relowner))) AS a LEFT JOIN pg_roles r ON r.oid = a.grantee
      WHERE (a.grantee = 0 OR COALESCE(pg_has_role(ro.anon_oid, r.oid, 'USAGE'), false))
        AND a.privilege_type IN ('TRUNCATE','REFERENCES','TRIGGER')
    ), ARRAY[]::text[]) END AS anon_storage_objects_ddl_acl,
    -- Direct/inherited anon write DML grants on storage.objects (rely entirely on RLS if present)
    CASE WHEN so.oid IS NULL OR ro.anon_oid IS NULL THEN ARRAY[]::text[] ELSE COALESCE((
      SELECT array_agg(DISTINCT a.privilege_type ORDER BY a.privilege_type)
      FROM aclexplode(COALESCE(so.relacl, acldefault('r', so.relowner))) AS a LEFT JOIN pg_roles r ON r.oid = a.grantee
      WHERE a.grantee <> 0 AND COALESCE(pg_has_role(ro.anon_oid, r.oid, 'USAGE'), false)
        AND a.privilege_type IN ('INSERT','UPDATE','DELETE')
    ), ARRAY[]::text[]) END AS anon_storage_objects_write_acl
  FROM caller_privs cp
  CROSS JOIN role_oids ro
  LEFT JOIN pg_class sb ON sb.relname = 'buckets' AND sb.relnamespace = (SELECT oid FROM pg_namespace WHERE nspname = 'storage') AND sb.relkind IN ('r', 'p')
  LEFT JOIN pg_class so ON so.relname = 'objects' AND so.relnamespace = (SELECT oid FROM pg_namespace WHERE nspname = 'storage') AND so.relkind IN ('r', 'p')
),
bucket_probe AS (
  SELECT sm.*,
    CASE WHEN sm.storage_buckets_exists AND sm.can_read_storage_buckets_unfiltered AND sm.storage_buckets_schema_valid THEN
      query_to_xml('SELECT id, COALESCE(public::text,''NULL'') AS is_public, COALESCE(file_size_limit::text,'''') AS file_size_limit, COALESCE(array_to_string(allowed_mime_types,'',''),'''') AS allowed_mime_types FROM storage.buckets WHERE id = ''sf-partner-kyc-private'' LIMIT 1', false, true, '')
    ELSE NULL END AS bucket_xml
  FROM storage_meta sm
),
bucket_parsed AS (
  SELECT bp.*,
    (xpath('/row/id/text()', bp.bucket_xml))[1]::text AS bucket_id,
    (xpath('/row/is_public/text()', bp.bucket_xml))[1]::text AS bucket_public_text,
    (xpath('/row/file_size_limit/text()', bp.bucket_xml))[1]::text AS file_size_limit,
    (xpath('/row/allowed_mime_types/text()', bp.bucket_xml))[1]::text AS allowed_mime_types
  FROM bucket_probe bp
)
SELECT
  'sf-partner-kyc-private' AS bucket_name, anon_role_exists, storage_buckets_exists, can_read_storage_buckets_unfiltered,
  (bucket_id IS NOT NULL) AS bucket_exists, (bucket_public_text = 'false') AS is_private_bucket,
  storage_objects_rls_enabled, total_storage_objects_policies,
  COALESCE(NULLIF(array_to_string(failing_storage_policies, ' | '), ''), 'NONE') AS failing_storage_policies,
  COALESCE(NULLIF(array_to_string(uncertain_storage_policies, ' | '), ''), 'NONE') AS uncertain_storage_policies,
  COALESCE(NULLIF(array_to_string(public_storage_objects_acl, ', '), ''), 'NONE') AS public_storage_objects_acl,
  COALESCE(NULLIF(array_to_string(anon_storage_objects_acl, ', '), ''), 'NONE') AS anon_storage_objects_acl,
  COALESCE(NULLIF(array_to_string(anon_storage_objects_ddl_acl, ', '), ''), 'NONE') AS anon_storage_objects_ddl_acl,
  COALESCE(NULLIF(array_to_string(anon_storage_objects_write_acl, ', '), ''), 'NONE') AS anon_storage_objects_write_acl,
  COALESCE(file_size_limit, 'N/A') AS file_size_limit_bytes,
  COALESCE(allowed_mime_types, 'N/A') AS allowed_mime_types,
  CASE
    WHEN NOT storage_buckets_exists OR NOT storage_objects_exists THEN 'NOT INSTALLED'
    WHEN NOT anon_role_exists THEN 'FAIL'
    WHEN NOT storage_objects_rls_enabled
      OR COALESCE(array_length(failing_storage_policies, 1), 0) > 0
      OR COALESCE(array_length(public_storage_objects_acl, 1), 0) > 0
      OR COALESCE(array_length(anon_storage_objects_ddl_acl, 1), 0) > 0 THEN 'FAIL'
    WHEN NOT storage_buckets_schema_valid THEN 'FAIL'
    WHEN NOT can_read_storage_buckets_unfiltered THEN 'INSUFFICIENT PRIVILEGES'
    WHEN bucket_id IS NULL THEN 'NOT INSTALLED'
    WHEN bucket_public_text <> 'false' THEN 'FAIL'
    WHEN COALESCE(array_length(uncertain_storage_policies, 1), 0) > 0
      OR COALESCE(array_length(anon_storage_objects_write_acl, 1), 0) > 0
      THEN 'WARNING (Uncertain storage policy scope or anon table-level write ACL on storage.objects — manual review required; cannot auto-PASS)'
    ELSE 'PASS (Static catalog/ACL/RLS/bucket private checks passed — manual runtime signed-URL & SET ROLE tests still required)'
  END AS status
FROM bucket_parsed;

-- ============================================================================
-- CHECK 4B: COMPLETE INVENTORY OF ALL `storage.objects` POLICIES (READ-ONLY)
--           Classifies EVERY policy into VERIFIED_SAFE, UNCERTAIN, or FAIL.
-- ============================================================================
SELECT
  pol.policyname, pol.cmd, array_to_string(pol.roles, ', ') AS roles,
  COALESCE(pol.qual, 'NULL (unrestricted)') AS using_qual,
  COALESCE(pol.with_check, 'NULL') AS with_check_expr,
  CASE
    WHEN pol.roles = ARRAY['service_role']::name[] THEN 'VERIFIED_SAFE: SERVICE_ROLE_ONLY'
    WHEN ('anon' = ANY(pol.roles) OR 'public' = ANY(pol.roles)) AND (
      pol.policyname ILIKE '%sf-partner-kyc-private%'
      OR COALESCE(pol.qual, '') ILIKE '%sf-partner-kyc-private%'
      OR COALESCE(pol.with_check, '') ILIKE '%sf-partner-kyc-private%'
      OR COALESCE(pol.qual, '') ~* '\ybucket_id\s*(<>|!=|NOT\s+IN|I?LIKE|~|!~|IS\s+NOT\s+NULL|IS\s+DISTINCT\s+FROM)'
      OR COALESCE(pol.with_check, '') ~* '\ybucket_id\s*(<>|!=|NOT\s+IN|I?LIKE|~|!~|IS\s+NOT\s+NULL|IS\s+DISTINCT\s+FROM)'
      OR (pol.cmd IN ('SELECT','DELETE','UPDATE','ALL') AND COALESCE(pol.qual, '') !~* '\ybucket_id\y')
      OR (pol.cmd = 'INSERT' AND COALESCE(pol.with_check, '') !~* '\ybucket_id\y')
      OR (pol.cmd IN ('UPDATE','ALL') AND pol.with_check IS NOT NULL AND COALESCE(pol.with_check, '') !~* '\ybucket_id\y')
    ) THEN 'FAIL: ANON/PUBLIC KYC EXPOSURE RISK'
    WHEN pol.roles <@ ARRAY['anon','public','authenticated','service_role']::name[]
      AND pol.policyname NOT ILIKE '%sf-partner-kyc-private%'
      AND COALESCE(pol.qual, '') NOT ILIKE '%sf-partner-kyc-private%'
      AND COALESCE(pol.with_check, '') NOT ILIKE '%sf-partner-kyc-private%'
      AND COALESCE(pol.qual, '') !~* '\y(OR|NOT|CASE|WHEN|SELECT|UNION)\y'
      AND COALESCE(pol.with_check, '') !~* '\y(OR|NOT|CASE|WHEN|SELECT|UNION)\y'
      AND COALESCE(pol.qual, '') !~* '\ybucket_id\s*(<>|!=|NOT\s+IN|I?LIKE|~|!~|IS\s+NOT\s+NULL|IS\s+DISTINCT\s+FROM)'
      AND COALESCE(pol.with_check, '') !~* '\ybucket_id\s*(<>|!=|NOT\s+IN|I?LIKE|~|!~|IS\s+NOT\s+NULL|IS\s+DISTINCT\s+FROM)'
      AND (
        (pol.cmd IN ('SELECT','DELETE')
          AND (COALESCE(pol.qual, '') ~* '\ybucket_id\s*=\s*''[^'']+'''
            OR COALESCE(pol.qual, '') ~* '\ybucket_id\s*=\s*ANY\s*\(\s*ARRAY\s*\[\s*''[^'']+''(::[a-z_ ]+)?(\s*,\s*''[^'']+''(::[a-z_ ]+)?)*\s*\]'))
        OR (pol.cmd = 'INSERT'
          AND (COALESCE(pol.with_check, '') ~* '\ybucket_id\s*=\s*''[^'']+'''
            OR COALESCE(pol.with_check, '') ~* '\ybucket_id\s*=\s*ANY\s*\(\s*ARRAY\s*\[\s*''[^'']+''(::[a-z_ ]+)?(\s*,\s*''[^'']+''(::[a-z_ ]+)?)*\s*\]'))
        OR (pol.cmd IN ('UPDATE','ALL')
          AND (COALESCE(pol.qual, '') ~* '\ybucket_id\s*=\s*''[^'']+'''
            OR COALESCE(pol.qual, '') ~* '\ybucket_id\s*=\s*ANY\s*\(\s*ARRAY\s*\[\s*''[^'']+''(::[a-z_ ]+)?(\s*,\s*''[^'']+''(::[a-z_ ]+)?)*\s*\]')
          AND (pol.with_check IS NULL
            OR COALESCE(pol.with_check, '') ~* '\ybucket_id\s*=\s*''[^'']+'''
            OR COALESCE(pol.with_check, '') ~* '\ybucket_id\s*=\s*ANY\s*\(\s*ARRAY\s*\[\s*''[^'']+''(::[a-z_ ]+)?(\s*,\s*''[^'']+''(::[a-z_ ]+)?)*\s*\]'))
      ) THEN 'VERIFIED_SAFE: EXPLICIT_OTHER_BUCKET_LITERAL'
    WHEN ('anon' = ANY(pol.roles) OR 'public' = ANY(pol.roles))
      THEN 'UNCERTAIN: ANON/PUBLIC SCOPE UNPROVABLE (FAIL)'
    WHEN pol.roles = ARRAY['authenticated']::name[]
      AND COALESCE(pol.qual, '') !~* '\y(OR|NOT|CASE|WHEN|UNION)\y'
      AND COALESCE(pol.with_check, '') !~* '\y(OR|NOT|CASE|WHEN|UNION)\y'
      AND (
        (pol.cmd IN ('SELECT','DELETE')
          AND COALESCE(pol.qual, '') ~* '\ybucket_id\s*=\s*''sf-partner-kyc-private'''
          AND COALESCE(pol.qual, '') ~* 'role\s*=\s*(''admin''|ANY\s*\([^)]*''admin'')')
        OR (pol.cmd = 'INSERT'
          AND COALESCE(pol.with_check, '') ~* '\ybucket_id\s*=\s*''sf-partner-kyc-private'''
          AND COALESCE(pol.with_check, '') ~* 'role\s*=\s*(''admin''|ANY\s*\([^)]*''admin'')')
        OR (pol.cmd IN ('UPDATE','ALL')
          AND COALESCE(pol.qual, '') ~* '\ybucket_id\s*=\s*''sf-partner-kyc-private'''
          AND COALESCE(pol.qual, '') ~* 'role\s*=\s*(''admin''|ANY\s*\([^)]*''admin'')'
          AND (pol.with_check IS NULL
            OR (COALESCE(pol.with_check, '') ~* '\ybucket_id\s*=\s*''sf-partner-kyc-private'''
                AND COALESCE(pol.with_check, '') ~* 'role\s*=\s*(''admin''|ANY\s*\([^)]*''admin'')')))
      ) THEN 'VERIFIED_SAFE: ADMIN_SCOPED_KYC'
    WHEN 'authenticated' = ANY(pol.roles) AND (
      ((pol.policyname ILIKE '%sf-partner-kyc-private%'
        OR COALESCE(pol.qual, '') ILIKE '%sf-partner-kyc-private%'
        OR COALESCE(pol.with_check, '') ILIKE '%sf-partner-kyc-private%')
       AND NOT (COALESCE(pol.qual, '') ~* 'role\s*=\s*(''admin''|ANY\s*\([^)]*''admin'')'
                OR COALESCE(pol.with_check, '') ~* 'role\s*=\s*(''admin''|ANY\s*\([^)]*''admin'')'))
      OR COALESCE(pol.qual, '') ~* '\ybucket_id\s*(<>|!=|NOT\s+IN|I?LIKE|~|!~|IS\s+NOT\s+NULL|IS\s+DISTINCT\s+FROM)'
      OR COALESCE(pol.with_check, '') ~* '\ybucket_id\s*(<>|!=|NOT\s+IN|I?LIKE|~|!~|IS\s+NOT\s+NULL|IS\s+DISTINCT\s+FROM)'
      OR (pol.cmd IN ('SELECT','DELETE','UPDATE','ALL') AND COALESCE(pol.qual, '') !~* '\ybucket_id\y')
      OR (pol.cmd = 'INSERT' AND COALESCE(pol.with_check, '') !~* '\ybucket_id\y')
      OR (pol.cmd IN ('UPDATE','ALL') AND pol.with_check IS NOT NULL AND COALESCE(pol.with_check, '') !~* '\ybucket_id\y')
    ) THEN 'FAIL: NON-ADMIN AUTHENTICATED KYC EXPOSURE RISK'
    ELSE 'UNCERTAIN: SCOPE UNPROVABLE STATICALLY (MANUAL REVIEW REQUIRED)'
  END AS kyc_exposure_classification
FROM pg_policies pol
WHERE pol.schemaname = 'storage' AND pol.tablename = 'objects'
ORDER BY kyc_exposure_classification, pol.policyname;

-- ============================================================================
-- CHECK 5: SHIPPING LOSS-PREVENTION DEFAULTS (CRASH-PROOF DYNAMIC CHECK)
--          Pre-checks table, SELECT+BYPASSRLS, columns AND exact data types.
-- ============================================================================
WITH caller_privs AS (
  SELECT COALESCE(r.rolsuper, false) OR COALESCE(r.rolbypassrls, false) AS can_bypass_rls
  FROM pg_roles r WHERE r.rolname = current_user
),
expected_ship_cols(col_name, expected_kind) AS (
  VALUES
    ('id','string'),('pickup_pincode','string'),('cod_enabled','boolean'),
    ('free_shipping_enabled','boolean'),('courier_fallback_to_rate_table','boolean'),
    ('use_verified_courier_api','boolean'),('courier_provider','string')
),
ship_meta AS MATERIALIZED (
  SELECT
    (c.oid IS NOT NULL) AS table_exists,
    CASE WHEN c.oid IS NULL THEN false ELSE (
      has_schema_privilege(current_user, c.relnamespace, 'USAGE')
      AND has_table_privilege(current_user, c.oid, 'SELECT')
      AND (NOT c.relrowsecurity OR cp.can_bypass_rls OR (current_user = pg_get_userbyid(c.relowner) AND NOT c.relforcerowsecurity))
    ) END AS can_read_unfiltered,
    COALESCE((
      SELECT array_agg(esc.col_name ORDER BY esc.col_name) FROM expected_ship_cols esc
      WHERE NOT EXISTS (SELECT 1 FROM pg_attribute att WHERE att.attrelid = c.oid AND att.attname = esc.col_name AND att.attnum > 0 AND NOT att.attisdropped)
    ), ARRAY[]::text[]) AS missing_columns,
    COALESCE((
      SELECT array_agg(esc.col_name || ' (' || format_type(att.atttypid, att.atttypmod) || ', expected ' || esc.expected_kind || ')' ORDER BY esc.col_name)
      FROM expected_ship_cols esc
      JOIN pg_attribute att ON att.attrelid = c.oid AND att.attname = esc.col_name AND att.attnum > 0 AND NOT att.attisdropped
      JOIN pg_type ty ON ty.oid = att.atttypid
      WHERE (esc.expected_kind = 'boolean' AND att.atttypid <> 'boolean'::regtype)
         OR (esc.expected_kind = 'string'  AND ty.typcategory <> 'S')
    ), ARRAY[]::text[]) AS wrong_type_columns
  FROM caller_privs cp
  LEFT JOIN pg_class c
    ON c.relname = 'sf_shipping_settings'
   AND c.relnamespace = (SELECT oid FROM pg_namespace WHERE nspname = 'public')
   AND c.relkind IN ('r', 'p')
),
ship_probe AS (
  SELECT sm.*,
    CASE WHEN sm.table_exists AND sm.can_read_unfiltered
      AND COALESCE(array_length(sm.missing_columns, 1), 0) = 0
      AND COALESCE(array_length(sm.wrong_type_columns, 1), 0) = 0 THEN
      query_to_xml('SELECT id, COALESCE(pickup_pincode,'''') AS pickup_pincode, COALESCE(cod_enabled::text,''NULL'') AS cod_enabled, COALESCE(free_shipping_enabled::text,''NULL'') AS free_shipping_enabled, COALESCE(courier_fallback_to_rate_table::text,''NULL'') AS courier_fallback_to_rate_table, COALESCE(use_verified_courier_api::text,''NULL'') AS use_verified_courier_api, COALESCE(courier_provider,''NULL'') AS courier_provider FROM public.sf_shipping_settings WHERE id = ''default'' LIMIT 1', false, true, '')
    ELSE NULL END AS row_xml
  FROM ship_meta sm
),
ship_vals AS (
  SELECT table_exists, can_read_unfiltered, missing_columns, wrong_type_columns,
    (xpath('/row/id/text()', row_xml))[1]::text AS row_id,
    (xpath('/row/pickup_pincode/text()', row_xml))[1]::text AS pickup_pincode,
    (xpath('/row/cod_enabled/text()', row_xml))[1]::text AS cod_enabled,
    (xpath('/row/free_shipping_enabled/text()', row_xml))[1]::text AS free_shipping_enabled,
    (xpath('/row/courier_fallback_to_rate_table/text()', row_xml))[1]::text AS courier_fallback_to_rate_table,
    (xpath('/row/use_verified_courier_api/text()', row_xml))[1]::text AS use_verified_courier_api,
    (xpath('/row/courier_provider/text()', row_xml))[1]::text AS courier_provider
  FROM ship_probe
)
SELECT check_item, expected_value, actual_value, status FROM (
  SELECT 1 AS ord, 'sf_shipping_settings schema & default row' AS check_item, 'id = default (7 columns with valid types)' AS expected_value,
    CASE WHEN NOT table_exists THEN 'Table missing'
         WHEN COALESCE(array_length(missing_columns, 1), 0) > 0 THEN 'Missing columns: ' || array_to_string(missing_columns, ', ')
         WHEN COALESCE(array_length(wrong_type_columns, 1), 0) > 0 THEN 'Wrong column types: ' || array_to_string(wrong_type_columns, ', ')
         WHEN NOT can_read_unfiltered THEN 'Caller lacks SELECT or BYPASSRLS on public.sf_shipping_settings'
         WHEN row_id IS NULL THEN 'No default row found'
         ELSE 'id=' || row_id || ', pickup=' || COALESCE(pickup_pincode, 'NULL') END AS actual_value,
    CASE WHEN NOT table_exists THEN 'NOT INSTALLED'
         WHEN COALESCE(array_length(missing_columns, 1), 0) > 0 OR COALESCE(array_length(wrong_type_columns, 1), 0) > 0 THEN 'FAIL'
         WHEN NOT can_read_unfiltered THEN 'INSUFFICIENT PRIVILEGES'
         WHEN row_id IS NULL THEN 'FAIL'
         ELSE 'PASS' END AS status FROM ship_vals
  UNION ALL
  SELECT 2, 'COD Disabled (Loss-Prevention)', 'false',
    CASE WHEN NOT table_exists THEN 'NOT INSTALLED'
         WHEN COALESCE(array_length(missing_columns, 1), 0) > 0 OR COALESCE(array_length(wrong_type_columns, 1), 0) > 0 THEN 'SCHEMA ERROR'
         WHEN NOT can_read_unfiltered THEN 'INSUFFICIENT PRIVILEGES'
         ELSE COALESCE(cod_enabled, 'NO DEFAULT ROW') END,
    CASE WHEN NOT table_exists THEN 'NOT INSTALLED'
         WHEN COALESCE(array_length(missing_columns, 1), 0) > 0 OR COALESCE(array_length(wrong_type_columns, 1), 0) > 0 THEN 'FAIL'
         WHEN NOT can_read_unfiltered THEN 'INSUFFICIENT PRIVILEGES'
         WHEN row_id IS NULL THEN 'FAIL'
         WHEN cod_enabled = 'false' THEN 'PASS' ELSE 'FAIL' END FROM ship_vals
  UNION ALL
  SELECT 3, 'Free Shipping Disabled (Loss-Prevention)', 'false',
    CASE WHEN NOT table_exists THEN 'NOT INSTALLED'
         WHEN COALESCE(array_length(missing_columns, 1), 0) > 0 OR COALESCE(array_length(wrong_type_columns, 1), 0) > 0 THEN 'SCHEMA ERROR'
         WHEN NOT can_read_unfiltered THEN 'INSUFFICIENT PRIVILEGES'
         ELSE COALESCE(free_shipping_enabled, 'NO DEFAULT ROW') END,
    CASE WHEN NOT table_exists THEN 'NOT INSTALLED'
         WHEN COALESCE(array_length(missing_columns, 1), 0) > 0 OR COALESCE(array_length(wrong_type_columns, 1), 0) > 0 THEN 'FAIL'
         WHEN NOT can_read_unfiltered THEN 'INSUFFICIENT PRIVILEGES'
         WHEN row_id IS NULL THEN 'FAIL'
         WHEN free_shipping_enabled = 'false' THEN 'PASS' ELSE 'FAIL' END FROM ship_vals
  UNION ALL
  SELECT 4, 'Courier Fallback to Rate Table Disabled', 'false',
    CASE WHEN NOT table_exists THEN 'NOT INSTALLED'
         WHEN COALESCE(array_length(missing_columns, 1), 0) > 0 OR COALESCE(array_length(wrong_type_columns, 1), 0) > 0 THEN 'SCHEMA ERROR'
         WHEN NOT can_read_unfiltered THEN 'INSUFFICIENT PRIVILEGES'
         ELSE COALESCE(courier_fallback_to_rate_table, 'NO DEFAULT ROW') END,
    CASE WHEN NOT table_exists THEN 'NOT INSTALLED'
         WHEN COALESCE(array_length(missing_columns, 1), 0) > 0 OR COALESCE(array_length(wrong_type_columns, 1), 0) > 0 THEN 'FAIL'
         WHEN NOT can_read_unfiltered THEN 'INSUFFICIENT PRIVILEGES'
         WHEN row_id IS NULL THEN 'FAIL'
         WHEN courier_fallback_to_rate_table = 'false' THEN 'PASS' ELSE 'FAIL' END FROM ship_vals
  UNION ALL
  SELECT 5, 'Verified Courier API Required', 'true (shiprocket)',
    CASE WHEN NOT table_exists THEN 'NOT INSTALLED'
         WHEN COALESCE(array_length(missing_columns, 1), 0) > 0 OR COALESCE(array_length(wrong_type_columns, 1), 0) > 0 THEN 'SCHEMA ERROR'
         WHEN NOT can_read_unfiltered THEN 'INSUFFICIENT PRIVILEGES'
         WHEN row_id IS NULL THEN 'NO DEFAULT ROW'
         ELSE COALESCE(use_verified_courier_api, 'NULL') || ' (' || COALESCE(courier_provider, 'NULL') || ')' END,
    CASE WHEN NOT table_exists THEN 'NOT INSTALLED'
         WHEN COALESCE(array_length(missing_columns, 1), 0) > 0 OR COALESCE(array_length(wrong_type_columns, 1), 0) > 0 THEN 'FAIL'
         WHEN NOT can_read_unfiltered THEN 'INSUFFICIENT PRIVILEGES'
         WHEN row_id IS NULL THEN 'FAIL'
         WHEN use_verified_courier_api = 'true' AND courier_provider = 'shiprocket' THEN 'PASS' ELSE 'FAIL' END FROM ship_vals
) s ORDER BY ord;

-- ============================================================================
-- CHECK 6: CRITICAL RECONCILED & ADDITIVE COLUMNS (42 COLUMNS)
-- ============================================================================
WITH expected_columns(table_name, column_name) AS (
  VALUES
    ('categories','launch_status'),('categories','commission_rate_pct'),('categories','is_heritage_category'),('categories','sf_translations'),
    ('orders','shipping_amount'),('orders','total_weight_grams'),('orders','commission_snapshot'),('orders','reward_discount_amount'),('orders','delivered_at'),
    ('products','owner_id'),('products','seller_id'),('products','sku'),('products','import_batch_id'),('products','approval_status'),('products','pricing_model'),
    ('sf_coupons','campaign_type'),('sf_coupons','funding_source'),('sf_coupons','min_eligible_weight_grams'),
    ('sf_product_reviews','photo_url'),('sf_product_reviews','is_verified_purchase'),('sf_product_reviews','helpful_count'),
    ('sf_profiles','preferred_language'),('sf_profiles','phone'),('sf_profiles','avatar_url'),
    ('sf_offers','banner_message'),('sf_offers','cta_href'),('sf_offers','stackable_with_coupons'),('sf_offers','show_homepage_banner'),
    ('sf_offers','badge_text'),('sf_offers','placement'),('sf_offers','offer_type'),('sf_offers','coupon_code'),('sf_offers','cta_url'),('sf_offers','ends_at'),
    ('sf_user_notifications','idempotency_key'),('sf_user_notifications','event_type'),('sf_user_notifications','category'),
    ('sf_user_notifications','action_url'),('sf_user_notifications','read_at'),
    ('sf_halwa_book_store','book_key'),('sf_halwa_book_store','draft_json'),('sf_halwa_book_store','published_json')
)
SELECT
  ec.table_name, ec.column_name, (c.oid IS NOT NULL) AS table_exists, (att.attname IS NOT NULL) AS column_exists,
  COALESCE(format_type(att.atttypid, att.atttypmod), 'MISSING') AS data_type,
  CASE WHEN att.attname IS NULL THEN 'N/A' WHEN att.attnotnull THEN 'NO' ELSE 'YES' END AS is_nullable,
  COALESCE(pg_get_expr(ad.adbin, ad.adrelid), '') AS column_default,
  CASE WHEN c.oid IS NULL THEN 'NOT INSTALLED' WHEN att.attname IS NULL THEN 'FAIL (MISSING COLUMN)' ELSE 'PASS' END AS status
FROM expected_columns ec
LEFT JOIN pg_class c
  ON c.relname = ec.table_name
 AND c.relnamespace = (SELECT oid FROM pg_namespace WHERE nspname = 'public')
 AND c.relkind IN ('r', 'p')
LEFT JOIN pg_attribute att ON att.attrelid = c.oid AND att.attname = ec.column_name AND att.attnum > 0 AND NOT att.attisdropped
LEFT JOIN pg_attrdef ad ON ad.adrelid = att.attrelid AND ad.adnum = att.attnum
ORDER BY CASE WHEN c.oid IS NULL THEN 1 WHEN att.attname IS NULL THEN 2 ELSE 3 END, ec.table_name, ec.column_name;

-- ============================================================================
-- CHECK 7: SEED COUNTS VS EXPECTED MINIMUMS (8 TABLES — PRIVILEGE & RLS SAFE)
-- ============================================================================
WITH caller_privs AS (
  SELECT COALESCE(r.rolsuper, false) OR COALESCE(r.rolbypassrls, false) AS can_bypass_rls
  FROM pg_roles r WHERE r.rolname = current_user
),
expected_seeds(table_name, expected_min_rows, seed_description) AS (
  VALUES
    ('sf_feature_controls',            46, 'All 46 Admin Control Center feature switches'),
    ('sf_shipping_zones',               5, '5 India shipping zones (local, ap_ts, metro, remote, national)'),
    ('sf_shipping_rate_slabs',         25, '25 shipping rate slabs (5 zones x 5 weight tiers)'),
    ('sf_shipping_settings',            1, 'Default shipping & loss-prevention configuration row'),
    ('sf_commission_settings',          1, 'Default marketplace commission configuration row'),
    ('sf_referral_settings',            1, 'Default referral & store credit wallet settings row'),
    ('sf_store_settings',               1, 'Default store & GST/invoice business profile row'),
    ('sf_marketplace_policy_controls',  4, '4 marketplace pricing & approval policy controls')
),
seed_meta AS MATERIALIZED (
  SELECT
    es.table_name, es.expected_min_rows, es.seed_description, (c.oid IS NOT NULL) AS table_exists,
    CASE WHEN c.oid IS NULL THEN false ELSE (
      has_schema_privilege(current_user, c.relnamespace, 'USAGE')
      AND has_table_privilege(current_user, c.oid, 'SELECT')
      AND (NOT c.relrowsecurity OR cp.can_bypass_rls OR (current_user = pg_get_userbyid(c.relowner) AND NOT c.relforcerowsecurity))
    ) END AS can_read_unfiltered
  FROM expected_seeds es CROSS JOIN caller_privs cp
  LEFT JOIN pg_class c
    ON c.relname = es.table_name
   AND c.relnamespace = (SELECT oid FROM pg_namespace WHERE nspname = 'public')
   AND c.relkind IN ('r', 'p')
),
seed_counts AS (
  SELECT sm.*,
    CASE WHEN sm.table_exists AND sm.can_read_unfiltered THEN
      (xpath('/row/cnt/text()', query_to_xml(format('SELECT COUNT(*)::bigint AS cnt FROM public.%I', sm.table_name), false, true, '')))[1]::text::bigint
    ELSE NULL END AS actual_row_count
  FROM seed_meta sm
)
SELECT
  table_name, seed_description, table_exists, can_read_unfiltered, expected_min_rows, actual_row_count,
  CASE WHEN NOT table_exists THEN 'NOT INSTALLED' WHEN NOT can_read_unfiltered THEN 'INSUFFICIENT PRIVILEGES'
       WHEN actual_row_count IS NULL OR actual_row_count < expected_min_rows THEN 'FAIL' ELSE 'PASS' END AS status
FROM seed_counts
ORDER BY CASE WHEN NOT table_exists THEN 1 WHEN NOT can_read_unfiltered THEN 2 WHEN actual_row_count IS NULL OR actual_row_count < expected_min_rows THEN 3 ELSE 4 END, table_name;

-- ============================================================================
-- CHECK 8: FINAL EXECUTIVE MIGRATION SUMMARY (10-CATEGORY ROLLUP)
--          * Partial migration (1–61 tables installed) ALWAYS returns FAIL.
--          * Clean pre-migration database (0 tables installed) -> NOT INSTALLED.
--          * Missing service_role / anon / authenticated roles -> FAIL.
--          * INSUFFICIENT PRIVILEGES can NEVER produce PASS.
--          * Uncertain storage policies can NEVER produce PASS.
-- ============================================================================
WITH caller_privs AS (
  SELECT COALESCE(r.rolsuper, false) OR COALESCE(r.rolbypassrls, false) AS can_bypass_rls
  FROM pg_roles r WHERE r.rolname = current_user
),
expected_tables(table_name, access_model, expected_policies) AS (
  VALUES
    ('addresses','preexisting_private',ARRAY[]::text[]),
    ('categories','public_read_filtered',ARRAY['categories_public_read_published','categories_admin_insert','categories_admin_update']),
    ('orders','preexisting_private',ARRAY[]::text[]),
    ('products','public_read_filtered',ARRAY[]::text[]),
    ('profiles','preexisting_private',ARRAY[]::text[]),
    ('sf_audit_events','service_role_only',ARRAY[]::text[]),
    ('sf_category_seller_access','explicit_rls',ARRAY['sf_category_access_select_own_or_admin','sf_category_access_admin_write']),
    ('sf_coupons','service_role_only',ARRAY[]::text[]),
    ('sf_product_events','service_role_only',ARRAY[]::text[]),
    ('sf_product_managers','preexisting_private',ARRAY[]::text[]),
    ('sf_product_reviews','public_read_filtered',ARRAY[]::text[]),
    ('sf_profiles','preexisting_private',ARRAY[]::text[]),
    ('sf_shipping_settings','explicit_rls',ARRAY['sf_shipping_settings_admin_write']),
    ('sf_shipping_zones','explicit_rls',ARRAY['sf_shipping_zones_admin_write']),
    ('sf_shipping_rate_slabs','explicit_rls',ARRAY['sf_shipping_slabs_admin_write']),
    ('sf_customer_addresses','explicit_rls',ARRAY['sf_customer_addresses_own_all']),
    ('sf_razorpay_webhook_events','service_role_only',ARRAY[]::text[]),
    ('sf_payment_intents','service_role_only',ARRAY[]::text[]),
    ('sf_coupon_redemptions','service_role_only',ARRAY[]::text[]),
    ('sf_coupon_events','service_role_only',ARRAY[]::text[]),
    ('sf_offers','service_role_only',ARRAY[]::text[]),
    ('sf_refunds','service_role_only',ARRAY[]::text[]),
    ('sf_shipments','service_role_only',ARRAY[]::text[]),
    ('sf_order_events','service_role_only',ARRAY[]::text[]),
    ('sf_notification_events','service_role_only',ARRAY[]::text[]),
    ('sf_store_settings','service_role_only',ARRAY[]::text[]),
    ('sf_homepage_sections','public_read_filtered',ARRAY['Public can read homepage sections']),
    ('sf_video_reviews','public_read_filtered',ARRAY['Public can read approved published video reviews']),
    ('sf_review_helpful_votes','service_role_only',ARRAY[]::text[]),
    ('sf_newsletter_subscribers','service_role_only',ARRAY[]::text[]),
    ('sf_feature_controls','explicit_rls',ARRAY['sf_feature_controls_admin_all']),
    ('sf_partners','explicit_rls',ARRAY['sf_partners_admin_all','sf_partners_self_read']),
    ('sf_commission_settings','explicit_rls',ARRAY['sf_commission_settings_admin_all']),
    ('sf_partner_settlements','explicit_rls',ARRAY['sf_partner_settlements_admin_all','sf_partner_settlements_self_read']),
    ('sf_seller_suborders','explicit_rls',ARRAY['sf_seller_suborders_admin_all','sf_seller_suborders_partner_select_own','sf_seller_suborders_customer_select_own']),
    ('sf_inventory_history','explicit_rls',ARRAY['sf_inventory_history_admin_all','sf_inventory_history_owner_select']),
    ('sf_settlement_suborder_links','service_role_only',ARRAY[]::text[]),
    ('sf_commission_history','service_role_only',ARRAY[]::text[]),
    ('sf_marketplace_policy_controls','service_role_only',ARRAY[]::text[]),
    ('sf_seller_price_submissions','explicit_rls',ARRAY['sf_seller_price_submissions_seller_select_own']),
    ('sf_price_revision_history','service_role_only',ARRAY[]::text[]),
    ('sf_partner_order_alerts','explicit_rls',ARRAY['sf_partner_order_alerts_partner_select_own']),
    ('sf_push_subscriptions','service_role_only',ARRAY[]::text[]),
    ('sf_partner_documents','explicit_rls',ARRAY['sf_partner_documents_partner_read_own','sf_partner_documents_admin_all']),
    ('sf_partner_activity_logs','explicit_rls',ARRAY['sf_partner_activity_logs_admin_select']),
    ('sf_admin_notifications','explicit_rls',ARRAY['sf_admin_notifications_admin_all']),
    ('sf_partner_notifications','explicit_rls',ARRAY['sf_partner_notifications_owner_read','sf_partner_notifications_owner_update','sf_partner_notifications_admin_all']),
    ('sf_referral_settings','explicit_rls',ARRAY['sf_referral_settings_admin_all']),
    ('sf_referral_accounts','explicit_rls',ARRAY['sf_referral_accounts_owner_select','sf_referral_accounts_admin_all']),
    ('sf_referrals','explicit_rls',ARRAY['sf_referrals_participant_select','sf_referrals_admin_all']),
    ('sf_reward_ledger','explicit_rls',ARRAY['sf_reward_ledger_owner_select','sf_reward_ledger_admin_all']),
    ('sf_reward_reservations','explicit_rls',ARRAY['sf_reward_reservations_owner_select','sf_reward_reservations_admin_all']),
    ('sf_user_notifications','explicit_rls',ARRAY['sf_user_notifications_admin_all','sf_user_notifications_owner_select','sf_user_notifications_owner_update']),
    ('sf_customer_wishlist','explicit_rls',ARRAY['sf_wishlist_owner_all']),
    ('sf_customer_preferences','explicit_rls',ARRAY['sf_preferences_owner_all']),
    ('sf_customer_gift_profiles','explicit_rls',ARRAY['sf_gift_profiles_owner_all']),
    ('sf_support_tickets','explicit_rls',ARRAY['sf_support_tickets_owner_select','sf_support_tickets_owner_insert','sf_support_tickets_owner_update','sf_support_tickets_admin_all']),
    ('sf_support_ticket_messages','explicit_rls',ARRAY['sf_support_messages_owner_select','sf_support_messages_owner_insert','sf_support_messages_admin_all']),
    ('sf_partner_bank_accounts','explicit_rls',ARRAY['sf_partner_bank_accounts_admin_all','sf_partner_bank_accounts_owner_select']),
    ('sf_product_import_batches','explicit_rls',ARRAY['sf_product_import_batches_admin_all']),
    ('sf_product_history','explicit_rls',ARRAY['sf_product_history_admin_all','sf_product_history_seller_select_own']),
    ('sf_halwa_book_store','explicit_rls',ARRAY['halwa_book_admin_all'])
),
expected_columns(table_name, column_name) AS (
  VALUES
    ('categories','launch_status'),('categories','commission_rate_pct'),('categories','is_heritage_category'),('categories','sf_translations'),
    ('orders','shipping_amount'),('orders','total_weight_grams'),('orders','commission_snapshot'),('orders','reward_discount_amount'),('orders','delivered_at'),
    ('products','owner_id'),('products','seller_id'),('products','sku'),('products','import_batch_id'),('products','approval_status'),('products','pricing_model'),
    ('sf_coupons','campaign_type'),('sf_coupons','funding_source'),('sf_coupons','min_eligible_weight_grams'),
    ('sf_product_reviews','photo_url'),('sf_product_reviews','is_verified_purchase'),('sf_product_reviews','helpful_count'),
    ('sf_profiles','preferred_language'),('sf_profiles','phone'),('sf_profiles','avatar_url'),
    ('sf_offers','banner_message'),('sf_offers','cta_href'),('sf_offers','stackable_with_coupons'),('sf_offers','show_homepage_banner'),
    ('sf_offers','badge_text'),('sf_offers','placement'),('sf_offers','offer_type'),('sf_offers','coupon_code'),('sf_offers','cta_url'),('sf_offers','ends_at'),
    ('sf_user_notifications','idempotency_key'),('sf_user_notifications','event_type'),('sf_user_notifications','category'),
    ('sf_user_notifications','action_url'),('sf_user_notifications','read_at'),
    ('sf_halwa_book_store','book_key'),('sf_halwa_book_store','draft_json'),('sf_halwa_book_store','published_json')
),
expected_functions(function_name, expected_arg_types, expected_return_type, expected_secdef, expected_kind) AS (
  VALUES
    ('sf_record_paid_order_with_shipping', 'text, text, text, text, text, text, jsonb, numeric, text, text, text, uuid, numeric, numeric, text, numeric, integer, integer, integer, text, text, text, jsonb', 'jsonb', true, 'rpc_service_role_only'),
    ('sf_cancel_order_and_restore_stock',  'text, uuid, text', 'jsonb', true, 'rpc_service_role_only'),
    ('sf_reserve_reward_balance',          'uuid, text, bigint, integer', 'jsonb', true, 'rpc_service_role_only'),
    ('sf_confirm_reward_reservation',      'text, text', 'jsonb', true, 'rpc_service_role_only'),
    ('sf_release_reward_reservation',      'text, text', 'jsonb', true, 'rpc_service_role_only'),
    ('sf_block_audit_ledger_mutation',     '', 'trigger', false, 'trigger_guard'),
    ('sf_block_reward_ledger_mutation',    '', 'trigger', false, 'trigger_guard'),
    ('sf_guard_user_notification_update',  '', 'trigger', false, 'trigger_guard'),
    ('sf_guard_partner_notification_update','', 'trigger', false, 'trigger_guard')
),
expected_triggers(table_name, trigger_name, expected_function, trigger_role, must_block_update, must_block_delete) AS (
  VALUES
    ('sf_product_history',       'trg_sf_product_history_immutable',                     'sf_block_audit_ledger_mutation',       'immutable_ledger', true, true),
    ('sf_partner_activity_logs', 'trg_sf_partner_activity_logs_immutable',               'sf_block_audit_ledger_mutation',       'immutable_ledger', true, true),
    ('sf_reward_ledger',         'trg_sf_reward_ledger_immutable',                       'sf_block_reward_ledger_mutation',      'immutable_ledger', true, true),
    ('sf_user_notifications',    'trg_sf_user_notifications_protect_immutable_fields',   'sf_guard_user_notification_update',    'field_guard',      true, false),
    ('sf_partner_notifications', 'trg_sf_partner_notifications_protect_immutable_fields','sf_guard_partner_notification_update', 'field_guard',      true, false)
),
notif_specs(table_name, expected_mutable_cols, expected_immutable_cols, legacy_forbidden_policy) AS (
  VALUES
    (
      'sf_user_notifications',
      ARRAY['is_read','read_at']::text[],
      ARRAY['id','user_id','idempotency_key','category','event_type','title','message','action_url','metadata','created_at']::text[],
      'sf_user_notifications_owner_all'
    ),
    (
      'sf_partner_notifications',
      ARRAY['is_read','read_at']::text[],
      ARRAY['id','partner_user_id','category','title','message','action_url','metadata','created_at']::text[],
      'sf_partner_notifications_owner_all'
    )
),
expected_seeds(table_name, min_rows) AS (
  VALUES
    ('sf_feature_controls',46),('sf_shipping_zones',5),('sf_shipping_rate_slabs',25),('sf_shipping_settings',1),
    ('sf_commission_settings',1),('sf_referral_settings',1),('sf_store_settings',1),('sf_marketplace_policy_controls',4)
),
role_oids AS (
  SELECT
    (SELECT oid FROM pg_roles WHERE rolname = 'anon') AS anon_oid,
    (SELECT oid FROM pg_roles WHERE rolname = 'authenticated') AS auth_oid,
    (SELECT oid FROM pg_roles WHERE rolname = 'service_role') AS svc_oid
),
t_stats AS (
  SELECT
    BOOL_AND(ro.anon_oid IS NOT NULL) AS anon_role_exists,
    BOOL_AND(ro.svc_oid IS NOT NULL) AS service_role_exists,
    COUNT(*) AS total_expected,
    COUNT(*) FILTER (WHERE c.oid IS NOT NULL) AS installed_count,
    COUNT(*) FILTER (WHERE c.oid IS NULL) AS missing_count,
    COUNT(*) FILTER (WHERE c.oid IS NOT NULL AND c.relrowsecurity) AS rls_enabled_count,
    COUNT(*) FILTER (WHERE c.oid IS NOT NULL AND EXISTS (
      SELECT 1 FROM unnest(et.expected_policies) AS ep
      WHERE NOT EXISTS (SELECT 1 FROM pg_policies pol WHERE pol.schemaname = 'public' AND pol.tablename = et.table_name AND pol.policyname = ep)
    )) AS tables_missing_expected_policies,
    COUNT(*) FILTER (WHERE c.oid IS NOT NULL AND (
      EXISTS (
        SELECT 1 FROM aclexplode(COALESCE(c.relacl, acldefault('r', c.relowner))) AS a LEFT JOIN pg_roles r ON r.oid = a.grantee
        WHERE (a.grantee = 0 OR COALESCE(pg_has_role(ro.anon_oid, r.oid, 'USAGE'), false))
          AND (a.privilege_type IN ('INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER')
               OR (et.access_model <> 'public_read_filtered' AND a.privilege_type = 'SELECT'))
      )
      OR EXISTS (
        SELECT 1 FROM pg_attribute att CROSS JOIN LATERAL aclexplode(att.attacl) AS a LEFT JOIN pg_roles r ON r.oid = a.grantee
        WHERE att.attrelid = c.oid AND att.attnum > 0 AND NOT att.attisdropped AND att.attacl IS NOT NULL
          AND (a.grantee = 0 OR COALESCE(pg_has_role(ro.anon_oid, r.oid, 'USAGE'), false))
          AND (a.privilege_type IN ('INSERT','UPDATE','REFERENCES')
               OR (et.access_model <> 'public_read_filtered' AND a.privilege_type = 'SELECT'))
      )
      OR EXISTS (
        SELECT 1 FROM pg_policies pol WHERE pol.schemaname = 'public' AND pol.tablename = et.table_name
          AND ('anon' = ANY(pol.roles) OR 'public' = ANY(pol.roles))
          AND (et.access_model <> 'public_read_filtered' OR pol.cmd <> 'SELECT')
      )
    )) AS unexpected_public_tables,
    COUNT(*) FILTER (WHERE c.oid IS NOT NULL AND et.access_model = 'service_role_only' AND (ro.svc_oid IS NULL OR NOT has_table_privilege(ro.svc_oid, c.oid, 'SELECT'))) AS missing_svc_only_tables,
    COUNT(*) FILTER (WHERE c.oid IS NOT NULL AND et.access_model <> 'service_role_only' AND (ro.svc_oid IS NULL OR NOT has_table_privilege(ro.svc_oid, c.oid, 'SELECT'))) AS missing_svc_other_tables
  FROM expected_tables et CROSS JOIN role_oids ro
  LEFT JOIN pg_class c
    ON c.relname = et.table_name
   AND c.relnamespace = (SELECT oid FROM pg_namespace WHERE nspname = 'public')
   AND c.relkind IN ('r', 'p')
),
c_stats AS (
  SELECT
    COUNT(*) AS total_expected,
    COUNT(*) FILTER (WHERE att.attname IS NOT NULL) AS present_count,
    COUNT(*) FILTER (WHERE c.oid IS NULL) AS missing_table_count,
    COUNT(*) FILTER (WHERE c.oid IS NOT NULL AND att.attname IS NULL) AS missing_column_count
  FROM expected_columns ec
  LEFT JOIN pg_class c
    ON c.relname = ec.table_name
   AND c.relnamespace = (SELECT oid FROM pg_namespace WHERE nspname = 'public')
   AND c.relkind IN ('r', 'p')
  LEFT JOIN pg_attribute att ON att.attrelid = c.oid AND att.attname = ec.column_name AND att.attnum > 0 AND NOT att.attisdropped
),
f_stats AS (
  SELECT
    BOOL_AND(ro.anon_oid IS NOT NULL AND ro.auth_oid IS NOT NULL AND ro.svc_oid IS NOT NULL) AS required_supabase_roles_exist,
    BOOL_AND(ro.svc_oid IS NOT NULL) AS service_role_exists,
    COUNT(*) AS total_expected,
    COUNT(*) FILTER (WHERE p.oid IS NOT NULL) AS installed_count,
    COUNT(*) FILTER (WHERE EXISTS (
      SELECT 1 FROM pg_proc p2
      WHERE p2.pronamespace = (SELECT oid FROM pg_namespace WHERE nspname = 'public')
        AND p2.proname = ef.function_name
        AND oidvectortypes(p2.proargtypes) <> ef.expected_arg_types
    )) AS unexpected_overload_fn_count,
    COUNT(*) FILTER (
      WHERE p.oid IS NOT NULL
        AND ro.svc_oid IS NOT NULL
        AND format_type(p.prorettype, NULL) = ef.expected_return_type
        AND p.prosecdef = ef.expected_secdef
        AND NOT EXISTS (
          SELECT 1 FROM pg_proc p2
          WHERE p2.pronamespace = (SELECT oid FROM pg_namespace WHERE nspname = 'public')
            AND p2.proname = ef.function_name
            AND oidvectortypes(p2.proargtypes) <> ef.expected_arg_types
        )
        AND NOT EXISTS (
          SELECT 1 FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) AS a LEFT JOIN pg_roles r ON r.oid = a.grantee
          WHERE a.privilege_type = 'EXECUTE'
            AND (a.grantee = 0
              OR COALESCE(pg_has_role(ro.anon_oid, r.oid, 'USAGE'), false)
              OR COALESCE(pg_has_role(ro.auth_oid, r.oid, 'USAGE'), false))
        )
        AND (ef.expected_kind <> 'rpc_service_role_only' OR EXISTS (
          SELECT 1 FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) AS a LEFT JOIN pg_roles r ON r.oid = a.grantee
          WHERE a.privilege_type = 'EXECUTE' AND COALESCE(pg_has_role(ro.svc_oid, r.oid, 'USAGE'), false)
        ))
        AND EXISTS (SELECT 1 FROM unnest(COALESCE(p.proconfig, ARRAY[]::text[])) cfg WHERE cfg ILIKE 'search_path=%' AND cfg ILIKE '%pg_temp%')
    ) AS hardened_count,
    COUNT(*) FILTER (
      WHERE p.oid IS NOT NULL AND ef.expected_kind = 'trigger_guard' AND ro.svc_oid IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) AS a LEFT JOIN pg_roles r ON r.oid = a.grantee
        WHERE a.privilege_type = 'EXECUTE' AND COALESCE(pg_has_role(ro.svc_oid, r.oid, 'USAGE'), false)
      )
    ) AS trigger_guard_svc_warnings
  FROM expected_functions ef CROSS JOIN role_oids ro
  LEFT JOIN pg_proc p
    ON p.pronamespace = (SELECT oid FROM pg_namespace WHERE nspname = 'public')
   AND p.proname = ef.function_name
   AND oidvectortypes(p.proargtypes) = ef.expected_arg_types
),
tr_stats AS (
  SELECT
    COUNT(*) AS total_expected,
    COUNT(*) FILTER (WHERE c.oid IS NOT NULL) AS tables_installed_count,
    COUNT(*) FILTER (WHERE t.oid IS NOT NULL) AS installed_count,
    COUNT(*) FILTER (
      WHERE et.table_name = 'sf_reward_ledger' AND c.oid IS NOT NULL AND t.oid IS NULL AND EXISTS (
        SELECT 1 FROM pg_trigger t2 WHERE t2.tgrelid = c.oid AND t2.tgname = 'trg_sf_reward_ledger_no_delete' AND NOT t2.tgisinternal
      )
    ) AS legacy_only_reward_count,
    COUNT(*) FILTER (
      WHERE et.table_name = 'sf_reward_ledger' AND c.oid IS NOT NULL AND t.oid IS NOT NULL AND EXISTS (
        SELECT 1 FROM pg_trigger t2 WHERE t2.tgrelid = c.oid AND t2.tgname = 'trg_sf_reward_ledger_no_delete' AND NOT t2.tgisinternal
      )
    ) AS redundant_legacy_reward_count,
    COUNT(*) FILTER (
      WHERE t.oid IS NOT NULL AND t.tgenabled IN ('O', 'A')
        AND (t.tgtype & 1) <> 0 AND (t.tgtype & 2) <> 0 AND (t.tgtype & 4) = 0
        AND (NOT et.must_block_update OR (t.tgtype & 16) <> 0)
        AND (NOT et.must_block_delete OR (t.tgtype & 8) <> 0)
        AND p.proname = et.expected_function AND p.prorettype = 'trigger'::regtype AND NOT p.prosecdef
        AND ((et.trigger_role = 'immutable_ledger'
              AND pg_get_functiondef(p.oid) ILIKE '%RAISE EXCEPTION%'
              AND pg_get_functiondef(p.oid) !~* '\yRETURN\s+(NEW|OLD)\y'
              AND NOT EXISTS (
                SELECT 1 FROM aclexplode(COALESCE(c.relacl, acldefault('r', c.relowner))) AS a LEFT JOIN pg_roles r ON r.oid = a.grantee
                WHERE (a.grantee = 0 OR r.rolname IN ('anon','authenticated','service_role')) AND a.privilege_type IN ('UPDATE','DELETE','TRUNCATE')
              ))
          OR (et.table_name = 'sf_user_notifications'
              AND pg_get_functiondef(p.oid) ILIKE '%RAISE EXCEPTION%'
              AND pg_get_functiondef(p.oid) ILIKE '%user_id%'
              AND pg_get_functiondef(p.oid) ILIKE '%event_type%'
              AND pg_get_functiondef(p.oid) ILIKE '%action_url%'
              AND pg_get_functiondef(p.oid) ILIKE '%idempotency_key%')
          OR (et.table_name = 'sf_partner_notifications'
              AND pg_get_functiondef(p.oid) ILIKE '%RAISE EXCEPTION%'
              AND pg_get_functiondef(p.oid) ILIKE '%partner_user_id%'
              AND pg_get_functiondef(p.oid) ILIKE '%action_url%'
              AND pg_get_functiondef(p.oid) ILIKE '%title%'))
    ) AS verified_count
  FROM expected_triggers et
  LEFT JOIN pg_class c
    ON c.relname = et.table_name
   AND c.relnamespace = (SELECT oid FROM pg_namespace WHERE nspname = 'public')
   AND c.relkind IN ('r', 'p')
  LEFT JOIN pg_trigger t ON t.tgrelid = c.oid AND t.tgname = et.trigger_name AND NOT t.tgisinternal
  LEFT JOIN pg_proc p ON p.oid = t.tgfoid
),
notif_col_stats AS (
  SELECT
    BOOL_AND(ro.anon_oid IS NOT NULL AND ro.auth_oid IS NOT NULL) AS required_roles_exist,
    BOOL_AND(ro.auth_oid IS NOT NULL) AS authenticated_role_exists,
    COUNT(*) AS total_expected,
    COUNT(*) FILTER (WHERE c.oid IS NOT NULL) AS installed_count,
    COUNT(*) FILTER (
      WHERE c.oid IS NOT NULL AND ro.anon_oid IS NOT NULL AND ro.auth_oid IS NOT NULL
        AND NOT EXISTS (
          SELECT 1 FROM unnest(ns.expected_mutable_cols) AS mc
          WHERE NOT EXISTS (SELECT 1 FROM pg_attribute att WHERE att.attrelid = c.oid AND att.attname = mc AND att.attnum > 0 AND NOT att.attisdropped)
        )
        AND NOT EXISTS (
          SELECT 1 FROM pg_attribute att
          WHERE att.attrelid = c.oid AND att.attnum > 0 AND NOT att.attisdropped
            AND ((att.attname = 'is_read' AND att.atttypid <> 'boolean'::regtype)
              OR (att.attname = 'read_at' AND att.atttypid <> 'timestamptz'::regtype))
        )
        AND NOT EXISTS (
          SELECT 1 FROM unnest(ns.expected_immutable_cols) AS ic
          WHERE NOT EXISTS (SELECT 1 FROM pg_attribute att WHERE att.attrelid = c.oid AND att.attname = ic AND att.attnum > 0 AND NOT att.attisdropped)
        )
        AND NOT EXISTS (
          SELECT 1 FROM aclexplode(COALESCE(c.relacl, acldefault('r', c.relowner))) AS a LEFT JOIN pg_roles r ON r.oid = a.grantee
          WHERE a.privilege_type IN ('INSERT','UPDATE','DELETE','TRUNCATE')
            AND (a.grantee = 0
              OR COALESCE(pg_has_role(ro.anon_oid, r.oid, 'USAGE'), false)
              OR COALESCE(pg_has_role(ro.auth_oid, r.oid, 'USAGE'), false))
        )
        AND NOT EXISTS (
          SELECT 1 FROM pg_attribute att CROSS JOIN LATERAL aclexplode(att.attacl) AS a LEFT JOIN pg_roles r ON r.oid = a.grantee
          WHERE att.attrelid = c.oid AND att.attnum > 0 AND NOT att.attisdropped AND att.attacl IS NOT NULL AND a.privilege_type = 'UPDATE'
            AND (a.grantee = 0
              OR COALESCE(pg_has_role(ro.anon_oid, r.oid, 'USAGE'), false)
              OR (NOT (att.attname::text = ANY(ns.expected_mutable_cols)) AND COALESCE(pg_has_role(ro.auth_oid, r.oid, 'USAGE'), false)))
        )
        AND NOT EXISTS (
          SELECT 1 FROM unnest(ns.expected_mutable_cols) AS mc
          WHERE NOT EXISTS (
            SELECT 1 FROM pg_attribute att CROSS JOIN LATERAL aclexplode(att.attacl) AS a LEFT JOIN pg_roles r ON r.oid = a.grantee
            WHERE att.attrelid = c.oid AND att.attnum > 0 AND NOT att.attisdropped AND att.attname = mc
              AND att.attacl IS NOT NULL AND a.privilege_type = 'UPDATE' AND COALESCE(pg_has_role(ro.auth_oid, r.oid, 'USAGE'), false)
          )
        )
        AND NOT EXISTS (
          SELECT 1 FROM pg_policies pol
          WHERE pol.schemaname = 'public' AND pol.tablename = ns.table_name
            AND (pol.policyname = ns.legacy_forbidden_policy
              OR (pol.cmd = 'ALL'
                  AND ('anon' = ANY(pol.roles) OR 'public' = ANY(pol.roles)
                       OR ('authenticated' = ANY(pol.roles)
                           AND NOT (COALESCE(pol.qual, '') ~* 'role\s*=\s*''admin''' AND COALESCE(pol.qual, '') !~* '\yOR\y')))))
        )
    ) AS locked_count
  FROM notif_specs ns
  CROSS JOIN role_oids ro
  LEFT JOIN pg_class c
    ON c.relname = ns.table_name
   AND c.relnamespace = (SELECT oid FROM pg_namespace WHERE nspname = 'public')
   AND c.relkind IN ('r', 'p')
),
storage_policies_classified AS (
  SELECT
    pol.policyname,
    CASE
      WHEN pol.roles = ARRAY['service_role']::name[] THEN 'SAFE'
      WHEN ('anon' = ANY(pol.roles) OR 'public' = ANY(pol.roles)) AND (
        pol.policyname ILIKE '%sf-partner-kyc-private%'
        OR COALESCE(pol.qual, '') ILIKE '%sf-partner-kyc-private%'
        OR COALESCE(pol.with_check, '') ILIKE '%sf-partner-kyc-private%'
        OR COALESCE(pol.qual, '') ~* '\ybucket_id\s*(<>|!=|NOT\s+IN|I?LIKE|~|!~|IS\s+NOT\s+NULL|IS\s+DISTINCT\s+FROM)'
        OR COALESCE(pol.with_check, '') ~* '\ybucket_id\s*(<>|!=|NOT\s+IN|I?LIKE|~|!~|IS\s+NOT\s+NULL|IS\s+DISTINCT\s+FROM)'
        OR (pol.cmd IN ('SELECT','DELETE','UPDATE','ALL') AND COALESCE(pol.qual, '') !~* '\ybucket_id\y')
        OR (pol.cmd = 'INSERT' AND COALESCE(pol.with_check, '') !~* '\ybucket_id\y')
        OR (pol.cmd IN ('UPDATE','ALL') AND pol.with_check IS NOT NULL AND COALESCE(pol.with_check, '') !~* '\ybucket_id\y')
      ) THEN 'FAIL'
      WHEN pol.roles <@ ARRAY['anon','public','authenticated','service_role']::name[]
        AND pol.policyname NOT ILIKE '%sf-partner-kyc-private%'
        AND COALESCE(pol.qual, '') NOT ILIKE '%sf-partner-kyc-private%'
        AND COALESCE(pol.with_check, '') NOT ILIKE '%sf-partner-kyc-private%'
        AND COALESCE(pol.qual, '') !~* '\y(OR|NOT|CASE|WHEN|SELECT|UNION)\y'
        AND COALESCE(pol.with_check, '') !~* '\y(OR|NOT|CASE|WHEN|SELECT|UNION)\y'
        AND COALESCE(pol.qual, '') !~* '\ybucket_id\s*(<>|!=|NOT\s+IN|I?LIKE|~|!~|IS\s+NOT\s+NULL|IS\s+DISTINCT\s+FROM)'
        AND COALESCE(pol.with_check, '') !~* '\ybucket_id\s*(<>|!=|NOT\s+IN|I?LIKE|~|!~|IS\s+NOT\s+NULL|IS\s+DISTINCT\s+FROM)'
        AND (
          (pol.cmd IN ('SELECT','DELETE')
            AND (COALESCE(pol.qual, '') ~* '\ybucket_id\s*=\s*''[^'']+'''
              OR COALESCE(pol.qual, '') ~* '\ybucket_id\s*=\s*ANY\s*\(\s*ARRAY\s*\[\s*''[^'']+''(::[a-z_ ]+)?(\s*,\s*''[^'']+''(::[a-z_ ]+)?)*\s*\]'))
          OR (pol.cmd = 'INSERT'
            AND (COALESCE(pol.with_check, '') ~* '\ybucket_id\s*=\s*''[^'']+'''
              OR COALESCE(pol.with_check, '') ~* '\ybucket_id\s*=\s*ANY\s*\(\s*ARRAY\s*\[\s*''[^'']+''(::[a-z_ ]+)?(\s*,\s*''[^'']+''(::[a-z_ ]+)?)*\s*\]'))
          OR (pol.cmd IN ('UPDATE','ALL')
            AND (COALESCE(pol.qual, '') ~* '\ybucket_id\s*=\s*''[^'']+'''
              OR COALESCE(pol.qual, '') ~* '\ybucket_id\s*=\s*ANY\s*\(\s*ARRAY\s*\[\s*''[^'']+''(::[a-z_ ]+)?(\s*,\s*''[^'']+''(::[a-z_ ]+)?)*\s*\]')
            AND (pol.with_check IS NULL
              OR COALESCE(pol.with_check, '') ~* '\ybucket_id\s*=\s*''[^'']+'''
              OR COALESCE(pol.with_check, '') ~* '\ybucket_id\s*=\s*ANY\s*\(\s*ARRAY\s*\[\s*''[^'']+''(::[a-z_ ]+)?(\s*,\s*''[^'']+''(::[a-z_ ]+)?)*\s*\]'))
        ) THEN 'SAFE'
      WHEN ('anon' = ANY(pol.roles) OR 'public' = ANY(pol.roles)) THEN 'FAIL'
      WHEN pol.roles = ARRAY['authenticated']::name[]
        AND COALESCE(pol.qual, '') !~* '\y(OR|NOT|CASE|WHEN|UNION)\y'
        AND COALESCE(pol.with_check, '') !~* '\y(OR|NOT|CASE|WHEN|UNION)\y'
        AND (
          (pol.cmd IN ('SELECT','DELETE')
            AND COALESCE(pol.qual, '') ~* '\ybucket_id\s*=\s*''sf-partner-kyc-private'''
            AND COALESCE(pol.qual, '') ~* 'role\s*=\s*(''admin''|ANY\s*\([^)]*''admin'')')
          OR (pol.cmd = 'INSERT'
            AND COALESCE(pol.with_check, '') ~* '\ybucket_id\s*=\s*''sf-partner-kyc-private'''
            AND COALESCE(pol.with_check, '') ~* 'role\s*=\s*(''admin''|ANY\s*\([^)]*''admin'')')
          OR (pol.cmd IN ('UPDATE','ALL')
            AND COALESCE(pol.qual, '') ~* '\ybucket_id\s*=\s*''sf-partner-kyc-private'''
            AND COALESCE(pol.qual, '') ~* 'role\s*=\s*(''admin''|ANY\s*\([^)]*''admin'')'
            AND (pol.with_check IS NULL
              OR (COALESCE(pol.with_check, '') ~* '\ybucket_id\s*=\s*''sf-partner-kyc-private'''
                  AND COALESCE(pol.with_check, '') ~* 'role\s*=\s*(''admin''|ANY\s*\([^)]*''admin'')')))
        ) THEN 'SAFE'
      WHEN 'authenticated' = ANY(pol.roles) AND (
        ((pol.policyname ILIKE '%sf-partner-kyc-private%'
          OR COALESCE(pol.qual, '') ILIKE '%sf-partner-kyc-private%'
          OR COALESCE(pol.with_check, '') ILIKE '%sf-partner-kyc-private%')
         AND NOT (COALESCE(pol.qual, '') ~* 'role\s*=\s*(''admin''|ANY\s*\([^)]*''admin'')'
                  OR COALESCE(pol.with_check, '') ~* 'role\s*=\s*(''admin''|ANY\s*\([^)]*''admin'')'))
        OR COALESCE(pol.qual, '') ~* '\ybucket_id\s*(<>|!=|NOT\s+IN|I?LIKE|~|!~|IS\s+NOT\s+NULL|IS\s+DISTINCT\s+FROM)'
        OR COALESCE(pol.with_check, '') ~* '\ybucket_id\s*(<>|!=|NOT\s+IN|I?LIKE|~|!~|IS\s+NOT\s+NULL|IS\s+DISTINCT\s+FROM)'
        OR (pol.cmd IN ('SELECT','DELETE','UPDATE','ALL') AND COALESCE(pol.qual, '') !~* '\ybucket_id\y')
        OR (pol.cmd = 'INSERT' AND COALESCE(pol.with_check, '') !~* '\ybucket_id\y')
        OR (pol.cmd IN ('UPDATE','ALL') AND pol.with_check IS NOT NULL AND COALESCE(pol.with_check, '') !~* '\ybucket_id\y')
      ) THEN 'FAIL'
      ELSE 'UNCERTAIN'
    END AS tier
  FROM pg_policies pol
  WHERE pol.schemaname = 'storage' AND pol.tablename = 'objects'
),
kyc_meta AS MATERIALIZED (
  SELECT
    (ro.anon_oid IS NOT NULL) AS anon_role_exists,
    (sb.oid IS NOT NULL AND so.oid IS NOT NULL) AS storage_exists,
    COALESCE(so.relrowsecurity, false) AS storage_objects_rls,
    CASE WHEN sb.oid IS NULL THEN false ELSE (
      has_schema_privilege(current_user, sb.relnamespace, 'USAGE')
      AND has_table_privilege(current_user, sb.oid, 'SELECT')
      AND (NOT sb.relrowsecurity OR cp.can_bypass_rls OR (current_user = pg_get_userbyid(sb.relowner) AND NOT sb.relforcerowsecurity))
    ) END AS can_read_buckets,
    CASE WHEN sb.oid IS NULL THEN false ELSE (
      SELECT COUNT(*) = 2 FROM pg_attribute att JOIN pg_type ty ON ty.oid = att.atttypid
      WHERE att.attrelid = sb.oid AND att.attnum > 0 AND NOT att.attisdropped
        AND ((att.attname = 'id' AND ty.typcategory = 'S') OR (att.attname = 'public' AND att.atttypid = 'boolean'::regtype))
    ) END AS buckets_schema_valid,
    (SELECT COUNT(*) FROM storage_policies_classified WHERE tier = 'FAIL') AS failing_policy_count,
    (SELECT COUNT(*) FROM storage_policies_classified WHERE tier = 'UNCERTAIN') AS uncertain_policy_count,
    (so.oid IS NOT NULL AND EXISTS (
      SELECT 1 FROM aclexplode(COALESCE(so.relacl, acldefault('r', so.relowner))) AS a WHERE a.grantee = 0
    )) AS has_public_storage_acl,
    (so.oid IS NOT NULL AND ro.anon_oid IS NOT NULL AND EXISTS (
      SELECT 1 FROM aclexplode(COALESCE(so.relacl, acldefault('r', so.relowner))) AS a LEFT JOIN pg_roles r ON r.oid = a.grantee
      WHERE (a.grantee = 0 OR COALESCE(pg_has_role(ro.anon_oid, r.oid, 'USAGE'), false))
        AND a.privilege_type IN ('TRUNCATE','REFERENCES','TRIGGER')
    )) AS has_anon_storage_ddl_acl,
    (so.oid IS NOT NULL AND ro.anon_oid IS NOT NULL AND EXISTS (
      SELECT 1 FROM aclexplode(COALESCE(so.relacl, acldefault('r', so.relowner))) AS a LEFT JOIN pg_roles r ON r.oid = a.grantee
      WHERE a.grantee <> 0 AND COALESCE(pg_has_role(ro.anon_oid, r.oid, 'USAGE'), false)
        AND a.privilege_type = 'SELECT'
    )) AS has_anon_storage_select_acl,
    (so.oid IS NOT NULL AND ro.anon_oid IS NOT NULL AND EXISTS (
      SELECT 1 FROM aclexplode(COALESCE(so.relacl, acldefault('r', so.relowner))) AS a LEFT JOIN pg_roles r ON r.oid = a.grantee
      WHERE a.grantee <> 0 AND COALESCE(pg_has_role(ro.anon_oid, r.oid, 'USAGE'), false)
        AND a.privilege_type IN ('INSERT','UPDATE','DELETE')
    )) AS has_anon_storage_write_acl
  FROM caller_privs cp
  CROSS JOIN role_oids ro
  LEFT JOIN pg_class sb ON sb.relname = 'buckets' AND sb.relnamespace = (SELECT oid FROM pg_namespace WHERE nspname = 'storage') AND sb.relkind IN ('r', 'p')
  LEFT JOIN pg_class so ON so.relname = 'objects' AND so.relnamespace = (SELECT oid FROM pg_namespace WHERE nspname = 'storage') AND so.relkind IN ('r', 'p')
),
kyc_probe AS (
  SELECT km.*,
    CASE WHEN km.storage_exists AND km.can_read_buckets AND km.buckets_schema_valid THEN
      (xpath('/row/pub/text()', query_to_xml('SELECT COALESCE(public::text,''NULL'') AS pub FROM storage.buckets WHERE id = ''sf-partner-kyc-private'' LIMIT 1', false, true, '')))[1]::text
    ELSE NULL END AS bucket_public_text
  FROM kyc_meta km
),
kyc_stats AS (
  SELECT
    failing_policy_count, uncertain_policy_count, has_public_storage_acl, has_anon_storage_select_acl, has_anon_storage_ddl_acl, has_anon_storage_write_acl,
    CASE
      WHEN NOT kp.storage_exists THEN 'NOT INSTALLED'
      WHEN NOT kp.anon_role_exists THEN 'FAIL'
      WHEN NOT kp.storage_objects_rls OR kp.failing_policy_count > 0 OR kp.has_public_storage_acl OR kp.has_anon_storage_ddl_acl THEN 'FAIL'
      WHEN NOT kp.buckets_schema_valid THEN 'FAIL'
      WHEN NOT kp.can_read_buckets THEN 'INSUFFICIENT PRIVILEGES'
      WHEN kp.bucket_public_text IS NULL THEN 'NOT INSTALLED'
      WHEN kp.bucket_public_text <> 'false' THEN 'FAIL'
      WHEN kp.uncertain_policy_count > 0 OR kp.has_anon_storage_write_acl THEN 'WARNING'
      ELSE 'PASS'
    END AS kyc_status
  FROM kyc_probe kp
),
ship_meta AS MATERIALIZED (
  SELECT
    (c.oid IS NOT NULL) AS table_exists,
    CASE WHEN c.oid IS NULL THEN false ELSE (
      has_schema_privilege(current_user, c.relnamespace, 'USAGE')
      AND has_table_privilege(current_user, c.oid, 'SELECT')
      AND (NOT c.relrowsecurity OR cp.can_bypass_rls OR (current_user = pg_get_userbyid(c.relowner) AND NOT c.relforcerowsecurity))
    ) END AS can_read_unfiltered,
    CASE WHEN c.oid IS NULL THEN false ELSE (
      SELECT COUNT(*) = 7 FROM pg_attribute att JOIN pg_type ty ON ty.oid = att.atttypid
      WHERE att.attrelid = c.oid AND att.attnum > 0 AND NOT att.attisdropped
        AND ((att.attname IN ('id','pickup_pincode','courier_provider') AND ty.typcategory = 'S')
          OR (att.attname IN ('cod_enabled','free_shipping_enabled','courier_fallback_to_rate_table','use_verified_courier_api') AND att.atttypid = 'boolean'::regtype))
    ) END AS schema_valid
  FROM caller_privs cp
  LEFT JOIN pg_class c
    ON c.relname = 'sf_shipping_settings'
   AND c.relnamespace = (SELECT oid FROM pg_namespace WHERE nspname = 'public')
   AND c.relkind IN ('r', 'p')
),
ship_probe AS (
  SELECT sm.*,
    CASE WHEN sm.table_exists AND sm.can_read_unfiltered AND sm.schema_valid THEN
      (xpath('/row/ok/text()', query_to_xml('SELECT (COALESCE(cod_enabled,true)=false AND COALESCE(free_shipping_enabled,true)=false AND COALESCE(courier_fallback_to_rate_table,true)=false AND COALESCE(use_verified_courier_api,false)=true AND COALESCE(courier_provider,'''')=''shiprocket'')::text AS ok FROM public.sf_shipping_settings WHERE id = ''default'' LIMIT 1', false, true, '')))[1]::text
    ELSE NULL END AS defaults_ok_text
  FROM ship_meta sm
),
ship_stats AS (
  SELECT CASE
    WHEN NOT sp.table_exists THEN 'NOT INSTALLED'
    WHEN NOT sp.schema_valid THEN 'FAIL'
    WHEN NOT sp.can_read_unfiltered THEN 'INSUFFICIENT PRIVILEGES'
    WHEN sp.defaults_ok_text = 'true' THEN 'PASS'
    ELSE 'FAIL'
  END AS ship_status FROM ship_probe sp
),
seed_meta AS MATERIALIZED (
  SELECT es.table_name, es.min_rows, (c.oid IS NOT NULL) AS table_exists,
    CASE WHEN c.oid IS NULL THEN false ELSE (
      has_schema_privilege(current_user, c.relnamespace, 'USAGE')
      AND has_table_privilege(current_user, c.oid, 'SELECT')
      AND (NOT c.relrowsecurity OR cp.can_bypass_rls OR (current_user = pg_get_userbyid(c.relowner) AND NOT c.relforcerowsecurity))
    ) END AS can_read_unfiltered
  FROM expected_seeds es CROSS JOIN caller_privs cp
  LEFT JOIN pg_class c
    ON c.relname = es.table_name
   AND c.relnamespace = (SELECT oid FROM pg_namespace WHERE nspname = 'public')
   AND c.relkind IN ('r', 'p')
),
seed_eval AS (
  SELECT sm.*,
    CASE WHEN sm.table_exists AND sm.can_read_unfiltered THEN
      (xpath('/row/cnt/text()', query_to_xml(format('SELECT COUNT(*)::bigint AS cnt FROM public.%I', sm.table_name), false, true, '')))[1]::text::bigint
    ELSE NULL END AS actual_rows
  FROM seed_meta sm
),
seed_stats AS (
  SELECT
    COUNT(*) AS total_expected,
    COUNT(*) FILTER (WHERE NOT se.table_exists) AS missing_tables,
    COUNT(*) FILTER (WHERE se.table_exists AND NOT se.can_read_unfiltered) AS uninspectable_tables,
    COUNT(*) FILTER (WHERE se.table_exists AND se.can_read_unfiltered AND (se.actual_rows IS NULL OR se.actual_rows < se.min_rows)) AS failed_tables,
    COUNT(*) FILTER (WHERE se.table_exists AND se.can_read_unfiltered AND se.actual_rows >= se.min_rows) AS met_count
  FROM seed_eval se
),
summary_rows AS (
  SELECT 1 AS ord, '1. Expected Public Tables (62 — ordinary + partitioned)' AS category,
         installed_count || '/' || total_expected || ' installed (' || missing_count || ' missing)' AS details,
         CASE WHEN installed_count = total_expected THEN 'PASS'
              WHEN installed_count = 0 THEN 'NOT INSTALLED'
              ELSE 'FAIL' END AS status FROM t_stats
  UNION ALL
  SELECT 2, '2. RLS Enabled & Required Policies Present (62 Tables)',
         rls_enabled_count || '/' || total_expected || ' RLS enabled; ' || tables_missing_expected_policies || ' table(s) missing required policies',
         CASE WHEN installed_count = 0 THEN 'NOT INSTALLED'
              WHEN rls_enabled_count = total_expected AND tables_missing_expected_policies = 0 THEN 'PASS'
              ELSE 'FAIL' END FROM t_stats
  UNION ALL
  SELECT 3, '3. Zero Unexpected PUBLIC (OID 0) / anon Access & service_role Access',
         CASE WHEN NOT (service_role_exists AND anon_role_exists) THEN 'FAIL: Required Supabase role anon and/or service_role does not exist'
              ELSE unexpected_public_tables || ' unexpected PUBLIC/anon table(s); ' || missing_svc_only_tables || ' service_role_only & ' || missing_svc_other_tables || ' other table(s) missing service_role SELECT' END,
         CASE WHEN NOT (service_role_exists AND anon_role_exists) THEN 'FAIL'
              WHEN installed_count = 0 THEN 'NOT INSTALLED'
              WHEN unexpected_public_tables > 0 OR installed_count < total_expected OR missing_svc_only_tables > 0 THEN 'FAIL'
              WHEN missing_svc_other_tables > 0 THEN 'WARNING'
              ELSE 'PASS' END FROM t_stats
  UNION ALL
  SELECT 4, '4. Critical Reconciled & Additive Columns (42)',
         present_count || '/' || total_expected || ' present (' || missing_table_count || ' on missing tables, ' || missing_column_count || ' missing on installed tables)',
         CASE WHEN present_count = total_expected THEN 'PASS'
              WHEN missing_table_count = total_expected THEN 'NOT INSTALLED'
              ELSE 'FAIL' END FROM c_stats
  UNION ALL
  SELECT 5, '5. Hardened RPC & Trigger Functions (9 Exact Signatures, 0 Overloads)',
         CASE WHEN NOT required_supabase_roles_exist THEN 'FAIL: Required Supabase roles (anon/authenticated/service_role) missing'
              ELSE hardened_count || '/' || total_expected || ' hardened (' || installed_count || ' installed, ' || unexpected_overload_fn_count || ' unexpected overloads, ' || trigger_guard_svc_warnings || ' trigger-guard svc warnings)' END,
         CASE WHEN unexpected_overload_fn_count > 0 OR NOT required_supabase_roles_exist THEN 'FAIL'
              WHEN installed_count = 0 THEN 'NOT INSTALLED'
              WHEN hardened_count = total_expected AND trigger_guard_svc_warnings = 0 THEN 'PASS'
              WHEN hardened_count = total_expected AND trigger_guard_svc_warnings > 0 THEN 'WARNING'
              ELSE 'FAIL' END FROM f_stats
  UNION ALL
  SELECT 6, '6. Append-Only Financial/Audit Triggers & Field Guards (5 Triggers, 3 Immutable Ledgers)',
         verified_count || '/' || total_expected || ' verified active BEFORE ROW triggers (' || legacy_only_reward_count || ' unmigrated delete-only, ' || redundant_legacy_reward_count || ' redundant legacy trigger warning)',
         CASE WHEN tables_installed_count = 0 AND installed_count = 0 AND legacy_only_reward_count = 0 THEN 'NOT INSTALLED'
              WHEN legacy_only_reward_count > 0 THEN 'FAIL'
              WHEN verified_count = total_expected AND redundant_legacy_reward_count = 0 THEN 'PASS'
              WHEN verified_count = total_expected AND redundant_legacy_reward_count > 0 THEN 'WARNING'
              ELSE 'FAIL' END FROM tr_stats
  UNION ALL
  SELECT 7, '7. Notification Independent Schema & Column-Level UPDATE Isolation (2 Tables)',
         CASE WHEN NOT required_roles_exist THEN 'FAIL: Required Supabase roles (anon/authenticated) missing'
              ELSE locked_count || '/' || total_expected || ' tables verified independently (schema, types, column-level UPDATE, zero table-wide UPDATE)' END,
         CASE WHEN NOT required_roles_exist THEN 'FAIL'
              WHEN installed_count = 0 THEN 'NOT INSTALLED'
              WHEN locked_count = total_expected THEN 'PASS'
              ELSE 'FAIL' END FROM notif_col_stats
  UNION ALL
  SELECT 8, '8. Private KYC Storage Bucket, Direct anon+PUBLIC ACLs & ALL storage.objects Policies',
         failing_policy_count || ' failing & ' || uncertain_policy_count || ' uncertain storage.objects policies; public_acl=' || has_public_storage_acl::text || ', anon_select_acl=' || has_anon_storage_select_acl::text || ', anon_write_acl=' || has_anon_storage_write_acl::text || ', anon_ddl_acl=' || has_anon_storage_ddl_acl::text,
         kyc_status FROM kyc_stats
  UNION ALL
  SELECT 9, '9. Shipping Loss-Prevention Defaults (sf_shipping_settings)',
         'Valid 7-column schema + COD OFF, Free Shipping OFF, Fallback OFF, Verified Shiprocket API ON',
         ship_status FROM ship_stats
  UNION ALL
  SELECT 10, '10. Seed Minimum Thresholds (8 Tables)',
         met_count || '/' || total_expected || ' met (' || failed_tables || ' failed, ' || missing_tables || ' not installed, ' || uninspectable_tables || ' insufficient privileges)',
         CASE WHEN failed_tables > 0 THEN 'FAIL'
              WHEN missing_tables > 0 AND missing_tables < total_expected THEN 'FAIL'
              WHEN uninspectable_tables > 0 THEN 'INSUFFICIENT PRIVILEGES'
              WHEN met_count = total_expected THEN 'PASS'
              WHEN missing_tables = total_expected THEN 'NOT INSTALLED'
              ELSE 'FAIL' END FROM seed_stats
)
SELECT category, details, status
FROM (
  SELECT ord, category, details, status FROM summary_rows
  UNION ALL
  SELECT
    99 AS ord,
    'OVERALL MIGRATION READINESS' AS category,
    CASE
      WHEN EXISTS (SELECT 1 FROM summary_rows WHERE status = 'FAIL')
        THEN 'FAIL — ACTION REQUIRED: One or more security, role, schema, trigger, storage, or seed checks FAILED (including any partial 1-61 table install). Inspect Checks 0-7.'
      WHEN EXISTS (SELECT 1 FROM summary_rows WHERE status = 'INSUFFICIENT PRIVILEGES')
        THEN 'INSUFFICIENT PRIVILEGES — NOT VERIFIED: One or more required data checks could not be inspected unfiltered. Re-run as postgres or a read-only role with BYPASSRLS + SELECT on public & storage.buckets.'
      WHEN EXISTS (SELECT 1 FROM summary_rows WHERE status = 'NOT INSTALLED')
        THEN 'NOT INSTALLED — MIGRATION PENDING: Clean pre-migration state detected (required migration objects not yet installed).'
      WHEN EXISTS (SELECT 1 FROM summary_rows WHERE status = 'WARNING')
        THEN 'WARNING — MANUAL REVIEW REQUIRED: Uncertain storage policy scope, anon storage write ACL, redundant legacy trigger, or non-blocking service_role warning detected. Cannot auto-PASS.'
      ELSE 'PASS (STATIC CATALOG & DATA CHECKS PASSED) — All 10 categories passed static inspection; complete manual runtime role/API verification tests before sign-off.'
    END AS details,
    CASE
      WHEN EXISTS (SELECT 1 FROM summary_rows WHERE status = 'FAIL') THEN 'FAIL'
      WHEN EXISTS (SELECT 1 FROM summary_rows WHERE status = 'INSUFFICIENT PRIVILEGES') THEN 'INSUFFICIENT PRIVILEGES'
      WHEN EXISTS (SELECT 1 FROM summary_rows WHERE status = 'NOT INSTALLED') THEN 'NOT INSTALLED'
      WHEN EXISTS (SELECT 1 FROM summary_rows WHERE status = 'WARNING') THEN 'WARNING'
      ELSE 'PASS'
    END AS status
) final_report
ORDER BY ord;
