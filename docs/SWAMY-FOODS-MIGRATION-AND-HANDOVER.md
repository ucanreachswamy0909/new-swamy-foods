# SWAMY FOODS / MADUGULA HALWA — Complete Migration, Staging & Production Handover Runbook

**Production Website:** `https://www.swamyfoods.co.in/`  
**Live Supabase Reference Observed in Preview Runtime:** `fhsjvhiwrlxwufidfuba.supabase.co` *(Treat as LIVE Production — NEVER run unapproved destructive SQL or test orders against it)*  
**Framework:** Next.js 16 App Router (`next@16.4.6`), React 19, TypeScript 5, Tailwind CSS 4, Supabase (PostgreSQL, Auth, Storage, RLS), Razorpay, Shiprocket, Resend, Vercel.

---

## 1. Golden Safety Rules Before Touching Staging or Production

1. **Always create and verify a backup BEFORE running any SQL migration.**
2. **Always test every SQL migration and checkout/seller/admin flow on a separate Staging Supabase project + Vercel Preview deployment first.**
3. **Never put `SUPABASE_SERVICE_ROLE_KEY`, `RAZORPAY_*_SECRET`, `SHIPROCKET_PASSWORD`, `RESEND_API_KEY`, or `GEMINI_API_KEY` into any `NEXT_PUBLIC_*` variable.**
4. **Never drop tables or truncate `orders`, `products`, `addresses`, `sf_profiles`, `sf_refunds`, `sf_shipments`, or `sf_audit_events`.** All migrations in `database/migrations/` are additive and idempotent.

---

## 2. Step-by-Step Backup & Integrity Verification (Before & After Migration)

### Step 2A — Take a Supabase Native Backup
In the Supabase Dashboard for your target project:
- Go to **Database -> Backups** and confirm a fresh daily backup or trigger a manual snapshot / Point-in-Time Recovery (PITR) checkpoint.

### Step 2B — Take an Independent Local JSON Backup with SHA-256 Checksums
On your computer (`F:\swamy-foods`) with your target `NEXT_PUBLIC_SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` loaded in your shell environment:

```bash
# 1. Preview table list without connecting (dry run)
node scripts/export-supabase-backup.mjs --dry-run

# 2. Export all public tables (100% read-only) into a timestamped backup folder
node scripts/export-supabase-backup.mjs --out-dir ./backups/pre-migration-backup

# 3. Verify SHA-256 checksums and row counts of every exported table
node scripts/export-supabase-backup.mjs --verify ./backups/pre-migration-backup
```

Store `./backups/pre-migration-backup` in an encrypted offline location (never commit backups to Git).

### Step 2C — Run Read-Only Preflight & Data Integrity Audit SQL
Open **Supabase Dashboard -> SQL Editor** and run these two **100% read-only** SQL files (zero writes, zero schema changes):
1. `database/migrations/20261207_data_integrity_and_reconciliation_readonly.sql` — checks baseline row counts, duplicate payment IDs, orphaned suborders/refunds/shipments, missing customer links, invalid product weights/stock, and storage bucket privacy.
2. `database/migrations/20261207_customer_privacy_rls_audit_readonly.sql` — audits live `pg_tables`, `pg_policies`, and `role_table_grants` across all customer/seller tables.

---

## 3. Complete Database Migration Execution Order (26 Files)

> **Important:** Do NOT edit the two verified `20261206_*` files. Execute migrations strictly in chronological order in **Supabase SQL Editor** (or `supabase db push` if using Supabase CLI).

### Base Schema Requirement (Clean Target Database Only)
If rebuilding into a **brand-new empty Supabase project**, ensure the original core tables (`sf_profiles`, `products`, `addresses`, `orders`, `reviews`, `sf_coupons`, `sf_audit_events`) and core `sf_record_paid_order_and_decrement_stock` RPC from the initial schema dump are restored first before running the chronological migration chain below.

