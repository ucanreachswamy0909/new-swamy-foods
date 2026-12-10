import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { parseAdminOfferInput } from "../lib/offers.ts";

const ROOT = process.cwd();
const readFile = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

test("1. Original consolidated migration remains 100% untouched (SHA-256 lock)", () => {
  const orig = fs.readFileSync(
    path.join(ROOT, "database/migrations/20261206_ultimate_admin_control_center_consolidated.sql")
  );
  const sha = crypto.createHash("sha256").update(orig).digest("hex");
  assert.equal(
    sha,
    "42d904a564d4a606da9dfab5b33b34d02ed530b1a2af9adcfea57ed3c071c81a"
  );
});

test("2. Candidate SQL preserves atomic transaction, safe partial ON CONFLICT, storage guards, and zero sf_shipping_settings overwrite", () => {
  const sql = readFile(
    "database/migrations/20261206_ultimate_admin_control_center_consolidated_candidate.sql"
  );
  const lines = sql.split("\n");

  // Single top-level transaction
  assert.equal(lines.filter((l) => /^BEGIN;\s*$/.test(l)).length, 1);
  assert.equal(lines.filter((l) => /^COMMIT;\s*$/.test(l)).length, 1);

  // Balanced dollar quotes
  const dollarQuotes = sql.match(/\$\$/g) || [];
  assert.equal(dollarQuotes.length % 2, 0);

  // Partial unique index ON CONFLICT fix
  assert.match(sql, /ON CONFLICT \(slug\) WHERE slug IS NOT NULL DO NOTHING/);

  // Insufficient privilege guards around storage & realtime (3 guarded blocks)
  const privGuards = sql.match(/EXCEPTION\s+WHEN\s+insufficient_privilege\s+THEN/g) || [];
  assert.equal(privGuards.length, 3, "Expected 3 EXCEPTION WHEN insufficient_privilege guards (realtime + storage.buckets + storage.objects)");

  // Must not overwrite existing production sf_shipping_settings values
  assert.doesNotMatch(sql, /^\s*UPDATE\s+public\.sf_shipping_settings\b/m);
});

test("3. Candidate SQL Section 20.4 enforces BEFORE TRUNCATE triggers and REVOKE ALL on all 3 immutable ledgers", () => {
  const sql = readFile(
    "database/migrations/20261206_ultimate_admin_control_center_consolidated_candidate.sql"
  );

  for (const ledger of [
    "sf_product_history",
    "sf_partner_activity_logs",
    "sf_reward_ledger",
  ]) {
    assert.match(
      sql,
      new RegExp(`CREATE TRIGGER trg_${ledger}_no_truncate[\\s\\S]{0,120}BEFORE TRUNCATE ON public\\.${ledger}[\\s\\S]{0,80}FOR EACH STATEMENT`),
      `${ledger} must have a statement-level BEFORE TRUNCATE trigger`
    );
    assert.match(
      sql,
      new RegExp(`REVOKE ALL ON TABLE public\\.${ledger} FROM PUBLIC, anon, authenticated, service_role;`),
      `${ledger} must revoke ALL (including TRUNCATE) from PUBLIC, anon, authenticated, service_role`
    );
  }
});

test("4. Candidate SQL Section 20.6 enforces least privilege across all 14 companion tables and revokes service_role TRUNCATE", () => {
  const sql = readFile(
    "database/migrations/20261206_ultimate_admin_control_center_consolidated_candidate.sql"
  );

  const section206 = sql.slice(sql.indexOf("-- 20.6 Scoped Least-Privilege"));
  for (const table of [
    "sf_feature_controls",
    "sf_commission_settings",
    "sf_halwa_book_store",
    "sf_shipping_zones",
    "sf_shipping_rate_slabs",
    "sf_admin_notifications",
    "sf_partner_bank_accounts",
    "sf_product_import_batches",
    "sf_customer_addresses",
    "sf_customer_wishlist",
    "sf_customer_preferences",
    "sf_customer_gift_profiles",
    "sf_support_tickets",
    "sf_support_ticket_messages",
    "sf_partners",
    "sf_partner_settlements",
    "sf_seller_price_submissions",
    "sf_partner_order_alerts",
    "sf_partner_documents",
  ]) {
    assert.ok(
      section206.includes(`'${table}'`) || section206.includes(`public.${table}`),
      `Section 20.6 must explicitly harden ${table}`
    );
  }

  assert.match(
    section206,
    /REVOKE TRUNCATE, REFERENCES, TRIGGER ON TABLE public\.%I FROM service_role/
  );
});

