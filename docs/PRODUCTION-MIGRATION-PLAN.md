# SWAMY FOODS — Production Database Migration Plan

**Production Domain:** `https://www.swamyfoods.co.in`  
**Database:** Supabase PostgreSQL (`public` schema)  
**Policy:** Additive, idempotent, zero-downtime migrations. **Never execute on Production without explicit Owner approval and a fresh Supabase point-in-time backup.**

---

## 1. Existing Data & Schema Preservation Guarantees

All migrations strictly preserve:
- Existing customer accounts (`auth.users`, `public.sf_profiles`)
- Existing `public.products`, `public.categories`, `public.addresses` (21 columns), `public.orders`, `public.sf_coupons`
- All three existing `SECURITY DEFINER` overloads of `public.sf_record_paid_order_and_decrement_stock` (11-, 12-, and 15-argument signatures)
- All historical orders, reviews, and payment records

---

## 2. Exact Migration Execution Order (All 7 Files)

Execute in Supabase SQL Editor **only after reviewing Preflight checks below**:

| Order | Migration File | Purpose | Notes |
| :---: | :--- | :--- | :--- |
| 1 | `database/migrations/20261023_dynamic_categories.sql` | Dynamic categories, `sf_category_seller_access`, category metadata | Skip statements already present in Production; see preflight check. |
| 2 | `database/migrations/20261118_shipping_delivery_charges.sql` | Shipping settings, zones, weight slabs, order shipping columns | Additive (`IF NOT EXISTS`). |
| 3 | `database/migrations/20261119_i18n_translations.sql` | Product/category/review translation columns (`name_te`, `name_hi`, etc.) | Additive (`ADD COLUMN IF NOT EXISTS`). |
| 4 | `database/migrations/20261120_live_payments_and_shipping_enhancements.sql` | `sf_payment_intents`, `sf_razorpay_webhook_events`, `sf_record_paid_order_with_shipping`, unique payment ID index | Additive; keeps legacy `sf_record_paid_order_and_decrement_stock` overloads untouched. |
| 5 | `database/migrations/20261121_shiprocket_live_shipping_loss_prevention.sql` | Volumetric weight columns, dimensions, Shiprocket loss-prevention settings | Additive (`ADD COLUMN IF NOT EXISTS`). |
| 6 | `database/migrations/20261122_production_grants_and_rls_hardening.sql` | **Security Hardening**: revokes `TRUNCATE` and unsafe `anon`/`authenticated` CRUD on `orders`, `categories`, `sf_category_seller_access`; grants `service_role` CRUD on `sf_category_seller_access`; enables RLS + safe published `categories` read policy | Resolves verified Production `pg_policies` & grant audit findings. |
| 7 | `database/migrations/20261123_ecommerce_coupons_offers_refunds_fulfillment.sql` | Extends `sf_coupons` + seeds **`MADUGULA HALWA`** (`MADUGULAHALWA`, 10% off, 5 kg min, newly registered customers only); creates `sf_coupon_redemptions`, `sf_coupon_events`, `sf_offers`, `sf_refunds`, `sf_shipments`, `sf_order_events`, `sf_notification_events`, `sf_store_settings`; creates `sf_cancel_order_and_restore_stock` RPC | 100% additive & idempotent; strict RLS + `service_role` isolation on all new tables. |

---

## 3. Mandatory Preflight Verification Queries (Read-Only)

Run these read-only queries in Supabase SQL Editor **before** applying Migrations 6 and 7:

```sql
-- 1. Confirm current RLS and policy state
SELECT schemaname, tablename, rowsecurity
FROM pg_tables
WHERE schemaname = 'public'
  AND tablename IN ('orders', 'categories', 'sf_category_seller_access', 'sf_coupons');

SELECT schemaname, tablename, policyname, roles, cmd
FROM pg_policies
WHERE schemaname = 'public'
  AND tablename IN ('orders', 'categories', 'sf_category_seller_access', 'sf_coupons');

-- 2. Confirm existing sf_coupons rows (verify no conflicting MADUGULAHALWA code)
SELECT id, code, discount_type, discount_value, is_active
FROM public.sf_coupons
ORDER BY created_at DESC;

-- 3. Confirm existing sf_record_paid_order_* RPC overloads are intact
SELECT proname, pg_get_function_identity_arguments(oid) AS args
FROM pg_proc
WHERE pronamespace = 'public'::regnamespace
  AND proname LIKE 'sf_%order%';
```

---

## 4. Post-Migration Verification Queries (Read-Only)

Run after applying Migrations 6 and 7 to confirm complete health:

```sql
-- 1. Verify TRUNCATE is revoked from anon/authenticated and service_role has grants
SELECT table_name, grantee, privilege_type
FROM information_schema.role_table_grants
WHERE table_schema = 'public'
  AND table_name IN (
    'orders', 'categories', 'sf_category_seller_access',
    'sf_coupons', 'sf_coupon_redemptions', 'sf_coupon_events',
    'sf_offers', 'sf_refunds', 'sf_shipments',
    'sf_order_events', 'sf_notification_events', 'sf_store_settings'
  )
  AND grantee IN ('anon', 'authenticated', 'service_role')
ORDER BY table_name, grantee, privilege_type;

-- 2. Verify MADUGULA HALWA welcome coupon seeded with exact spelling
SELECT code, display_name, campaign_type, discount_type, discount_value,
       min_eligible_weight_grams, new_customer_only, first_order_only,
       max_uses_per_customer, is_active
FROM public.sf_coupons
WHERE code = 'MADUGULAHALWA';

-- 3. Verify sf_store_settings default row (swamyfoods.co.in, NULL gstin)
SELECT id, business_name, gstin, website_domain
FROM public.sf_store_settings;

-- 4. Verify atomic cancellation RPC exists and is restricted to service_role
SELECT proname, pg_get_function_identity_arguments(oid) AS args
FROM pg_proc
WHERE pronamespace = 'public'::regnamespace
  AND proname = 'sf_cancel_order_and_restore_stock';
```

---

## 5. Rollback & Recovery Guidance

- **Before execution:** Confirm a Supabase daily backup or manual snapshot exists.
- **Migration 6 (`20261122`):** Purely modifies `GRANT`/`REVOKE` and RLS policies. If any unexpected client query needs read access, inspect the specific API route first — all authenticated writes already use `supabaseAdmin` (`service_role`).
- **Migration 7 (`20261123`):** Purely additive new tables, nullable/defaulted columns, and one new RPC. Application routes gracefully handle pre-migration state (`42P01` / `PGRST205` checks), so code can be deployed safely even before or right alongside Migration 7.
- **Razorpay Webhook Configuration (Dashboard):** After deployment, ensure the Razorpay Production Webhook endpoint `https://www.swamyfoods.co.in/api/razorpay/webhook` is subscribed to:
  - `payment.captured`
  - `order.paid`
  - `payment.failed`
  - `refund.created`
  - `refund.processed`
  - `refund.failed`
