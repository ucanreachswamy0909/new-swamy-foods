# SWAMY FOODS — Existing Supabase Project (`fhsjvhiwrlxwufidfuba`) Clean Rebuild Plan

**Target Supabase Project:** `fhsjvhiwrlxwufidfuba` (`https://fhsjvhiwrlxwufidfuba.supabase.co`)  
**Production Website:** `https://www.swamyfoods.co.in/`  
**Principle:** Keep the existing Supabase project, schema, RLS policies, triggers, functions, indexes, Storage buckets, and working application architecture intact. Remove **only** verified dummy/test operational records, then rebuild a clean canonical catalog.

---

## Phase 1 — Read-Only Live Discovery (Run First — Zero Writes)

Open **Supabase Dashboard (`fhsjvhiwrlxwufidfuba`) -> SQL Editor** and execute:
1. `database/migrations/20261207_clean_rebuild_phase1_discovery_readonly.sql`
2. `database/migrations/20261207_customer_privacy_rls_audit_readonly.sql`

From Query #7 of `20261207_clean_rebuild_phase1_discovery_readonly.sql`, copy your verified active **Owner Admin `auth_user_id` UUID**. Do **not** proceed to cleanup until you have positively identified which UUID(s) belong to your real Admin login!

---

## Phase 2 — Mandatory Recoverable Backup (STOP If Not Verified)

### Step 2.1 — Supabase Native Backup / PITR (Covers `auth.users` Passwords, Schema, Triggers & RLS)
In **Supabase Dashboard (`fhsjvhiwrlxwufidfuba`) -> Database -> Backups**:
- Confirm a fresh daily backup or trigger a manual snapshot / Point-in-Time Recovery (PITR) checkpoint right before cleanup.
- **Auth Backup Limitation:** Supabase Admin API does **not** export bcrypt password hashes, OAuth provider tokens, or MFA secrets. Therefore, Supabase native backup / PITR is **mandatory** for full Auth recovery.

### Step 2.2 — Independent Local Database + Storage + Auth Metadata Backup with SHA-256 Verification
On your local machine (`F:\swamy-foods`) with `NEXT_PUBLIC_SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` set in your local shell:

```bash
# 1. Export all 59 public tables + ALL Storage bucket binaries (products, sf-partner-kyc-private) + Auth user metadata
node scripts/export-supabase-backup.mjs --out-dir ./backups/fhsjvhiwrlxwufidfuba-pre-rebuild

# 2. Verify SHA-256 checksums for every table JSON, Storage binary, and auth metadata file
node scripts/export-supabase-backup.mjs --verify ./backups/fhsjvhiwrlxwufidfuba-pre-rebuild
```

Confirm `--verify` outputs **`Backup verification PASSED`** before executing any cleanup SQL.

---

## Phase 3 — Table-by-Table Clean Data Classification (A / B / C / D)

### Category A — Dummy Operational & Testing Records (Approved for Removal in FK Order)
Deleted cleanly by `database/migrations/20261207_clean_rebuild_phase3_cleanup_candidate.sql` inside a single `BEGIN; ... COMMIT;` transaction (strictly child-to-parent):
- **Orders, Payments, Refunds & Shipments:** `sf_settlement_suborder_links`, `sf_partner_settlements`, `sf_partner_order_alerts`, `sf_seller_suborders`, `sf_order_events`, `sf_refunds`, `sf_shipments`, `sf_coupon_redemptions`, `sf_coupon_events`, `sf_payment_intents`, `sf_razorpay_webhook_events`, `sf_notification_events`, `sf_reward_reservations`, `sf_referrals`, `sf_referral_accounts`, `orders`.
- **Customer Hub, Support, Reviews & Notifications:** `sf_support_ticket_messages`, `sf_support_tickets`, `sf_review_helpful_votes`, `sf_product_reviews`, `reviews`, `sf_video_reviews`, `sf_customer_wishlist`, `sf_customer_gift_profiles`, `sf_customer_preferences` (excluding Owner Admin), `sf_customer_addresses`, `addresses`, `sf_user_notifications`, `sf_admin_notifications`, `sf_partner_notifications`, `sf_push_subscriptions`, `sf_newsletter_subscribers`.
- **Seller Test Data:** `sf_price_revision_history`, `sf_seller_price_submissions`, `sf_partner_privacy_incidents`, `sf_partner_documents`, `sf_partner_bank_accounts`, `sf_category_seller_access`, `sf_partners` (excluding Owner Admin).
- **Dummy Products & Import Batches:** `sf_inventory_history`, `products`, `sf_product_import_batches`.
- **Dummy Non-Admin Profiles:** `sf_profiles` (`WHERE user_id <> <OWNER_ADMIN_UUID> AND role <> 'admin'`).

### Category B — System & Configuration Records (100% PRESERVED)
- `categories`, `sf_store_settings`, `sf_shipping_settings`, `sf_shipping_zones`, `sf_shipping_rate_slabs`, `sf_feature_controls`, `sf_marketplace_policy_controls`, `sf_commission_settings`, `sf_commission_history`, `sf_referral_settings`, `sf_coupons` (including `MADUGULAHALWA` with `current_uses` reset to `0`), `sf_offers`, `sf_homepage_sections`, `sf_halwa_book_store`.
- All schema tables, columns, constraints, indexes, triggers, functions, RLS policies, and least-privilege grants.