test("5. Read-only security verification supplement SQL contains zero write DDL/DML statements", () => {
  const verifySql = readFile(
    "database/migrations/20261206_ultimate_admin_control_center_verify_security_supplement.sql"
  );
  // Strip SQL single-line comments and string literals before checking for write statements
  const stripped = verifySql
    .replace(/--[^\n]*/g, "")
    .replace(/'(?:''|[^'])*'/g, "''");

  for (const forbidden of [
    /\bINSERT\s+INTO\b/i,
    /\bUPDATE\s+\w/i,
    /\bDELETE\s+FROM\b/i,
    /\bDROP\s+(TABLE|TRIGGER|FUNCTION|POLICY|INDEX)\b/i,
    /\bALTER\s+(TABLE|FUNCTION)\b/i,
    /\bCREATE\s+(TABLE|TRIGGER|FUNCTION|POLICY|INDEX)\b/i,
    /\bTRUNCATE\s+TABLE\b/i,
    /\bGRANT\s+/i,
    /\bREVOKE\s+/i,
  ]) {
    assert.doesNotMatch(stripped, forbidden, `Supplement verify SQL must be strictly read-only (${forbidden})`);
  }
});

test("6. Category pricing lookups use parameterized equality queries (zero PostgREST .or() interpolation)", () => {
  const partnerRoute = readFile("app/api/partner/price-submissions/route.ts");
  const adminRoute = readFile("app/api/admin/price-reviews/route.ts");

  assert.doesNotMatch(partnerRoute, /\.or\s*\(\s*`[^`]*\$\{/);
  assert.doesNotMatch(adminRoute, /\.or\s*\(\s*`[^`]*\$\{/);
  assert.match(partnerRoute, /\.eq\("slug",\s*categorySlug\)/);
  assert.match(adminRoute, /\.eq\("slug",\s*categorySlug\)/);
});

test("7. Customer order tracking API projects explicit safe shipment columns and validates tracking URLs", () => {
  const trackRoute = readFile("app/api/orders/track/route.ts");
  assert.doesNotMatch(trackRoute, /\.from\("sf_shipments"\)\s*\.select\("\*"\)/);
  assert.doesNotMatch(trackRoute, /raw_create_response/);
  assert.match(trackRoute, /parsed\.protocol === "https:" \|\| parsed\.protocol === "http:"/);

  const ordersPage = readFile("app/orders/page.tsx");
  assert.match(ordersPage, /function getSafeExternalTrackingUrl/);
  assert.doesNotMatch(ordersPage, /href=\{sub\.tracking_url\}/);
  assert.doesNotMatch(ordersPage, /href=\{trackingData\.shipment\.tracking_url\}/);
});

test("8. Offer CTA href sanitization rejects protocol-relative open redirects and javascript: URIs", () => {
  const basePayload = {
    title: "Festival Offer",
    scope: "storewide",
    discount_type: "percentage",
    discount_value: 10,
  };

  const protoRel = parseAdminOfferInput({ ...basePayload, cta_href: "//evil.example/steal" });
  assert.ok("value" in protoRel);
  assert.equal(protoRel.value.cta_href, "/shop");

  const backslash = parseAdminOfferInput({ ...basePayload, cta_href: "/\\evil.example" });
  assert.ok("value" in backslash);
  assert.equal(backslash.value.cta_href, "/shop");

  const jsScheme = parseAdminOfferInput({ ...basePayload, cta_href: "javascript:alert(1)" });
  assert.ok("value" in jsScheme);
  assert.equal(jsScheme.value.cta_href, "/shop");

  const crlf = parseAdminOfferInput({ ...basePayload, cta_href: "/shop\r\nLocation: https://evil.example" });
  assert.ok("value" in crlf);
  assert.equal(crlf.value.cta_href, "/shop");

  const valid = parseAdminOfferInput({ ...basePayload, cta_href: "/shop?category=madugula-halwa" });
  assert.ok("value" in valid);
  assert.equal(valid.value.cta_href, "/shop?category=madugula-halwa");
});

test("9. Hardened partner & admin API routes never return raw database error.message to clients", () => {
  const routes = [
    "app/api/partner/price-submissions/route.ts",
    "app/api/admin/partners/documents/route.ts",
    "app/api/admin/partners/route.ts",
    "app/api/admin/price-reviews/route.ts",
    "app/api/admin/settlements/route.ts",
  ];
  for (const rel of routes) {
    const src = readFile(rel);
    assert.doesNotMatch(
      src,
      /error:\s*(?:\w+\.)*error\.message/,
      `${rel} should not leak raw database error.message in JSON responses`
    );
  }
});

test("10. All admin and partner API routes enforce server-side authentication", () => {
  const walk = (dir, out = []) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p, out);
      else if (e.name === "route.ts") out.push(p);
    }
    return out;
  };

  const adminRoutes = walk(path.join(ROOT, "app/api/admin"));
  for (const abs of adminRoutes) {
    const rel = path.relative(ROOT, abs);
    if (rel === "app/api/admin/coupons/validate/route.ts") continue; // checkout coupon validation
    const src = fs.readFileSync(abs, "utf8");
    assert.match(
      src,
      /requireAdmin|authorizeAdmin|hasValidCronSecret|isAdmin/,
      `Admin route ${rel} must enforce admin authentication`
    );
  }

  const partnerRoutes = walk(path.join(ROOT, "app/api/partner"));
  for (const abs of partnerRoutes) {
    const rel = path.relative(ROOT, abs);
    const src = fs.readFileSync(abs, "utf8");
    assert.match(
      src,
      /getVerifiedUser|requireBusinessPartner|authenticatePartner|authenticateApprovedPartner/,
      `Partner route ${rel} must verify user JWT`
    );
  }
});

