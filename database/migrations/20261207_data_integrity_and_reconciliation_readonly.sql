-- ============================================================================
-- SWAMY FOODS — DATA INTEGRITY, ORPHAN & RECONCILIATION AUDIT (READ-ONLY)
-- Date: 2026-12-07
--
-- SAFETY GUARANTEE:
--   * 100% READ-ONLY SELECT statements ONLY.
--   * ZERO DDL (no CREATE/ALTER/DROP) and ZERO DML (no INSERT/UPDATE/DELETE).
--   * Safe to execute in Supabase SQL Editor on Staging or Production BEFORE
--     and AFTER migrations to verify zero data loss or silent corruption.
-- ============================================================================

-- 1. TABLE PRESENCE & ESTIMATED ROW COUNTS (BASELINE INVENTORY)
SELECT
  c.relname AS table_name,
  n.nspname AS schema_name,
  c.relrowsecurity AS rls_enabled,
  c.relforcerowsecurity AS rls_forced,
  GREATEST(c.reltuples::bigint, 0) AS estimated_rows
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relkind = 'r'
ORDER BY c.relname;

-- 2. DUPLICATE PAYMENT IDS ON ORDERS (MUST BE ZERO ROWS)
SELECT
  razorpay_payment_id,
  COUNT(*) AS duplicate_order_count,
  ARRAY_AGG(id ORDER BY created_at ASC) AS order_ids
FROM public.orders
WHERE razorpay_payment_id IS NOT NULL
  AND BTRIM(razorpay_payment_id) <> ''
GROUP BY razorpay_payment_id
HAVING COUNT(*) > 1;

-- 3. DUPLICATE RAZORPAY ORDER IDS ON ORDERS (MUST BE ZERO ROWS)
SELECT
  razorpay_order_id,
  COUNT(*) AS duplicate_order_count,
  ARRAY_AGG(id ORDER BY created_at ASC) AS order_ids
FROM public.orders
WHERE razorpay_order_id IS NOT NULL
  AND BTRIM(razorpay_order_id) <> ''
GROUP BY razorpay_order_id
HAVING COUNT(*) > 1;

-- 4. MISSING CUSTOMER-ORDER LINKS (ORDERS WITHOUT VALID CUSTOMER PROFILE)
SELECT
  o.id AS order_id,
  o.created_at,
  o.user_id,
  o.order_status,
  o.payment_status,
  o.total_amount,
  CASE
    WHEN o.user_id IS NULL THEN 'missing_user_id'
    WHEN p.user_id IS NULL THEN 'missing_sf_profile'
    ELSE 'ok'
  END AS link_status
FROM public.orders o
LEFT JOIN public.sf_profiles p ON p.user_id = o.user_id
WHERE o.user_id IS NULL OR p.user_id IS NULL
ORDER BY o.created_at DESC
LIMIT 100;

-- 5. INCONSISTENT PAYMENT VS ORDER STATUSES
SELECT
  id AS order_id,
  created_at,
  payment_status,
  order_status,
  total_amount,
  razorpay_payment_id
FROM public.orders
WHERE (
    LOWER(COALESCE(payment_status, '')) = 'paid'
    AND LOWER(COALESCE(order_status, '')) IN ('pending', 'payment_failed', 'failed')
  )
  OR (
    LOWER(COALESCE(order_status, '')) IN ('shipped', 'delivered')
    AND LOWER(COALESCE(payment_status, '')) NOT IN ('paid', 'partially_refunded', 'refunded')
  )
  OR (
    total_amount IS NULL OR total_amount < 0
  )
ORDER BY created_at DESC
LIMIT 100;

-- 6. PRODUCT DATA INTEGRITY (NEGATIVE/INVALID STOCK, PRICE, WEIGHT, OR PARTIAL DIMENSIONS)
SELECT
  id AS product_id,
  name,
  category,
  price,
  stock,
  sf_weight_grams,
  sf_length_cm,
  sf_breadth_cm,
  sf_height_cm,
  owner_id,
  is_active,
  deleted_at,
  ARRAY_REMOVE(ARRAY[
    CASE WHEN price IS NULL OR price <= 0 THEN 'invalid_price' END,
    CASE WHEN stock IS NULL OR stock < 0 THEN 'negative_or_null_stock' END,
    CASE WHEN sf_weight_grams IS NULL OR sf_weight_grams <= 0 THEN 'missing_or_invalid_weight' END,
    CASE
      WHEN (sf_length_cm IS NOT NULL OR sf_breadth_cm IS NOT NULL OR sf_height_cm IS NOT NULL)
       AND (sf_length_cm IS NULL OR sf_breadth_cm IS NULL OR sf_height_cm IS NULL)
      THEN 'partial_dimensions'
    END
  ], NULL) AS integrity_issues
