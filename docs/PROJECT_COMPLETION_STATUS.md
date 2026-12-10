# SWAMY FOODS — Project Completion Status & Operational Runbook

Last Updated: 2026-12-08  
Application: Swamy Foods — Authentic Madugula Halwa Multi-Seller E-Commerce Platform  
Stack: Next.js 16 (App Router) · TypeScript · Tailwind CSS · Supabase · Razorpay · Shiprocket · Vercel

---

## 1. Module & Acceptance Status

| Area | Status | Notes |
|---|---|---|
| Homepage, Catalog, Product Details, Cart, Auth, Account, Indian Address System | **VERIFIED** | 39 App Router pages, multilingual support (EN/TE/HI), dynamic categories, variants, weights, gift boxes, Indian state/district/PIN serviceability. |
| Server-Side Checkout, Pricing, Coupons, Delivery Charges, Stock & Idempotency | **VERIFIED** | Server-side calculation via `lib/shipping-store.ts`, `lib/order-validation.ts`, `app/api/orders/route.ts`, `app/api/shipping/quote/route.ts`, `app/api/admin/coupons/validate/route.ts`. |
| Razorpay Orders, Signature Verification, Webhooks, Refunds | **VERIFIED** | `app/api/razorpay/order/route.ts`, `app/api/razorpay/webhook/route.ts`, `app/api/admin/refunds/route.ts` verified via automated tests; live payment/refund requires owner test-mode/live keys. |
| Admin Panel (Orders, Products, Categories, Coupons, Offers, Refunds, Shipments, Partners, Settlements, Support, Reports, Settings, Security, Audit) | **VERIFIED** | All Admin API routes enforce `requireAdmin`; Admin Orders includes **Print Bill + Barcode**, **Download Invoice PDF**, **Print Packing Slip**, **Download Shipping Label PDF**, **Print Shipping Label**, and Shiprocket lifecycle controls. |
| Seller / Business Partner Portal | **VERIFIED** | Approved-partner auth, own products/orders/settlements, seller Shiprocket fulfillment (package weight/dimensions confirmation, Create Shipment, Assign AWB, Generate Label, Sync Tracking, Download/Print Label PDF, Packing Slip). |
| Strict Customer Privacy (Seller Isolation) | **VERIFIED** | Server-side allowlist serialization + runtime PII leak assertion + hardened RLS; sellers never receive customer mobile, email, private street address, `tel:`, `wa.me`, or Razorpay IDs. Cross-seller shipment/label attempts return HTTP 403 + Admin security alert. |
| Shiprocket Live Fulfillment (Admin + Seller) | **IMPLEMENTED — NOT VERIFIED (LIVE API)** | Code & mocked handler tests (Scenarios A–J) verified. Live Shiprocket API calls require configuring `SHIPROCKET_EMAIL`, `SHIPROCKET_PASSWORD` (or `SHIPROCKET_API_TOKEN`), and `SHIPROCKET_PICKUP_LOCATION` in `.env.local` / Vercel. |
| Database Backup & Migration Readiness | **VERIFIED (CODE/SQL) · REQUIRES OWNER APPROVAL (EXECUTION)** | `scripts/export-supabase-backup.mjs` (read-only + SHA-256 verification), `20261208_12_missing_tables_consolidated.sql` + verify SQL, and `20261208_seller_shipments_and_privacy_rls.sql` + verify SQL prepared. Not executed against Production Supabase. |
| GitHub Synchronization (`D:\swamy-foods-ai-import-main`) | **BLOCKED (CLOUD SANDBOX HAS NO `.git`)** | Cloud workspace is detached from local Windows Git repo (`fatal: not a git repository`). Safe PowerShell commands provided below for execution on `D:\swamy-foods-ai-import-main`. |
| Production Deployment (Vercel) | **REQUIRES OWNER APPROVAL** | `vercel.json` updated for Next.js (`bom1`) with 30s timeouts on all order, Razorpay, shipment, label, refund, and bulk-import routes. Production deploy awaits owner approval. |

---

## 2. Files Created & Modified in This Completion Cycle

### Created
- `lib/shipment-fulfillment.ts` — Shared server-side Shiprocket fulfillment engine, delivery/eligibility/package validators, in-flight duplicate mutex, canonical serialization, and runtime seller PII leak guard.
- `app/api/partner/shipments/route.ts` — Seller-scoped Shiprocket fulfillment API (`GET` / `POST`) with ownership verification, multi-seller isolation, and strict customer privacy filtering.
- `app/api/shipments/label/route.ts` — Authenticated PDF proxy (`GET`) restricted to Admins and the owning Seller with allowlisted HTTPS host and PDF content validation.
- `scripts/export-supabase-backup.mjs` — Strictly read-only Supabase database backup exporter with SHA-256 tamper verification, dry-run mode, and path confinement.
- `database/migrations/20261208_seller_shipments_and_privacy_rls.sql` — Additive, idempotent multi-seller shipment columns, partial unique duplicate-prevention indexes, `sf_partners.shiprocket_pickup_location`, and strict privacy RLS.
- `database/migrations/20261208_seller_shipments_and_privacy_rls_verify.sql` — 100% read-only post-migration verification SQL.
- `tests/seller-shiprocket-privacy.test.mjs` — Automated handler test suite covering Scenarios A–J.
- `docs/PROJECT_COMPLETION_STATUS.md` — Persistent project completion & handover tracker.