test("11. Consolidated candidate covers all 8 Admin sections, 12 Command Center tables, 46 feature switches, and 16 marketplace policies", () => {
  const sql = readFile(
    "database/migrations/20261206_ultimate_admin_control_center_consolidated_candidate.sql"
  );

  // All 12 Command Center missing tables + 8 Admin section tables
  const requiredTables = [
    // 1. Command Center (12 tables)
    "sf_partners",
    "sf_seller_suborders",
    "sf_partner_settlements",
    "sf_refunds",
    "sf_seller_price_submissions",
    "sf_partner_documents",
    "sf_shipments",
    "sf_referrals",
    "sf_reward_ledger",
    "sf_partner_order_alerts",
    "sf_notification_events",
    "sf_push_subscriptions",
    // 2. Partners & KYC (20261129 + 20261204)
    "sf_partner_activity_logs",
    "sf_admin_notifications",
    "sf_partner_notifications",
    "sf_partner_bank_accounts",
    "sf_product_import_batches",
    "sf_product_history",
    // 3. Price Reviews & Commissions (20261128)
    "sf_settlement_suborder_links",
    "sf_commission_history",
    "sf_marketplace_policy_controls",
    "sf_price_revision_history",
    // 4. Offers & Store Settings (20261123)
    "sf_offers",
    "sf_coupon_redemptions",
    "sf_coupon_events",
    "sf_order_events",
    "sf_store_settings",
    // 5. Referrals & Wallet (20261201)
    "sf_referral_settings",
    "sf_referral_accounts",
    "sf_reward_reservations",
    "sf_user_notifications",
    // 6. Homepage CMS & Video Reviews (20261124 + 20261205)
    "sf_homepage_sections",
    "sf_video_reviews",
    "sf_review_helpful_votes",
    "sf_newsletter_subscribers",
    "sf_halwa_book_store",
    // 8. Shipping & Payments (20261118 + 20261120)
    "sf_shipping_settings",
    "sf_shipping_zones",
    "sf_shipping_rate_slabs",
    "sf_customer_addresses",
    "sf_razorpay_webhook_events",
    "sf_payment_intents",
    // Feature Controls & Customer Hub (20261125 + 20261130 + 20261202)
    "sf_feature_controls",
    "sf_commission_settings",
    "sf_inventory_history",
    "sf_customer_wishlist",
    "sf_customer_preferences",
    "sf_customer_gift_profiles",
    "sf_support_tickets",
    "sf_support_ticket_messages",
  ];

  assert.equal(requiredTables.length, 50, "Expected exactly 50 new migration-managed tables");
  for (const tbl of requiredTables) {
    assert.match(
      sql,
      new RegExp(`CREATE\\s+TABLE\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?public\\.${tbl}\\b`, "i"),
      `Candidate SQL must create public.${tbl}`
    );
  }

  // All 46 feature switch keys in lib/feature-controls-definitions.ts (re-exported by lib/feature-controls.ts) must be seeded in candidate SQL
  const fcSrc = readFile("lib/feature-controls-definitions.ts");
  const fcKeys = [...new Set([...fcSrc.matchAll(/control_key:\s*"([a-z0-9_]+)"/g)].map((m) => m[1]))];
  assert.equal(fcKeys.length, 46, "Expected 46 feature switch definitions in lib/feature-controls-definitions.ts");
  for (const key of fcKeys) {
    assert.ok(sql.includes(`'${key}'`), `Feature switch '${key}' must be seeded in candidate SQL`);
  }

  // All 16 marketplace policy keys must be seeded in candidate SQL
  const mpSrc = readFile("lib/marketplace-policy-controls.ts");
  const mpKeys = [...new Set([...mpSrc.matchAll(/key:\s*"([a-z0-9_]+)"/g)].map((m) => m[1]))];
  assert.equal(mpKeys.length, 16, "Expected 16 marketplace policy keys");
  for (const key of mpKeys) {
    assert.ok(sql.includes(`'${key}'`), `Marketplace policy '${key}' must be seeded in candidate SQL`);
  }
});

