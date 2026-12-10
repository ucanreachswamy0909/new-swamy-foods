import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

const ROOT = process.cwd();

function readRepoFile(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), "utf8");
}

// ---------------------------------------------------------------------------
// 1. Fail-Closed Business Partner Authorization (Unapproved / Suspended / Missing)
// ---------------------------------------------------------------------------
test("shared verifyApprovedPartnerRecord fails closed on missing, unapproved, suspended, and restricted partners", () => {
  const src = readRepoFile("lib/sf-admin-auth.ts");
  assert.match(src, /export async function verifyApprovedPartnerRecord/);
  assert.match(src, /export async function requireApprovedBusinessPartner/);
  // Fails closed when partner row is null/missing
  assert.match(src, /if \(!partnerRec\)[\s\S]*status:\s*403/);
  // Blocks suspended/terminated/rejected or allow_login === false
  assert.match(src, /partnerRec\.allow_login === false/);
  assert.match(src, /\["suspended", "terminated", "rejected"\]\.includes\(pStatus\)/);
  // Strictly requires status === "approved" (blocks pending_approval, documents_under_review, correction_required)
  assert.match(src, /if \(pStatus !== "approved"\)/);
  // Enforces capability flags matching real public.sf_partners schema columns (never non-existent columns)
  assert.match(src, /options\?\.requireProductSubmission && partnerRec\.allow_product_submission === false/);
  assert.match(src, /options\?\.requireProductSales && partnerRec\.allow_product_sales === false/);
  assert.doesNotMatch(src, /allow_order_fulfillment/);
});

test("all partner & seller API routes enforce fail-closed approved partner status", () => {
  const routesUsingSharedGuard = [
    "app/api/partner/alerts/route.ts",
    "app/api/partner/price-submissions/route.ts",
    "app/api/partner/notifications/route.ts",
    "app/api/products/route.ts",
    "app/api/seller/categories/route.ts",
    "app/api/admin/marketplace-controls/route.ts",
  ];

  for (const rel of routesUsingSharedGuard) {
    const src = readRepoFile(rel);
    assert.match(
      src,
      /verifyApprovedPartnerRecord/,
      `${rel} must call verifyApprovedPartnerRecord`
    );
  }

  // Price submissions & products POST must require allow_product_submission
  const priceSubSrc = readRepoFile("app/api/partner/price-submissions/route.ts");
  assert.match(priceSubSrc, /requireProductSubmission:\s*true/);

  const productsSrc = readRepoFile("app/api/products/route.ts");
  assert.match(productsSrc, /requireProductSubmission:\s*true/);

  // Partner dashboard must fail closed if partnerRecord is missing (regardless of profile.is_active)
  const dashSrc = readRepoFile("app/api/partner/dashboard/route.ts");
  assert.match(dashSrc, /if \(profile\.role !== "admin" && !partnerRecord\)/);

  // Partner alerts push registration prevents cross-user endpoint takeover
  const alertsSrc = readRepoFile("app/api/partner/alerts/route.ts");
  assert.match(
    alertsSrc,
    /existingSub\.user_id && String\(existingSub\.user_id\) !== verified\.user\.id/
  );
});

// ---------------------------------------------------------------------------
// 2. Customer Order Isolation & Internal Financial Data Privacy
// ---------------------------------------------------------------------------
test("GET /api/orders strips internal seller margins/commissions and razorpay_signature from customer responses", () => {
  const src = readRepoFile("app/api/orders/route.ts");
  assert.match(src, /const CUSTOMER_SAFE_SUBORDER_COLUMNS/);
  assert.match(src, /function sanitizeCustomerOrderRow/);
  assert.match(src, /delete sanitized\.razorpay_signature/);
  assert.match(src, /delete sanitized\.commission_snapshot/);
  assert.match(src, /delete sanitized\.seller_funded_discount/);
  assert.match(src, /delete sanitized\.platform_funded_discount/);
  assert.match(src, /delete sanitized\.gateway_fee_amount/);

  // Confirm customer safe projection does NOT select commission / net_seller_payable / settlement fields
  const colMatch = src.match(/const CUSTOMER_SAFE_SUBORDER_COLUMNS\s*=\s*"([^"]+)"/);
  assert.ok(colMatch, "CUSTOMER_SAFE_SUBORDER_COLUMNS constant must exist");
  const cols = colMatch[1];
  for (const forbidden of [
    "commission_rate_pct",
    "commission_amount",
    "net_seller_payable",
    "agreed_seller_payout_total",
    "platform_margin_amount",
    "settlement_status",
    "settlement_id",
    "seller_user_id",
  ]) {
    assert.ok(
      !cols.includes(forbidden),
      `Customer suborder projection must NOT include internal field: ${forbidden}`
    );
  }

  // Confirm admin scope still receives full financial details and customer scope uses "mine"
  assert.match(src, /attachSellerSuborders\(\s*ordersWithInvoices,\s*"admin"\s*\)/);
  assert.match(src, /attachSellerSuborders\(\s*ordersWithInvoices,\s*"mine"\s*\)/);
  assert.match(src, /\.eq\("user_id", user\.id\)/);
});

