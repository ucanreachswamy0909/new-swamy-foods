import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import {
  BACKUP_TABLES,
  verifyBackupDirectory,
} from "../scripts/export-supabase-backup.mjs";

const ROOT = process.cwd();

test("Data integrity audit SQL is 100% read-only and covers all core Section 9 checks", () => {
  const sqlPath = path.join(
    ROOT,
    "database/migrations/20261207_data_integrity_and_reconciliation_readonly.sql"
  );
  const sql = fs.readFileSync(sqlPath, "utf8");

  // Strip SQL line comments before checking for mutating keywords
  const stripped = sql.replace(/--.*$/gm, "");
  assert.doesNotMatch(
    stripped,
    /\b(INSERT|UPDATE|DELETE|TRUNCATE|DROP|ALTER|CREATE|GRANT|REVOKE)\b/i,
    "Read-only integrity audit SQL must not contain any DDL or DML statements"
  );

  // Confirm all critical integrity checks are present
  const requiredChecks = [
    "razorpay_payment_id",
    "razorpay_order_id",
    "public.sf_profiles",
    "public.products",
    "sf_weight_grams",
    "public.sf_seller_suborders",
    "public.sf_refunds",
    "public.sf_shipments",
    "public.sf_payment_intents",
    "storage.buckets",
  ];
  for (const token of requiredChecks) {
    assert.ok(
      sql.includes(token),
      `Integrity audit SQL must include check referencing ${token}`
    );
  }
});