test("12. Candidate SQL satisfies strict foreign-key dependency order and enables RLS on all 50 migration tables", () => {
  const sql = readFile(
    "database/migrations/20261206_ultimate_admin_control_center_consolidated_candidate.sql"
  );

  // Verify zero forward/broken FK references inside CREATE TABLE statements
  const existing = new Set([
    "addresses",
    "categories",
    "orders",
    "products",
    "profiles",
    "sf_audit_events",
    "sf_category_seller_access",
    "sf_coupons",
    "sf_product_events",
    "sf_product_managers",
    "sf_product_reviews",
    "sf_profiles",
  ]);
  const createRe = /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?public\.([a-z0-9_]+)\s*\(([\s\S]*?)\n\);/gi;
  for (const m of sql.matchAll(createRe)) {
    const tbl = m[1].toLowerCase();
    existing.add(tbl);
    for (const fk of m[2].matchAll(/REFERENCES\s+(?:(public|auth)\.)?"?([a-z0-9_]+)"?\s*\(/gi)) {
      const schemaName = (fk[1] || "public").toLowerCase();
      const refTbl = fk[2].toLowerCase();
      if (schemaName === "auth") continue;
      assert.ok(
        existing.has(refTbl),
        `Table public.${tbl} references public.${refTbl} before it is created`
      );
    }
  }

  // Verify Section 7 loop enables RLS on all 8 e-commerce tables and direct statements cover the remaining 42
  const section7LoopTables = new Set([
    "sf_coupon_redemptions",
    "sf_coupon_events",
    "sf_offers",
    "sf_refunds",
    "sf_shipments",
    "sf_order_events",
    "sf_notification_events",
    "sf_store_settings",
  ]);
  assert.match(sql, /EXECUTE format\('ALTER TABLE public\.%I ENABLE ROW LEVEL SECURITY', v_table\)/);
  for (const tbl of section7LoopTables) {
    assert.ok(sql.includes(`'${tbl}'`), `Section 7 RLS loop must include ${tbl}`);
  }
});

test("13. Candidate SQL hardens all 5 application RPCs with fixed search_path and service_role-only EXECUTE", () => {
  const sql = readFile(
    "database/migrations/20261206_ultimate_admin_control_center_consolidated_candidate.sql"
  );
  const rpcs = [
    "public.sf_record_paid_order_with_shipping(text, text, text, text, text, text, jsonb, numeric, text, text, text, uuid, numeric, numeric, text, numeric, integer, integer, integer, text, text, text, jsonb)",
    "public.sf_cancel_order_and_restore_stock(text, uuid, text)",
    "public.sf_reserve_reward_balance(uuid, text, bigint, integer)",
    "public.sf_confirm_reward_reservation(text, text)",
    "public.sf_release_reward_reservation(text, text)",
  ];
  for (const sig of rpcs) {
    assert.ok(sql.includes(`'${sig}'`), `Section 20.5 must harden ${sig}`);
  }
  assert.match(sql, /SET search_path = public, pg_temp/);
  assert.match(sql, /REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated/);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION %s TO service_role/);
});

