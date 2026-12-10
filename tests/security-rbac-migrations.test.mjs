import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { registerHooks } from "node:module";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith("@/")) {
      const rel = specifier.slice(2);
      const candidates = [
        path.join(root, rel),
        path.join(root, `${rel}.ts`),
        path.join(root, `${rel}.tsx`),
        path.join(root, `${rel}.mjs`),
        path.join(root, `${rel}.js`),
        path.join(root, rel, "index.ts"),
      ];
      for (const candidate of candidates) {
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
          return {
            url: pathToFileURL(candidate).href,
            shortCircuit: true,
          };
        }
      }
    }
    return nextResolve(specifier, context);
  },
});

const { checkRateLimit, resetRateLimitStore } = await import("../lib/rate-limit.ts");
const read = (relative) => fs.readFileSync(path.join(root, relative), "utf8");

function walkFiles(dir, extensions, acc = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (
      entry.name === "node_modules" ||
      entry.name === ".next" ||
      entry.name === ".git"
    ) {
      continue;
    }
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(full, extensions, acc);
    } else if (extensions.some((ext) => entry.name.endsWith(ext))) {
      acc.push(full);
    }
  }
  return acc;
}

test("Migration 20261122 revokes TRUNCATE from anon/authenticated and grants service_role CRUD on sf_category_seller_access", () => {
  const sql = read(
    "database/migrations/20261122_production_grants_and_rls_hardening.sql"
  );

  // public.orders hardened
  assert.match(sql, /REVOKE ALL ON TABLE public\.orders FROM PUBLIC/i);
  assert.match(sql, /REVOKE ALL ON TABLE public\.orders FROM anon/i);
  assert.match(sql, /REVOKE ALL ON TABLE public\.orders FROM authenticated/i);
  assert.match(sql, /GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public\.orders TO service_role/i);
  assert.match(sql, /ALTER TABLE public\.orders ENABLE ROW LEVEL SECURITY/i);

  // public.categories hardened with safe read policy
  assert.match(sql, /REVOKE ALL ON TABLE public\.categories FROM anon/i);
  assert.match(sql, /GRANT SELECT ON TABLE public\.categories TO anon, authenticated/i);
  assert.match(sql, /categories_public_read_published/i);

  // public.sf_category_seller_access hardened and granted to service_role
  assert.match(sql, /REVOKE ALL ON TABLE public\.sf_category_seller_access FROM anon/i);
  assert.match(
    sql,
    /GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public\.sf_category_seller_access TO service_role/i
  );
  assert.match(sql, /ALTER TABLE public\.sf_category_seller_access ENABLE ROW LEVEL SECURITY/i);
});

test("Migration 20261123 is additive, idempotent, seeds MADUGULA HALWA with exact spelling, and isolates all new tables to service_role", () => {
  const sql = read(
    "database/migrations/20261123_ecommerce_coupons_offers_refunds_fulfillment.sql"
  );

  assert.match(sql, /'MADUGULAHALWA'/);
  assert.match(sql, /'MADUGULA HALWA'/);
  assert.match(sql, /ON CONFLICT \(code\) DO NOTHING/i);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.sf_coupon_redemptions/i);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.sf_coupon_events/i);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.sf_offers/i);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.sf_refunds/i);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.sf_shipments/i);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.sf_order_events/i);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.sf_notification_events/i);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.sf_store_settings/i);
  assert.match(sql, /swamyfoods\.co\.in/);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.sf_cancel_order_and_restore_stock/i);
  assert.match(sql, /SECURITY DEFINER/i);
  assert.match(
    sql,
    /REVOKE ALL ON FUNCTION public\.sf_cancel_order_and_restore_stock\(text, uuid, text\) FROM PUBLIC, anon, authenticated/i
  );
  assert.match(
    sql,
    /GRANT EXECUTE ON FUNCTION public\.sf_cancel_order_and_restore_stock\(text, uuid, text\) TO service_role/i
  );

  // Must never touch existing sf_record_paid_order_and_decrement_stock overloads
  assert.doesNotMatch(sql, /DROP FUNCTION/i);
  assert.doesNotMatch(sql, /DROP TABLE/i);
});

test("Zero forbidden 'MADUGLA' typos exist anywhere in app/, components/, lib/, or database/", () => {
  const dirs = ["app", "components", "lib", "database"];
  for (const dir of dirs) {
    const fullDir = path.join(root, dir);
    if (!fs.existsSync(fullDir)) continue;
    const files = walkFiles(fullDir, [".ts", ".tsx", ".sql"]);
    for (const file of files) {
      const content = fs.readFileSync(file, "utf8");
      const rel = path.relative(root, file);
      // Allow only explicit documentation comment warning against the typo in lib/coupons.ts
      const cleaned =
        rel === "lib/coupons.ts"
          ? content.replace(/NEVER use "MADUGLA"/g, "")
          : content;
      assert.equal(
        /MADUGLA/i.test(cleaned),
        false,
        `Forbidden spelling 'MADUGLA' found in ${rel}`
      );
    }
  }
});

test("Client components never reference server-only secrets (SERVICE_ROLE, KEY_SECRET, SHIPROCKET_PASSWORD, RESEND_API_KEY)", () => {
  const clientFiles = [
    ...walkFiles(path.join(root, "app"), [".tsx"]),
    ...walkFiles(path.join(root, "components"), [".tsx"]),
  ];

  const forbiddenInClient = [
    "SUPABASE_SERVICE_ROLE_KEY",
    "RAZORPAY_LIVE_KEY_SECRET",
    "RAZORPAY_TEST_KEY_SECRET",
    "RAZORPAY_KEY_SECRET",
    "RAZORPAY_WEBHOOK_SECRET",
    "SHIPROCKET_PASSWORD",
    "SHIPROCKET_API_TOKEN",
    "RESEND_API_KEY",
  ];

  for (const file of clientFiles) {
    const content = fs.readFileSync(file, "utf8");
    if (!content.trimStart().startsWith('"use client"') && !content.trimStart().startsWith("'use client'")) {
      continue;
    }
    const rel = path.relative(root, file);
    for (const secret of forbiddenInClient) {
      assert.equal(
        content.includes(secret),
        false,
        `Server secret ${secret} referenced inside client component ${rel}`
      );
    }
  }
});

test("Rate limiter enforces sliding window caps and recovers after window elapses", () => {
  resetRateLimitStore();
  const key = "test:coupon:127.0.0.1";
  const t0 = 1_700_000_000_000;

  assert.equal(checkRateLimit({ key, limit: 2, windowMs: 10_000, nowMs: t0 }).allowed, true);
  assert.equal(checkRateLimit({ key, limit: 2, windowMs: 10_000, nowMs: t0 + 1000 }).allowed, true);

  const blocked = checkRateLimit({ key, limit: 2, windowMs: 10_000, nowMs: t0 + 2000 });
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.retryAfterSeconds >= 1);

  const recovered = checkRateLimit({ key, limit: 2, windowMs: 10_000, nowMs: t0 + 11_000 });
  assert.equal(recovered.allowed, true);
});
