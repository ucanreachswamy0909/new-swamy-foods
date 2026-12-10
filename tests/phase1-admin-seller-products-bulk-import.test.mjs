import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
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
    if (specifier === "next/server") {
      return nextResolve("next/server.js", context);
    }
    return nextResolve(specifier, context);
  },
});

const sellerOnboarding = await import(
  pathToFileURL(path.join(root, "lib/admin-seller-onboarding.ts")).href
);
const bulkImport = await import(
  pathToFileURL(path.join(root, "lib/product-bulk-import.ts")).href
);

// Helper to build a minimal valid ZIP / XLSX buffer in memory for Excel parser tests
function buildMinimalZip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const { name, content } of entries) {
    const nameBuf = Buffer.from(name, "utf8");
    const rawBuf = Buffer.from(content, "utf8");
    const compressed = zlib.deflateRawSync(rawBuf);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0, 6);
    localHeader.writeUInt16LE(8, 8); // deflate
    localHeader.writeUInt32LE(0, 14);
    localHeader.writeUInt32LE(compressed.length, 18);
    localHeader.writeUInt32LE(rawBuf.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, compressed);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0, 8);
    centralHeader.writeUInt16LE(8, 10);
    centralHeader.writeUInt32LE(0, 16);
    centralHeader.writeUInt32LE(compressed.length, 20);
    centralHeader.writeUInt32LE(rawBuf.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compressed.length;
  }

  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat([...localParts, centralBuf, eocd]);
}

test("Phase 1.1: Unique Seller Code & Indian Mobile Normalization", () => {
  const code1 = sellerOnboarding.generateUniqueSellerCode(new Date("2026-11-26T00:00:00Z"));
  const code2 = sellerOnboarding.generateUniqueSellerCode(new Date("2026-11-26T00:00:00Z"));
  assert.match(code1, /^SF-SLR-2611-[0-9A-F]{6}$/);
  assert.notEqual(code1, code2);

  assert.equal(sellerOnboarding.normalizeIndianMobile("+91 98765 43210"), "9876543210");
  assert.equal(sellerOnboarding.normalizeIndianMobile("09876543210"), "9876543210");
  assert.equal(sellerOnboarding.normalizeIndianMobile("1234567890"), null);
  assert.equal(sellerOnboarding.normalizeIndianMobile("98765"), null);
});

test("Phase 1.2: Safe Customer-to-Seller Upgrade Guard Blocks Admin Overwrite & Duplicates", () => {
  const adminAttempt = sellerOnboarding.evaluateExistingAccountUpgrade("admin");
  assert.equal(adminAttempt.allowed, false);
  assert.equal(adminAttempt.mode, "blocked");
  assert.match(adminAttempt.error, /Admin/i);

  const dupPartner = sellerOnboarding.evaluateExistingAccountUpgrade("business_partner");
  assert.equal(dupPartner.allowed, false);
  assert.equal(dupPartner.mode, "blocked");

  const customerUpgrade = sellerOnboarding.evaluateExistingAccountUpgrade("retail");
  assert.equal(customerUpgrade.allowed, true);
  assert.equal(customerUpgrade.mode, "upgrade_customer");

  const brandNew = sellerOnboarding.evaluateExistingAccountUpgrade(null);
  assert.equal(brandNew.allowed, true);
  assert.equal(brandNew.mode, "new_user");
});