FROM public.products
WHERE deleted_at IS NULL
  AND (
    price IS NULL OR price <= 0
    OR stock IS NULL OR stock < 0
    OR sf_weight_grams IS NULL OR sf_weight_grams <= 0
    OR (
      (sf_length_cm IS NOT NULL OR sf_breadth_cm IS NOT NULL OR sf_height_cm IS NOT NULL)
      AND (sf_length_cm IS NULL OR sf_breadth_cm IS NULL OR sf_height_cm IS NULL)
    )
  )
ORDER BY name ASC;

-- 7. LOST SELLER PRODUCT OWNERSHIP (PRODUCTS ASSIGNED TO NON-EXISTENT PARTNER PROFILE)
SELECT
  pr.id AS product_id,
  pr.name AS product_name,
  pr.owner_id,
  pf.role AS profile_role,
  pf.is_active AS profile_active
FROM public.products pr
LEFT JOIN public.sf_profiles pf ON pf.user_id = pr.owner_id
WHERE pr.deleted_at IS NULL
  AND pr.owner_id IS NOT NULL
  AND (pf.user_id IS NULL OR pf.role NOT IN ('business_partner', 'admin'))
ORDER BY pr.name ASC;

-- 8. ORPHANED SELLER SUBORDERS (IF sf_seller_suborders EXISTS)
SELECT
  sub.id AS suborder_id,
  sub.order_id,
  sub.seller_user_id,
  sub.suborder_status,
  sub.created_at
FROM public.sf_seller_suborders sub
LEFT JOIN public.orders o ON o.id::text = sub.order_id::text
WHERE o.id IS NULL
ORDER BY sub.created_at DESC
LIMIT 100;

-- 9. ORPHANED REFUNDS & REFUNDS WITHOUT MATCHING ORDER (IF sf_refunds EXISTS)
SELECT
  r.id AS refund_row_id,
  r.order_id,
  r.razorpay_payment_id,
  r.razorpay_refund_id,
  r.status,
  r.amount_rupees,
  r.created_at
FROM public.sf_refunds r
LEFT JOIN public.orders o ON o.id::text = r.order_id::text
WHERE r.order_id IS NOT NULL
  AND o.id IS NULL
ORDER BY r.created_at DESC
LIMIT 100;

-- 10. ORPHANED SHIPMENTS (IF sf_shipments EXISTS)
SELECT
  s.id AS shipment_row_id,
  s.order_id,
  s.shiprocket_shipment_id,
  s.awb_code,
  s.status,
  s.created_at
FROM public.sf_shipments s
LEFT JOIN public.orders o ON o.id::text = s.order_id::text
WHERE o.id IS NULL
ORDER BY s.created_at DESC
LIMIT 100;

-- 11. COMPLETED PAYMENT INTENTS WITHOUT LINKED ORDER (REQUIRES RECONCILIATION)
SELECT
  pi.razorpay_order_id,
  pi.razorpay_payment_id,
  pi.user_id,
  pi.status,
  pi.total_amount,
  pi.order_id,
  pi.created_at
FROM public.sf_payment_intents pi
WHERE pi.status IN ('completed', 'captured', 'refund_failed')
  AND (pi.order_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.orders o WHERE o.id::text = pi.order_id::text
  ))
ORDER BY pi.created_at DESC
LIMIT 100;

-- 12. FOREIGN KEYS & UNIQUE CONSTRAINTS HEALTH CHECK
SELECT
  tc.table_name,
  tc.constraint_type,
  tc.constraint_name
FROM information_schema.table_constraints tc
WHERE tc.table_schema = 'public'
  AND tc.constraint_type IN ('PRIMARY KEY', 'FOREIGN KEY', 'UNIQUE')
ORDER BY tc.table_name, tc.constraint_type, tc.constraint_name;

-- 13. SUPABASE STORAGE BUCKET PRIVACY CHECK (KYC BUCKET MUST BE public = false)
SELECT
  id AS bucket_id,
  name,
  public AS is_public_bucket,
  file_size_limit,
  allowed_mime_types,
  created_at
FROM storage.buckets
ORDER BY id;