test("Supabase backup exporter dry-run and SHA-256 verification detect tampering accurately", () => {
  assert.ok(BACKUP_TABLES.includes("orders"));
  assert.ok(BACKUP_TABLES.includes("products"));
  assert.ok(BACKUP_TABLES.includes("sf_profiles"));
  assert.ok(BACKUP_TABLES.includes("sf_partners"));
  assert.ok(BACKUP_TABLES.includes("sf_partner_privacy_incidents"));

  // Dry-run works offline with zero live credentials
  const dryOutput = execFileSync(
    process.execPath,
    [path.join(ROOT, "scripts/export-supabase-backup.mjs"), "--dry-run"],
    { encoding: "utf8" }
  );
  const parsed = JSON.parse(dryOutput);
  assert.equal(parsed.mode, "dry-run");
  assert.equal(parsed.tableCount, BACKUP_TABLES.length);

  // Verify SHA-256 check passes on intact backup and fails on tampered file
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-backup-test-"));
  try {
    const sampleRows = JSON.stringify([{ id: "ord-1", total_amount: 500 }], null, 2);
    const sampleBuf = Buffer.from(sampleRows, "utf8");
    const sampleHash = crypto.createHash("sha256").update(sampleBuf).digest("hex");
    fs.writeFileSync(path.join(tmpDir, "orders.json"), sampleBuf);

    // Add a simulated Storage binary file + storage-manifest.json
    const storageFileRel = path.join("storage", "products", "sample-halwa.png");
    fs.mkdirSync(path.join(tmpDir, "storage", "products"), { recursive: true });
    const imgBuf = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const imgHash = crypto.createHash("sha256").update(imgBuf).digest("hex");
    fs.writeFileSync(path.join(tmpDir, storageFileRel), imgBuf);

    fs.writeFileSync(
      path.join(tmpDir, "storage-manifest.json"),
      JSON.stringify({
        objects: [
          {
            bucket: "products",
            objectPath: "sample-halwa.png",
            localFile: storageFileRel,
            status: "downloaded",
            bytes: imgBuf.length,
            sha256: imgHash,
          },
        ],
      })
    );

    fs.writeFileSync(
      path.join(tmpDir, "manifest.json"),
      JSON.stringify({
        tables: [
          {
            table: "orders",
            status: "exported",
            file: "orders.json",
            rowCount: 1,
            sha256: sampleHash,
          },
        ],
      })
    );

    const intact = verifyBackupDirectory(tmpDir);
    assert.equal(intact.ok, true);
    assert.equal(intact.verifiedCount, 1);
    assert.equal(intact.verifiedStorageFiles, 1);

    // Tamper with exported table data
    fs.writeFileSync(
      path.join(tmpDir, "orders.json"),
      JSON.stringify([{ id: "ord-1", total_amount: 999 }], null, 2)
    );
    const tampered = verifyBackupDirectory(tmpDir);
    assert.equal(tampered.ok, false);
    assert.ok(tampered.failures.some((msg) => msg.includes("Checksum mismatch")));

    // Restore orders.json and tamper with Storage binary file
    fs.writeFileSync(path.join(tmpDir, "orders.json"), sampleBuf);
    fs.writeFileSync(path.join(tmpDir, storageFileRel), Buffer.from([0x00, 0x01]));
    const tamperedImg = verifyBackupDirectory(tmpDir);
    assert.equal(tamperedImg.ok, false);
    assert.ok(
      tamperedImg.failures.some((msg) => msg.includes("storage object products/sample-halwa.png"))
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("Clean Rebuild Phase 1 Discovery SQL is 100% read-only and Phase 3/4 SQL enforce strict safety guards", () => {
  const phase1Sql = fs.readFileSync(
    path.join(ROOT, "database/migrations/20261207_clean_rebuild_phase1_discovery_readonly.sql"),
    "utf8"
  );
  const phase1Stripped = phase1Sql.replace(/--.*$/gm, "");
  assert.doesNotMatch(
    phase1Stripped,
    /\b(INSERT|UPDATE|DELETE|TRUNCATE|DROP|ALTER|CREATE|GRANT|REVOKE)\b/i,
    "Phase 1 Discovery SQL must be strictly read-only"
  );
  assert.ok(phase1Sql.includes("storage.objects"));
  assert.ok(phase1Sql.includes("auth.users"));
  assert.ok(phase1Sql.includes("information_schema.triggers"));

  const phase3Sql = fs.readFileSync(
    path.join(ROOT, "database/migrations/20261207_clean_rebuild_phase3_cleanup_candidate.sql"),
    "utf8"
  );
  const phase3Stripped = phase3Sql.replace(/--.*$/gm, "");
  assert.ok(
    phase3Sql.includes("REPLACE_WITH_OWNER_ADMIN_UUID"),
    "Phase 3 cleanup SQL must contain fail-safe placeholder guard"
  );
  assert.ok(
    phase3Sql.includes("role <> 'admin'"),
    "Phase 3 cleanup SQL must protect admin profiles"
  );
  assert.doesNotMatch(
    phase3Stripped,
    /\b(DROP\s+TABLE|DROP\s+SCHEMA|TRUNCATE\s+TABLE|DELETE\s+FROM\s+auth\.users|DELETE\s+FROM\s+storage\.)\b/i,
    "Phase 3 cleanup SQL must never drop schema/tables or raw-delete auth.users/storage"
  );
  assert.doesNotMatch(
    phase3Stripped,
    /DELETE\s+FROM\s+public\.(categories|sf_store_settings|sf_feature_controls|sf_shipping_settings|sf_coupons)\b/i,
    "Phase 3 cleanup SQL must preserve Category B system configuration tables"
  );

  const phase4Sql = fs.readFileSync(
    path.join(ROOT, "database/migrations/20261207_clean_rebuild_phase4_catalog_rebuild.sql"),
    "utf8"
  );
  const phase4Stripped = phase4Sql.replace(/--.*$/gm, "");
  const skuMatches = phase4Stripped.match(/'Madugula [^']+- (250g|500g|750g|1kg)'/g) || [];
  assert.equal(skuMatches.length, 20, "Phase 4 catalog rebuild must define all 20 canonical Madugula Halwa SKUs");
  assert.ok(!phase4Stripped.includes("300.03"), "Phase 4 catalog rebuild must fix the ₹300.03 price glitch to ₹300");
});

test("Defense-in-depth seller suspension checks exist across alerts, categories, and product edits", () => {
  const alertsSrc = fs.readFileSync(
    path.join(ROOT, "app/api/partner/alerts/route.ts"),
    "utf8"
  );
  const categoriesSrc = fs.readFileSync(
    path.join(ROOT, "app/api/seller/categories/route.ts"),
    "utf8"
  );
  const productsSrc = fs.readFileSync(
    path.join(ROOT, "app/api/products/route.ts"),
    "utf8"
  );

  const sharedAuthSrc = fs.readFileSync(
    path.join(ROOT, "lib/sf-admin-auth.ts"),
    "utf8"
  );
  assert.ok(
    sharedAuthSrc.includes('from("sf_partners")') &&
      sharedAuthSrc.includes("allow_login === false") &&
      sharedAuthSrc.includes('"suspended"'),
    "lib/sf-admin-auth.ts must query sf_partners and reject suspended or allow_login=false sellers"
  );

  for (const [label, src] of [
    ["/api/partner/alerts", alertsSrc],
    ["/api/seller/categories", categoriesSrc],
    ["/api/products", productsSrc],
  ]) {
    const usesSharedGuard = src.includes("verifyApprovedPartnerRecord");
    assert.ok(
      usesSharedGuard || src.includes('from("sf_partners")'),
      `${label} must query sf_partners (directly or via verifyApprovedPartnerRecord) for defense-in-depth suspension check`
    );
    assert.ok(
      usesSharedGuard || (src.includes("allow_login === false") && src.includes('"suspended"')),
      `${label} must reject suspended or allow_login=false sellers`
    );
  }
});

test("Shiprocket tracking URL validation and sanitized error logging are enforced", () => {
  const shipmentsSrc = fs.readFileSync(
    path.join(ROOT, "app/api/admin/shipments/route.ts"),
    "utf8"
  );
  assert.ok(
    shipmentsSrc.includes('parsedUrl.protocol === "https:" || parsedUrl.protocol === "http:"'),
    "Shiprocket tracking URL must restrict protocol to http/https"
  );

  for (const relPath of [
    "app/api/partner/register/route.ts",
    "app/api/orders/cancel/route.ts",
    "app/api/admin/refunds/route.ts",
    "app/api/admin/shipments/route.ts",
  ]) {
    const src = fs.readFileSync(path.join(ROOT, relPath), "utf8");
    assert.doesNotMatch(
      src,
      /console\.error\([^)]*,\s*(err|error)\s*\)/,
      `${relPath} must log sanitized error.message instead of raw error objects`
    );
  }
});

test("Vercel config and handover runbook exist with safe configuration and zero client Gemini key exposure", () => {
  const vercelCfg = JSON.parse(
    fs.readFileSync(path.join(ROOT, "vercel.json"), "utf8")
  );
  assert.equal(vercelCfg.framework, "nextjs");
  assert.ok(Array.isArray(vercelCfg.regions) && vercelCfg.regions.includes("bom1"));

  const runbook = fs.readFileSync(
    path.join(ROOT, "docs/SWAMY-FOODS-MIGRATION-AND-HANDOVER.md"),
    "utf8"
  );
  assert.ok(runbook.includes("export-supabase-backup.mjs"));
  assert.ok(runbook.includes("20261207_data_integrity_and_reconciliation_readonly.sql"));
  assert.ok(runbook.includes("20261207_marketplace_customer_data_protection_candidate.sql"));
  assert.ok(runbook.includes("Hide Buyer Mobile Number"));

  // Ensure NEXT_PUBLIC_GEMINI_API_KEY is never referenced in app/components/lib
  const scanDirs = ["app", "components", "lib"];
  for (const dir of scanDirs) {
    const stack = [path.join(ROOT, dir)];
    while (stack.length > 0) {
      const current = stack.pop();
      for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
        const full = path.join(current, entry.name);
        if (entry.isDirectory()) {
          stack.push(full);
        } else if (/\.(ts|tsx|js|mjs)$/.test(entry.name)) {
          const content = fs.readFileSync(full, "utf8");
          assert.ok(
            !content.includes("NEXT_PUBLIC_GEMINI_API_KEY"),
            `Client-exposed NEXT_PUBLIC_GEMINI_API_KEY found in ${full}`
          );
        }
      }
    }
  }
});