### Category C — Critical Application & Media Records (100% PRESERVED)
- **Owner Admin account** in `auth.users` and `public.sf_profiles` (enforced by a hard `RAISE EXCEPTION` fail-safe guard inside the Phase 3 SQL).
- **All Storage buckets and product images** in `products` and `sf-partner-kyc-private` (`storage.buckets` + `storage.objects`).

### Category D — Records Intentionally Held for Manual/Explicit Owner Review (NOT Auto-Deleted)
1. **Supabase Auth accounts (`auth.users`):** Never raw-deleted by SQL (`DELETE FROM auth.users` can leave Auth session/identity inconsistencies). After Phase 3 SQL finishes and you confirm your Owner Admin login works on `https://www.swamyfoods.co.in/admin`, manually remove only the dummy test accounts in **Supabase Dashboard -> Authentication -> Users**.
2. **Immutable Audit & Ledger Tables (`sf_audit_events`, `sf_product_history`, `sf_partner_activity_logs`, `sf_reward_ledger`):** Protected by `20261206` append-only immutability triggers (`trg_*_immutable`) that intentionally block `DELETE`/`TRUNCATE`. Preserved by default so security audit integrity is never weakened.
3. **Private KYC Storage files in `sf-partner-kyc-private`:** After confirming your Phase 2 Storage backup passed `--verify`, you may optionally remove dummy test KYC files via Supabase Storage UI.

---

## Phase 4 — Canonical Product Catalogue & Security Migration Execution Order

Run inside **Supabase Dashboard (`fhsjvhiwrlxwufidfuba`) -> SQL Editor** ONLY AFTER explicit Owner confirmation and Phase 2 backup verification:
1. Run `database/migrations/20261207_clean_rebuild_phase3_cleanup_candidate.sql` *(after replacing `REPLACE_WITH_OWNER_ADMIN_UUID` with your verified active Admin UUID)*.
2. Immediately run `database/migrations/20261207_clean_rebuild_phase4_catalog_rebuild.sql` to recreate all 20 clean Madugula Halwa products (fixing `₹300.03 -> ₹300`, normalizing categories, setting launch stock `100`, adding parcel dimensions `L x B x H`, and preserving all existing Storage image URLs).
3. Run `database/migrations/20261207_marketplace_customer_data_protection_candidate.sql` (if Query #11 of Phase 1 showed `sf_partner_privacy_incidents` is not yet installed) to enable Customer Data Protection RLS & least-privilege grants.
4. Run `database/migrations/20261207_data_integrity_and_reconciliation_readonly.sql` to confirm `0` duplicates, `0` orphans, `20` clean products with valid weights/dimensions, and private KYC bucket integrity.

---

## Phase 5 — Environment & Payment Security Fixes Required in Vercel Dashboard

Before testing or accepting live customer orders on `https://www.swamyfoods.co.in/`:
1. **Fix Razorpay Mode / Key Mismatch:**
   - The current runtime showed `RAZORPAY_MODE=live` paired with legacy `NEXT_PUBLIC_RAZORPAY_KEY_ID=rzp_test_***` and `RAZORPAY_WEBHOOK_SECRET=MISSING`.
   - For **safe pre-launch testing**: set `RAZORPAY_MODE=test`, `RAZORPAY_TEST_KEY_ID=rzp_test_*`, `RAZORPAY_TEST_KEY_SECRET`, and `RAZORPAY_WEBHOOK_SECRET` (Test Mode webhook).
   - For **live Production launch**: set `RAZORPAY_MODE=live`, `RAZORPAY_LIVE_KEY_ID=rzp_live_*`, `RAZORPAY_LIVE_KEY_SECRET`, and `RAZORPAY_WEBHOOK_SECRET` (Live Mode webhook), and remove stale test keys from Production.
2. **Remove `NEXT_PUBLIC_GEMINI_API_KEY`:** Delete `NEXT_PUBLIC_GEMINI_API_KEY` from Vercel Environment Variables; keep server-side `GEMINI_API_KEY` only.
3. **Configure Shiprocket & Label Privacy:** Set server-side `SHIPROCKET_EMAIL`, `SHIPROCKET_PASSWORD` (or `SHIPROCKET_API_TOKEN`), verify `SHIPROCKET_PICKUP_LOCATION` matches your Shiprocket pickup nickname (not just a PIN code unless named `531027` in Shiprocket), and enable **"Hide Buyer Mobile Number on Shipping Labels"** in Shiprocket Settings -> Labels.
4. **Explicit Privacy Default:** Set `SELLER_SELF_SHIP_TRANSITION_ENABLED=false`.

---

## Expected Effect on Live Website & Rollback Plan

- **Expected Live Effect During Maintenance Window (~2–3 minutes):** Between Step 1 (Phase 3 cleanup) and Step 2 (Phase 4 catalog rebuild), `/shop` will temporarily show 0 products until Step 2 completes seconds later. Logged-in dummy customer/seller test accounts will no longer have orders/profiles; your Owner Admin account stays active throughout.
- **Rollback Plan:**
  1. **Database Rollback (Full):** Restore `fhsjvhiwrlxwufidfuba` to the pre-rebuild Supabase Daily Backup / PITR timestamp taken in Step 2.1.
  2. **Storage Rollback:** Existing Storage files are **never deleted** by Phase 3 or Phase 4, AND a verified SHA-256 copy exists in `./backups/fhsjvhiwrlxwufidfuba-pre-rebuild/storage/`.
  3. **Application Rollback:** Use Vercel Dashboard -> Deployments -> **Instant Rollback** (< 60 seconds).