### Modified
- `lib/shiprocket.ts` — Indian phone normalization, nested Shiprocket validation error parsing, `shipping_charges`/`total_discount` separation, and active primary pickup auto-recovery.
- `lib/customer-privacy.ts` — Added `SellerSafeShipmentSummary`, real `customer_*` order column support, and expanded forbidden seller keys.
- `app/api/admin/shipments/route.ts` — Fixed `customer_address`/`customer_city`/`customer_state`/`customer_pincode` mapping, duplicate prevention across `sf_shipments` and `orders.shipping_details`, package overrides, and optional one-click AWB/label generation.
- `app/api/partner/orders/route.ts` — Fixed parent order `customer_*` columns and attached privacy-safe `shipment` summary per suborder.
- `app/admin/orders/page.tsx` — Added inline per-order Shiprocket feedback banner, `orders.shipping_details` fallback merge, editable package inputs, authenticated Download/Print Shipping Label PDF buttons, **Print Packing Slip**, popup-free hidden-iframe printing, and removed `window.alert`/`window.open`/`document.write`.
- `app/partner/page.tsx` — Added privacy-protected **Shiprocket Live Fulfillment** panel inside each suborder card with package confirmation, Create Shipment, AWB/courier/tracking status, and authenticated Download/Print Shipping Label PDF buttons.
- `app/admin/customers/page.tsx`, `app/admin/support/page.tsx`, `app/checkout/page.tsx` — Resolved React hook lint errors (`react-hooks/set-state-in-effect`).
- `vercel.json` — Corrected bulk-import function path and added 30s timeout rules for Razorpay order, seller shipments, and label proxy routes.
- `tests/twelve-tables-migration-audit.test.mjs` — Extended 20261208 column verification to include additive `20261208_seller_shipments_and_privacy_rls.sql` columns.

---

## 3. Safe Database Migration Order & Rollback Strategy (Staging First)

1. **Take a verified read-only backup before any schema change:**
   ```powershell
   node scripts/export-supabase-backup.mjs --out .\backups\pre-migration-20261208
   node scripts/export-supabase-backup.mjs --verify .\backups\pre-migration-20261208
   ```
2. **Apply 12 missing tables migration on Staging, then verify:**
   - Run `database/migrations/20261208_12_missing_tables_consolidated.sql`
   - Run `database/migrations/20261208_12_missing_tables_verify.sql` (read-only)
3. **Apply Seller Shipments & Privacy RLS migration on Staging, then verify:**
   - Run `database/migrations/20261208_seller_shipments_and_privacy_rls.sql`
   - Run `database/migrations/20261208_seller_shipments_and_privacy_rls_verify.sql` (read-only)
4. **Rollback Strategy (Zero Data Loss):**
   - Both 20261208 migrations are strictly additive (`CREATE TABLE IF NOT EXISTS`, `ADD COLUMN IF NOT EXISTS`, partial indexes, RLS policies). No existing business tables or rows are dropped or overwritten.
   - If you ever need to pause seller shipment creation without touching data, disable seller fulfillment UI/routes or revoke the policy; all existing orders, customers, products, addresses, coupons, and Razorpay records remain intact.

---

## 4. Safe GitHub Sync Procedure (Run Locally in `D:\swamy-foods-ai-import-main`)

> Note: The cloud AI Studio workspace has no `.git` folder. Run these commands on your Windows PC inside `D:\swamy-foods-ai-import-main` after downloading/syncing the updated files.

```powershell
cd D:\swamy-foods-ai-import-main

# 1. Inspect branches, remotes (origin vs ai-import), and uncommitted changes
git status
git branch -vv
git remote -v
git log -n 5 --oneline

# 2. Confirm .env.local, node_modules, .next, and backups are ignored (must NOT appear in git status)
git check-ignore -v .env.local node_modules .next

# 3. Create a safe backup branch before staging anything
git branch backup/pre-sync-20261208

# 4. Stage only legitimate source, migrations, scripts, tests, and docs
git add app components lib scripts database/migrations tests docs vercel.json
git status
git diff --cached --stat

# 5. Commit safely (never force-push)
git commit -m "Complete Admin & Seller Shiprocket fulfillment, customer privacy, backup tooling, and printing"

# 6. Push ONLY to your confirmed target remote (e.g., origin main) after verifying remote URL above
git push origin HEAD
```

---

## 5. External Credentials Required Before Live Production Verification

- **Supabase:** `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SERVICE_ROLE_KEY`
- **Razorpay:** `RAZORPAY_TEST_KEY_ID`, `RAZORPAY_TEST_KEY_SECRET` (for test mode), `RAZORPAY_LIVE_KEY_ID`, `RAZORPAY_LIVE_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`
- **Shiprocket:** `SHIPROCKET_EMAIL`, `SHIPROCKET_PASSWORD` (or `SHIPROCKET_API_TOKEN`), `SHIPROCKET_PICKUP_LOCATION` (+ optional `sf_partners.shiprocket_pickup_location` per seller). Also enable **Hide Buyer Mobile Number** in Shiprocket Dashboard → Settings → Label Settings if you want phone numbers masked on printed courier labels.
- **Notifications (Optional):** `RESEND_API_KEY`, `NOTIFICATION_FROM_EMAIL`, `ADMIN_ALERT_EMAIL`