### Chronological Migration Sequence
| Order | Migration File | Purpose |
| :---: | :--- | :--- |
| 1 | `20261023_dynamic_categories.sql` | `categories`, `sf_category_seller_access`, seller category permissions |
| 2 | `20261118_shipping_delivery_charges.sql` | `sf_shipping_settings`, `sf_shipping_zones`, `sf_shipping_rate_slabs`, order shipping columns |
| 3 | `20261119_i18n_translations.sql` | Multilingual (`en`/`te`/`hi`) translation columns |
| 4 | `20261120_live_payments_and_shipping_enhancements.sql` | `sf_payment_intents`, `sf_razorpay_webhook_events`, `sf_record_paid_order_with_shipping` |
| 5 | `20261121_shiprocket_live_shipping_loss_prevention.sql` | Volumetric weight & package dimension columns |
| 6 | `20261122_production_grants_and_rls_hardening.sql` | Hardens `orders`, `categories`, `sf_category_seller_access` grants & RLS |
| 7 | `20261123_ecommerce_coupons_offers_refunds_fulfillment.sql` | `sf_coupons` extensions, `sf_offers`, `sf_refunds`, `sf_shipments`, `sf_order_events`, `sf_notification_events`, `sf_store_settings`, `sf_cancel_order_and_restore_stock` |
| 8 | `20261124_homepage_cms_video_reviews_newsletter.sql` | `sf_homepage_sections`, `sf_video_reviews`, `sf_newsletter_subscribers` |
| 9 | `20261125_admin_control_center_marketplace_heritage.sql` | `sf_feature_controls`, heritage/marketplace controls |
| 10 | `20261126_direct_customer_partner_marketplace.sql` | `sf_partners`, `sf_seller_suborders`, `sf_commission_settings`, `sf_partner_settlements` |
| 11 | `20261127_repair_paid_order_shipping_rpc.sql` | Repairs `sf_record_paid_order_with_shipping` shipping & discount calculation |
| 12 | `20261128_hybrid_commission_pricing_order_alerts.sql` | `sf_seller_price_submissions`, `sf_price_revision_history`, `sf_partner_order_alerts`, `sf_push_subscriptions` |
| 13 | `20261129_ultimate_admin_kyc_audit_notifications.sql` | Private KYC storage bucket `sf-partner-kyc-private`, `sf_partner_documents`, `sf_partner_activity_logs`, `sf_partner_notifications`, `sf_admin_notifications` |
| 14 | `20261130_feature_controls_complete_46_sync.sql` | Syncs all 46 Admin Control Center feature toggles |
| 15 | `20261201_referral_programme_rewards_wallet.sql` | `sf_referral_settings`, `sf_referral_accounts`, `sf_referrals`, `sf_reward_ledger`, `sf_reward_reservations` + atomic wallet RPCs |
| 16 | `20261202_customer_personal_hub_assistant.sql` | `sf_customer_addresses`, `sf_customer_wishlist`, `sf_customer_preferences`, `sf_support_tickets`, `sf_user_notifications` |
| 17 | `20261203_marketplace_escalation_packaging_audit.sql` | Escalation controls, packaging cost, immutable audit triggers |
| 18 | `20261204_phase1_admin_sellers_products_bulk_import.sql` | `sf_product_history`, `sf_inventory_history`, `sf_product_import_batches` |
| 19 | `20261205_halwa_charithra_digital_book.sql` | `sf_halwa_book_store` |
| 20 | `20261206_ultimate_admin_control_center_consolidated.sql` | Consolidated Admin Control Center hardening *(untouched verified file)* |
| 21 | `20261207_marketplace_customer_data_protection_candidate.sql` | **Customer Data Protection**: `sf_partner_privacy_incidents`, `sf_partners` privacy consent columns, strict RLS & least-privilege grants (zero `authenticated SELECT` on server-only tables) |

### Read-Only Verification Scripts (Run After Migrations — Never Mutate Data)
- `20261203_marketplace_verification_queries.sql`
- `20261206_ultimate_admin_control_center_verify.sql`
- `20261206_ultimate_admin_control_center_verify_security_supplement.sql`
- `20261207_customer_privacy_rls_audit_readonly.sql`
- `20261207_data_integrity_and_reconciliation_readonly.sql`