test("Phase 1.3: Admin Create Seller Validation & Masked Bank Account Security", () => {
  const valid = sellerOnboarding.validateAdminSellerInput({
    owner_name: "Rama Krishna",
    business_name: "Madugula Heritage Kitchen",
    mobile: "+91 9848012345",
    email: "seller.heritage@example.com",
    address: "12-4 Main Road, Madugula",
    state: "Andhra Pradesh",
    district: "Anakapalli",
    pincode: "531027",
    business_category: "Madugula Halwa & Traditional Sweets",
    gst_number: "37AAAAA0000A1Z5",
    fssai_number: "10123456789012",
    aadhaar_reference: "123456789012",
    pan_reference: "ABCDE1234F",
    pricing_model: "admin_final_price",
    commission_rate_pct: "",
    payout_agreement_notes: "Agreed Rs 350 per 500g box",
    bank_account_holder: "Rama Krishna",
    bank_name: "State Bank of India",
    bank_ifsc: "SBIN0001234",
    bank_account_number: "12345678901234",
    bank_account_type: "current",
  });

  assert.equal(valid.ok, true);
  assert.equal(valid.data.mobile, "9848012345");
  assert.equal(valid.data.pricing_model, "admin_final_price");
  // Sensitive numbers MUST be masked — never stored raw
  assert.equal(valid.data.aadhaar_masked_ref, "XXXX-XXXX-9012");
  assert.equal(valid.data.bank_details.account_last4, "1234");
  assert.equal(valid.data.bank_details.masked_account_number.includes("1234567890"), false);

  // Invalid IFSC rejected
  const badIfsc = sellerOnboarding.validateAdminSellerInput({
    owner_name: "Rama Krishna",
    business_name: "Madugula Heritage Kitchen",
    mobile: "9848012345",
    email: "seller@example.com",
    address: "12-4 Main Road",
    state: "Andhra Pradesh",
    district: "Anakapalli",
    pincode: "531027",
    business_category: "Halwa",
    pricing_model: "commission",
    bank_account_holder: "Rama Krishna",
    bank_name: "SBI",
    bank_ifsc: "BADIFSC",
    bank_account_number: "123456789012",
  });
  assert.equal(badIfsc.ok, false);
  assert.match(badIfsc.error, /IFSC/i);
});

test("Phase 1.4: Bulk CSV Parsing, Validation, In-File & DB Duplicate Detection", () => {
  const csv = [
    "name,sku,category,halwa_type,weight_grams,packaging,mrp,price,stock,status",
    '"Kaju Halwa 500g",SKU-001,Halwa,kaju,500,regular,550,490,20,published',
    '"Kaju Halwa Duplicate SKU",SKU-001,Halwa,kaju,500,regular,550,490,10,published',
    '"Existing Seller SKU",SKU-EXIST,Halwa,badam,500,regular,600,520,15,published',
    '"Bad Price Product",SKU-BAD,Halwa,normal,500,regular,400,500,-2,published',
    '"Organic Bellam 1kg Gift",SKU-002,Halwa,organic_bellam,1000,gift,1100,980,12,hidden',
  ].join("\n");

  const parsed = bulkImport.parseDelimitedText(csv, ",");
  assert.equal(parsed.rows.length, 5);

  const summary = bulkImport.validateBulkProductRows({
    rows: parsed.rows,
    existingProducts: [{ sku: "SKU-EXIST", name: "Already In DB", sf_weight_grams: 500, sf_packaging: "regular" }],
  });

  assert.equal(summary.totalRows, 5);
  assert.equal(summary.validCount, 2); // SKU-001 and SKU-002
  assert.equal(summary.duplicateCount, 2); // In-file SKU-001 + DB SKU-EXIST
  assert.equal(summary.errorCount, 1); // Bad Price (MRP < price & stock < 0)

  const bellamRow = summary.rows.find((r) => r.normalized?.sku === "SKU-002");
  assert.equal(bellamRow?.status, "valid");
  assert.equal(bellamRow?.normalized?.is_active, false); // status=hidden respected

  const errorRow = summary.rows.find((r) => r.status === "error");
  assert.ok(errorRow.errors.some((e) => /MRP/i.test(e)));
  assert.ok(errorRow.errors.some((e) => /Stock/i.test(e)));
});

test("Phase 1.5: Excel (.xlsx) OpenXML Parser & Sample CSV Template", () => {
  const sharedStringsXml = `<?xml version="1.0" encoding="UTF-8"?>
    <sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
      <si><t>name</t></si>
      <si><t>sku</t></si>
      <si><t>price</t></si>
      <si><t>stock</t></si>
      <si><t>Badam Halwa 250g</t></si>
      <si><t>XL-BADAM-250</t></si>
    </sst>`;
  const sheet1Xml = `<?xml version="1.0" encoding="UTF-8"?>
    <worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
      <sheetData>
        <row r="1">
          <c r="A1" t="s"><v>0</v></c>
          <c r="B1" t="s"><v>1</v></c>
          <c r="C1" t="s"><v>2</v></c>
          <c r="D1" t="s"><v>3</v></c>
        </row>
        <row r="2">
          <c r="A2" t="s"><v>4</v></c>
          <c r="B2" t="s"><v>5</v></c>
          <c r="C2"><v>290</v></c>
          <c r="D2"><v>35</v></c>
        </row>
      </sheetData>
    </worksheet>`;

  const xlsxBuf = buildMinimalZip([
    { name: "xl/sharedStrings.xml", content: sharedStringsXml },
    { name: "xl/worksheets/sheet1.xml", content: sheet1Xml },
  ]);

  const parsed = bulkImport.parseXlsxBuffer(xlsxBuf);
  assert.equal(parsed.rows.length, 1);
  assert.equal(parsed.rows[0].name, "Badam Halwa 250g");
  assert.equal(parsed.rows[0].sku, "XL-BADAM-250");
  assert.equal(parsed.rows[0].price, "290");
  assert.equal(parsed.rows[0].stock, "35");

  const template = bulkImport.generateBulkProductCsvTemplate();
  const parsedTpl = bulkImport.parseDelimitedText(template, ",");
  const tplValidation = bulkImport.validateBulkProductRows({
    rows: parsedTpl.rows,
    existingProducts: [],
  });
  assert.equal(tplValidation.validCount, 2);
  assert.equal(tplValidation.errorCount, 0);
});

