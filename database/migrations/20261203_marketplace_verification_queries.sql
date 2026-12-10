-- ============================================================================
-- SWAMY FOODS — READ-ONLY Database Verification Queries (2026-12-03)
-- ============================================================================
-- Run AFTER applying `20261203_marketplace_escalation_packaging_audit.sql`
-- (and prior migrations 20261125 through 20261201) to verify schema health,
-- RLS enforcement, indexes, constraints, and non-destructive row integrity.
-- ============================================================================

-- 1. Verify all core marketplace tables exist in public schema
SELECT table_name
FROM information_schema.tables
WHERE table_schema = 'public'
  AND table_name IN (
    'sf_profiles',
    'sf_partners',
    'sf_partner_documents',
    'sf_partner_activity_logs',
    'sf_seller_price_submissions',
    'sf_price_revision_history',
    'sf_commission_settings',
    'sf_seller_suborders',
    'sf_partner_settlements',
    'sf_partner_order_alerts',
    'sf_push_subscriptions',
    'sf_admin_notifications',
    'sf_feature_controls',
    'sf_marketplace_policy_controls',
    'sf_referrals',
    'sf_reward_ledger',
    'sf_audit_events'
  )
ORDER BY table_name;

-- 2. Verify new additive columns on sf_seller_suborders & sf_seller_price_submissions
SELECT table_name, column_name, data_type, is_nullable, column_default
FROM information_schema.columns
WHERE table_schema = 'public'
  AND (
    (table_name = 'sf_seller_suborders' AND column_name IN (
      'admin_attention_required',
      'customer_delay_notified_at',
      'admin_resolution_status',
      'admin_resolution_notes',
      'admin_resolved_at',
      'admin_resolved_by'
    ))
    OR
    (table_name = 'sf_seller_price_submissions' AND column_name = 'packaging_cost')
  )
ORDER BY table_name, column_name;

-- 3. Verify new indexes exist
SELECT schemaname, tablename, indexname
FROM pg_indexes
WHERE schemaname = 'public'
  AND indexname IN (
    'idx_sf_seller_suborders_pending_timeout_sweep',
    'idx_sf_seller_suborders_admin_attention',
    'idx_sf_partner_activity_logs_partner_created',
    'idx_sf_partner_activity_logs_event_created'
  )
ORDER BY indexname;

-- 4. Verify Row Level Security (RLS) is ENABLED on all sensitive tables
SELECT schemaname, tablename, rowsecurity
FROM pg_tables
WHERE schemaname = 'public'
  AND tablename IN (
    'sf_partners',
    'sf_partner_documents',
    'sf_partner_activity_logs',
    'sf_seller_price_submissions',
    'sf_seller_suborders',
    'sf_partner_order_alerts',
    'sf_push_subscriptions',
    'sf_admin_notifications',
    'sf_feature_controls',
    'sf_marketplace_policy_controls',
    'sf_referrals',
    'sf_reward_ledger'
  )
ORDER BY tablename;

-- 5. Verify check constraints
SELECT conname, pg_get_constraintdef(oid) AS definition
FROM pg_constraint
WHERE conname IN (
  'sf_seller_suborders_admin_resolution_status_check',
  'sf_seller_price_submissions_packaging_cost_nonnegative'
);

-- 6. Verify private KYC Storage Bucket is NOT public
SELECT id, name, public, file_size_limit, allowed_mime_types
FROM storage.buckets
WHERE id = 'sf-partner-kyc-private';

-- 7. Non-destructive operational health counts (read-only)
SELECT
  (SELECT COUNT(*) FROM public.sf_partners) AS total_partners,
  (SELECT COUNT(*) FROM public.sf_seller_price_submissions WHERE status IN ('submitted', 'under_review')) AS pending_price_reviews,
  (SELECT COUNT(*) FROM public.sf_seller_suborders WHERE acceptance_status = 'escalated') AS escalated_suborders,
  (SELECT COUNT(*) FROM public.sf_feature_controls) AS feature_controls_count;

-- ============================================================================
-- ROLLBACK NOTES (only if ever required — drops ONLY additive objects above):
--   DROP INDEX IF EXISTS public.idx_sf_seller_suborders_pending_timeout_sweep;
--   DROP INDEX IF EXISTS public.idx_sf_seller_suborders_admin_attention;
--   DROP INDEX IF EXISTS public.idx_sf_partner_activity_logs_partner_created;
--   DROP INDEX IF EXISTS public.idx_sf_partner_activity_logs_event_created;
--   ALTER TABLE public.sf_seller_suborders
--     DROP CONSTRAINT IF EXISTS sf_seller_suborders_admin_resolution_status_check,
--     DROP COLUMN IF EXISTS admin_attention_required,
--     DROP COLUMN IF EXISTS customer_delay_notified_at,
--     DROP COLUMN IF EXISTS admin_resolution_status,
--     DROP COLUMN IF EXISTS admin_resolution_notes,
--     DROP COLUMN IF EXISTS admin_resolved_at,
--     DROP COLUMN IF EXISTS admin_resolved_by;
--   ALTER TABLE public.sf_seller_price_submissions
--     DROP CONSTRAINT IF EXISTS sf_seller_price_submissions_packaging_cost_nonnegative,
--     DROP COLUMN IF EXISTS packaging_cost;
-- ============================================================================