---

## 4. Environment Variables Checklist (Vercel & Local — Names Only, Zero Secrets)

Configure these separately in **Vercel -> Project Settings -> Environment Variables** for **Preview (Staging)** and **Production**:

### Required Core Variables
| Variable | Scope | Notes |
| :--- | :--- | :--- |
| `NEXT_PUBLIC_SUPABASE_URL` | Client + Server | Staging URL in Preview; Production URL (`https://fhsjvhiwrlxwufidfuba.supabase.co`) in Production |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Client + Server | Supabase anon/publishable key matching the project above |
| `SUPABASE_SERVICE_ROLE_KEY` | **Server Only** | Never expose in browser or client code |
| `NEXT_PUBLIC_SITE_URL` | Client + Server | Staging URL in Preview; `https://www.swamyfoods.co.in` in Production |
| `INVOICE_SECRET` | **Server Only** | High-entropy random 32+ byte secret for signed customer invoice URLs |

### Razorpay Payment Gateway Variables
| Variable | Scope | Notes |
| :--- | :--- | :--- |
| `RAZORPAY_MODE` | **Server Only** | `test` in Preview/Staging; `live` (or `auto`) in Production |
| `RAZORPAY_TEST_KEY_ID` | **Server Only** | `rzp_test_*` for Preview/Staging |
| `RAZORPAY_TEST_KEY_SECRET` | **Server Only** | Test key secret for Preview/Staging |
| `RAZORPAY_LIVE_KEY_ID` | **Server Only** | `rzp_live_*` for Production only |
| `RAZORPAY_LIVE_KEY_SECRET` | **Server Only** | Live key secret for Production only |
| `RAZORPAY_WEBHOOK_SECRET` | **Server Only** | Must match Razorpay Webhook Dashboard secret |

### Shiprocket Shipping Integration (Server-Side Only)
| Variable | Scope | Notes |
| :--- | :--- | :--- |
| `SHIPROCKET_EMAIL` | **Server Only** | Shiprocket API user email |
| `SHIPROCKET_PASSWORD` | **Server Only** | Shiprocket API user password |
| `SHIPROCKET_API_TOKEN` | **Server Only** | Optional pre-issued token |
| `SHIPROCKET_PICKUP_LOCATION` | **Server Only** | Default `Primary` (must match Shiprocket pickup nickname) |
| `SHIPPING_QUOTE_SECRET` | **Server Only** | Optional dedicated HMAC key for checkout shipping quotes |

### Email, Notifications, Privacy & Scheduled Jobs
| Variable | Scope | Notes |
| :--- | :--- | :--- |
| `RESEND_API_KEY` | **Server Only** | Resend transactional email API key |
| `NOTIFICATION_FROM_EMAIL` | **Server Only** | Verified sender on `swamyfoods.co.in` |
| `ADMIN_ALERT_EMAIL` | **Server Only** | Admin operations email address |
| `NEXT_PUBLIC_VAPID_PUBLIC_KEY` | Client + Server | Optional Web Push VAPID public key |
| `ORDER_ALERTS_CRON_SECRET` | **Server Only** | Secret header (`x-cron-secret`) for `/api/admin/order-alerts` |
| `REFERRAL_LIFECYCLE_SECRET` | **Server Only** | Secret for `/api/referrals/lifecycle` |
| `GEMINI_API_KEY` | **Server Only** | Optional AI assistant key (NEVER `NEXT_PUBLIC_GEMINI_API_KEY`) |
| `TRUST_CLOUDFLARE_PROXY` | **Server Only** | Set `"true"` only if Cloudflare Orange-Cloud proxy is active |
| `SELLER_SELF_SHIP_TRANSITION_ENABLED` | **Server Only** | **Keep `"false"`** for platform-managed Shiprocket privacy |

---

## 5. External Provider Dashboard Configuration