// ---------------------------------------------------------------------------
// 3. Direct Browser/Client Isolation of `public.orders`
// ---------------------------------------------------------------------------
test("zero frontend components or client libs query public.orders directly via anon Supabase client", () => {
  const dirsToScan = ["app", "components", "hooks", "lib"];
  const offending = [];

  function walk(dir) {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === "api" || entry.name === "node_modules") continue;
        walk(full);
      } else if (/\.(ts|tsx|js|jsx)$/.test(entry.name)) {
        const content = fs.readFileSync(full, "utf8");
        if (/\bsupabase\s*\.\s*from\s*\(\s*["'`]orders["'`]\s*\)/.test(content)) {
          offending.push(path.relative(ROOT, full));
        }
      }
    }
  }

  for (const d of dirsToScan) {
    walk(path.join(ROOT, d));
  }

  assert.deepEqual(
    offending,
    [],
    `Client-side supabase.from("orders") must remain zero, found: ${offending.join(", ")}`
  );
});

// ---------------------------------------------------------------------------
// 4. Hardcoded Static Fallback Secrets Eliminated in OTP Modules
// ---------------------------------------------------------------------------
test("OTP modules do not contain hardcoded static fallback secret literals", () => {
  const otpFiles = [
    "lib/mobile-auth.ts",
    "lib/whatsapp-otp.ts",
    "lib/sms-otp.ts",
  ];
  for (const rel of otpFiles) {
    const src = readRepoFile(rel);
    assert.ok(
      !src.includes("swamy-foods-ephemeral-test-"),
      `${rel} must not contain static hardcoded fallback secret literal`
    );
    assert.match(
      src,
      /crypto\.randomBytes\(32\)\.toString\("hex"\)/,
      `${rel} must use CSPRNG per-process fallback secret`
    );
  }
});

// ---------------------------------------------------------------------------
// 5. Missing Connections Fixed: Webhook Recovery, Order Cancel, Shiprocket Delivery
// ---------------------------------------------------------------------------
test("Razorpay webhook recovery idempotently creates sf_seller_suborders and sf_partner_order_alerts", () => {
  const webhookSrc = readRepoFile("app/api/razorpay/webhook/route.ts");
  assert.match(webhookSrc, /ensureSellerSubordersAndAlertsForPaidOrder/);

  const syncSrc = readRepoFile("lib/order-suborders-sync.ts");
  assert.match(syncSrc, /onConflict:\s*"order_id,seller_key"/);
  assert.match(syncSrc, /ignoreDuplicates:\s*true/);
  assert.match(syncSrc, /onConflict:\s*"idempotency_key"/);
});

