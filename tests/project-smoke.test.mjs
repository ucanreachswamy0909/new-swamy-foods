import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (relative) => fs.readFileSync(path.join(root, relative), "utf8");
const exists = (relative) => fs.existsSync(path.join(root, relative));

test("existing commerce routes remain in the source project", () => {
  for (const file of ["app/page.tsx", "app/shop/page.tsx", "app/cart/page.tsx", "app/checkout/page.tsx", "app/orders/page.tsx", "app/api/orders/route.ts", "app/api/products/route.ts"]) {
    assert.equal(exists(file), true, `${file} should exist`);
  }
});

test("homepage references user-provided heritage asset and real data helpers", () => {
  const home = read("app/page.tsx");
  const homeClient = read("components/home/HomeClient.tsx");
  const heritageSection = read("components/home/HeritageFooterSection.tsx");
  assert.match(home, /getProducts\(\)/);
  assert.match(home, /getCategories\(\)/);
  assert.match(home, /getEnhancedHomepageReviews\(\)/);
  assert.match(home, /getPublicVideoReviews\(\)/);
  assert.match(home, /getHomepageSectionsConfig\(\)/);
  assert.match(homeClient, /HeritageFooterSection/);
  assert.match(homeClient, /GiftBoxBuilderSection/);
  assert.match(heritageSection, /modha-kondamma-ammavaru\.png/);
  assert.match(heritageSection, /swamy-founder\.png/);
  assert.equal(exists("app/api/gift-box/verify/route.ts"), true);
  assert.equal(exists("public/modha-kondamma-ammavaru.png"), true);
  assert.equal(exists("public/swamy-founder.png"), true);
  assert.equal(exists("public/halwa-heritage-hero.webp"), true);
  assert.equal(exists("public/halwa-gift-boxes.webp"), true);
});

test("category management API enforces admin authentication", () => {
  const route = read("app/api/admin/categories/route.ts");
  assert.match(route, /requireAdmin/);
  assert.match(route, /export async function GET/);
  assert.match(route, /export async function POST/);
  assert.match(route, /export async function PATCH/);
  assert.doesNotMatch(route, /\.delete\(\).*categories/);
});

test("seller category checks are server-side and location check-in requires consent", () => {
  const products = read("app/api/products/route.ts");
  const permission = read("lib/category-permissions.ts");
  const location = read("app/api/location/check-in/route.ts");
  assert.match(products, /canSellerUseCategory/);
  assert.match(permission, /sf_category_seller_access/);
  assert.match(location, /body\?\.consent !== true/);
  assert.match(location, /location_consent: true/);
  assert.match(location, /location_check_in/);
});

test("secret-bearing environment file is not included in repository root", () => {
  assert.equal(exists(".env.local"), false, ".env.local must not be packaged");
  assert.equal(exists(".env.example"), true);
  const envExample = read(".env.example");
  assert.match(envExample, /SUPABASE_SERVICE_ROLE_KEY=YOUR_SUPABASE_SERVICE_ROLE_KEY/);
  assert.doesNotMatch(envExample, /sk_live_[A-Za-z0-9]+/);
});

test("Phase 1 security and regression fixes remain enforced", () => {
  const barcode = read("app/api/invoice/barcode/route.ts");
  assert.match(barcode, /getVerifiedUser/);
  assert.match(barcode, /isOrderOwner/);
  assert.doesNotMatch(barcode, /console\.log\(["']INVOICE QR URL/);

  const shippingSql = read("database/migrations/20261118_shipping_delivery_charges.sql");
  assert.match(shippingSql, /revoke all on function public\.sf_record_paid_order_with_shipping/i);
  assert.match(shippingSql, /to service_role/i);

  const productsLib = read("lib/products.ts");
  assert.match(productsLib, /\.is\(["']deleted_at["'],\s*null\)/);

  const adminOrders = read("app/admin/orders/page.tsx");
  assert.doesNotMatch(adminOrders, /className="total-section"/);
  assert.match(adminOrders, /class="total-section"/);

  assert.equal(exists("app/admin/products/page-backup.tsx"), false);
  assert.equal(exists("app/api/products/route-backup.ts"), false);
  assert.equal(exists("app/test/page.tsx"), false);
});