### 5.1 Supabase Auth & Storage
- **Authentication -> URL Configuration:**
  - Site URL: `https://www.swamyfoods.co.in`
  - Redirect URLs: `https://www.swamyfoods.co.in/auth/callback`, `https://www.swamyfoods.co.in/reset-password`
- **Storage Buckets:**
  - `products`: Public read for product catalog photos; write restricted to Admin/service role.
  - `sf-partner-kyc-private`: **MUST remain `public = false`**. Documents are served exclusively via short-lived signed URLs from `/api/partner/documents` and `/api/admin/partners`.

### 5.2 Razorpay Dashboard
- Configure Webhook URL: `https://www.swamyfoods.co.in/api/razorpay/webhook`
- Subscribe to events: `payment.captured`, `order.paid`, `payment.failed`, `refund.created`, `refund.processed`, `refund.failed`.
- Copy the Webhook Secret into Vercel `RAZORPAY_WEBHOOK_SECRET`.

### 5.3 Shiprocket Dashboard (CRITICAL FOR CUSTOMER PHONE PROTECTION)
- Enable **"Hide Buyer Mobile Number on Shipping Labels"** in Shiprocket Settings -> Labels so printed courier PDF labels never expose customer phone numbers to third-party sellers during dispatch handoff.
- Confirm your pickup warehouse nickname matches `SHIPROCKET_PICKUP_LOCATION`.

### 5.4 Vercel Deployment
- `vercel.json` pins the Next.js framework, Mumbai region (`bom1`) for low-latency India traffic, and 30-second timeouts for payment/webhook/shipment routes.
- Deploy to a **Preview / Staging** branch first, complete Section 6 Staging verification, and promote to **Production** only after explicit Owner sign-off.

---

## 6. Mandatory Staging Verification Gate (Before Production Cutover)

Execute and confirm **all** items on Staging before approving Production rollout:
1. Customer sign-up, email verification, login, password reset, logout, and saved address CRUD with 6-digit PIN validation.
2. Add to Cart, Buy Now, quantity update, coupon application, and Razorpay **Test Mode** checkout -> verify order saved in `orders`, stock decremented once, and duplicate webhook replay is ignored safely.
3. Customer pre-dispatch cancellation -> stock restored and Razorpay **Test Mode** refund initiated.
4. Seller A vs Seller B isolation -> Seller A cannot read/modify Seller B's products, suborders, alerts, notifications, or KYC documents (HTTP `403`).
5. Customer PII check -> inspect browser Network tab on `/partner` (`/api/partner/orders`, `/api/partner/dashboard`, `/api/partner/alerts`, `/api/partner/notifications`) and printable Packing Slip to confirm zero full phone, email, street address, or payment IDs.
6. Suspended seller enforcement -> suspend a test seller in Admin Privacy & Security Centre and verify immediate HTTP `403` across `/api/partner/orders`, `/api/partner/dashboard`, `/api/partner/alerts`, `/api/partner/notifications`, `/api/partner/documents`, `/api/partner/price-submissions`, `/api/seller/categories`, and `PATCH /api/products`.
7. Direct Supabase REST RLS probe with an authenticated seller JWT -> confirm direct `SELECT` on `orders`, `addresses`, `sf_refunds`, `sf_shipments`, `sf_audit_events` is blocked by PostgreSQL.
8. Shiprocket shipment creation, AWB assignment, tracking sync, and PDF label visual check (buyer mobile hidden).

---

## 7. Rollback & Recovery Procedure

1. **Application Rollback (Instant, < 60 seconds):** In Vercel Dashboard -> Deployments, click **Instant Rollback** on the previous verified Production deployment.
2. **Database Safety:** Because migrations `20261122`–`20261207` are strictly additive and non-destructive, rolling back the Next.js deployment does **not** require dropping tables. Never drop `orders`, `products`, `addresses`, or `sf_profiles`.
3. **Full Database Restore (Disaster Recovery Only):** Restore from the verified Supabase PITR / daily backup snapshot taken in Step 2A, or reconcile individual rows using the SHA-256 verified JSON export from Step 2B.