test("Phase 1.6: Strict Seller A vs Seller B Isolation & Non-Destructive SQL Migration", () => {
  const productsRoute = fs.readFileSync(path.join(root, "app/api/products/route.ts"), "utf8");
  const partnersRoute = fs.readFileSync(path.join(root, "app/api/admin/partners/route.ts"), "utf8");
  const bulkRoute = fs.readFileSync(
    path.join(root, "app/api/admin/products/bulk-import/route.ts"),
    "utf8"
  );
  const migrationSql = fs.readFileSync(
    path.join(root, "database/migrations/20261204_phase1_admin_sellers_products_bulk_import.sql"),
    "utf8"
  );

  // Seller A cannot create/edit Seller B products
  assert.match(productsRoute, /resolveVerifiedSellerForAdmin/);
  assert.match(productsRoute, /beforeProduct\.owner_id !== user\.id/);
  assert.match(productsRoute, /updateQuery = updateQuery\.eq\("owner_id", user\.id\)/);

  // Admin never receives permanent password on seller creation
  assert.match(partnersRoute, /inviteUserByEmail/);
  assert.match(partnersRoute, /evaluateExistingAccountUpgrade/);
  assert.match(partnersRoute, /generateUniqueSellerCode/);
  assert.equal(/permanent_password|raw_password|plainPassword/i.test(partnersRoute), false);

  // Bulk import requires explicit target seller and supports safe rollback
  assert.match(bulkRoute, /resolveTargetSellerStrict/);
  assert.match(bulkRoute, /action !== "rollback"/);
  assert.match(bulkRoute, /sf_product_import_batches/);

  // SQL migration is strictly additive with RLS enabled on every new table
  const executableSql = migrationSql
    .split(/\r?\n/)
    .map((line) => line.replace(/--.*$/, ""))
    .join("\n");
  assert.equal(/\bDROP\s+TABLE\b|\bTRUNCATE\b|\bDROP\s+COLUMN\b/i.test(executableSql), false);
  assert.match(migrationSql, /CREATE TABLE IF NOT EXISTS public\.sf_partners/);
  assert.match(migrationSql, /CREATE TABLE IF NOT EXISTS public\.sf_partner_bank_accounts/);
  assert.match(migrationSql, /CREATE TABLE IF NOT EXISTS public\.sf_product_import_batches/);
  assert.match(migrationSql, /CREATE TABLE IF NOT EXISTS public\.sf_product_history/);
  assert.match(migrationSql, /ALTER TABLE public\.sf_partners ENABLE ROW LEVEL SECURITY/);
  assert.match(migrationSql, /ALTER TABLE public\.sf_partner_bank_accounts ENABLE ROW LEVEL SECURITY/);
  assert.match(migrationSql, /ALTER TABLE public\.sf_product_import_batches ENABLE ROW LEVEL SECURITY/);
  assert.match(migrationSql, /ALTER TABLE public\.sf_product_history ENABLE ROW LEVEL SECURITY/);
  assert.match(migrationSql, /GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public\.sf_partners TO service_role/);
  assert.match(migrationSql, /GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public\.sf_partner_bank_accounts TO service_role/);
  assert.match(migrationSql, /GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public\.sf_product_import_batches TO service_role/);
  assert.match(migrationSql, /GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public\.sf_product_history TO service_role/);
  // Must NOT alter or add permissive policies on existing public.products table
  assert.equal(/CREATE POLICY[^\n]*ON public\.products/i.test(executableSql), false);
});