test("Customer and Admin order cancellations & Admin deliveries sync sf_seller_suborders and stop alerts", () => {
  const cancelSrc = readRepoFile("app/api/orders/cancel/route.ts");
  assert.match(cancelSrc, /syncSubordersAndAlertsOnOrderStatusChange\([\s\S]*targetStatus:\s*"cancelled"/);

  const ordersSrc = readRepoFile("app/api/orders/route.ts");
  assert.match(ordersSrc, /syncSubordersAndAlertsOnOrderStatusChange\([\s\S]*targetStatus:\s*"cancelled"/);
  assert.match(ordersSrc, /syncSubordersAndAlertsOnOrderStatusChange\([\s\S]*targetStatus:\s*"delivered"/);

  const syncSrc = readRepoFile("lib/order-suborders-sync.ts");
  assert.match(syncSrc, /\.in\("status",\s*\["pending",\s*"viewed",\s*"escalated"\]\)/);
});

test("Shiprocket delivery webhook sets delivered_at, promotes settlement_status, recomputes parent order status, and triggers referrals", () => {
  const shipWebhookSrc = readRepoFile("app/api/shipments/webhook/route.ts");
  assert.match(shipWebhookSrc, /subPatch\.delivered_at\s*=/);
  assert.match(shipWebhookSrc, /subPatch\.settlement_status\s*=\s*"eligible"/);
  assert.match(shipWebhookSrc, /computeCombinedMultiSellerOrderStatus/);
  assert.match(shipWebhookSrc, /handleOrderDeliveryForReferral/);
});

// ---------------------------------------------------------------------------
// 6. Seller Privacy & Isolation Invariants
// ---------------------------------------------------------------------------
test("Seller APIs never leak customer mobile, email, full street address, or Razorpay payment IDs", () => {
  const partnerOrdersSrc = readRepoFile("app/api/partner/orders/route.ts");
  assert.match(partnerOrdersSrc, /SELLER_SAFE_SUBORDER_COLUMNS/);
  assert.match(partnerOrdersSrc, /serializeSellerSuborder/);
  assert.match(partnerOrdersSrc, /verifyPartnerSuborderOwnership/);

  const privacySrc = readRepoFile("lib/customer-privacy.ts");
  const subColsBlock = privacySrc.match(
    /export const SELLER_SAFE_SUBORDER_COLUMNS\s*=([\s\S]*?);/
  );
  assert.ok(subColsBlock, "SELLER_SAFE_SUBORDER_COLUMNS declaration must exist");
  for (const field of ["customer_mobile", "customer_email", "customer_address", "razorpay_payment_id"]) {
    assert.ok(
      !subColsBlock[1].includes(field),
      `SELLER_SAFE_SUBORDER_COLUMNS must never contain ${field}`
    );
  }
});

// ---------------------------------------------------------------------------
// 7. SQL Migration Safety & Read-Only Verification Integrity
// ---------------------------------------------------------------------------
test("security audit SQL migration is transactional, idempotent, non-destructive, and preserves orders lockdown", () => {
  const sql = readRepoFile(
    "database/migrations/20261210_security_audit_orders_rls_and_privacy_hardening.sql"
  );
  const executableSql = sql.replace(/--.*$/gm, "");
  assert.match(executableSql, /\bBEGIN;/);
  assert.match(executableSql, /\bCOMMIT;/);
  assert.match(executableSql, /REVOKE ALL ON TABLE public\.orders FROM PUBLIC, anon, authenticated/i);
  assert.match(executableSql, /GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public\.orders TO service_role/i);
  assert.match(executableSql, /CREATE POLICY sf_orders_customer_owner_select/i);
  assert.match(executableSql, /CREATE POLICY sf_orders_admin_select/i);
  assert.match(executableSql, /CREATE POLICY sf_seller_suborders_approved_owner_select/i);
  assert.match(executableSql, /sp\.status = 'approved'/i);
  assert.match(executableSql, /sp\.allow_login = true/i);
  assert.match(executableSql, /REVOKE ALL ON FUNCTION/i);
  // Preserves Realtime SELECT on sf_partner_order_alerts and append-only ACL on sf_reward_ledger
  assert.match(executableSql, /'sf_partner_order_alerts'/i);
  assert.match(executableSql, /GRANT SELECT, INSERT ON TABLE public\.sf_reward_ledger TO service_role/i);
  assert.match(executableSql, /p\.prorettype <> 'trigger'::regtype/i);

  // Strictly zero destructive operations in executable SQL
  assert.doesNotMatch(executableSql, /\bDROP\s+TABLE\b/i);
  assert.doesNotMatch(executableSql, /\bTRUNCATE\b/i);
  assert.doesNotMatch(executableSql, /\bDISABLE\s+ROW\s+LEVEL\s+SECURITY\b/i);
  assert.doesNotMatch(executableSql, /\bDELETE\s+FROM\b/i);
});

test("read-only verification SQL script contains strictly SELECT queries and zero writes", () => {
  const verifySql = readRepoFile(
    "database/migrations/20261210_security_audit_full_verify_readonly.sql"
  );
  const stripped = verifySql
    .replace(/--.*$/gm, "")
    .replace(/'[^']*'/g, "''");
  assert.match(stripped, /\bSELECT\b/i);
  for (const writeKeyword of [
    /\bINSERT\b/i,
    /\bUPDATE\b/i,
    /\bDELETE\b/i,
    /\bDROP\b/i,
    /\bALTER\b/i,
    /\bTRUNCATE\b/i,
    /\bCREATE\b/i,
    /\bGRANT\b/i,
    /\bREVOKE\b/i,
  ]) {
    assert.doesNotMatch(
      stripped,
      writeKeyword,
      `Read-only verification SQL must not contain write statement: ${writeKeyword}`
    );
  }
});
